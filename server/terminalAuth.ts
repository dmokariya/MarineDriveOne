import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler, Response } from 'express';
import { verifyGoogleIdToken } from './utils/googleIdToken.js';
import { isOperatorAllowed, getOperatorAllowlist } from './operatorAuth.js';

const DEFAULT_SALT = 'REPLACE_WITH_A_RANDOM_32_BYTE_SALT';
const DEFAULT_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || 'data';

/**
 * Google-only terminal authentication (GG-029) for broker mutation, evidence,
 * telemetry, snapshot, and reset endpoints.
 *
 * Threat model / contract:
 *  - There is NO built-in password. The server fails closed (`configured:
 *    false`, every protected route 503s) unless a session-signing secret is
 *    set via TERMINAL_MASTER_HASH (64-char hex, preferred) or
 *    TERMINAL_PASSWORD (server secret, never a default).
 *  - The ONLY way to mint a session is POST /api/auth/google with a
 *    Google-signed Firebase ID token. The token is verified with Google on
 *    every exchange (signature + expiry + verified email) and the email must
 *    be on MARINEDRIVE_OPERATOR_ALLOWLIST. An empty allowlist denies everyone.
 *  - Minted sessions are stateless HMAC-SHA256 tokens
 *    (`<expiryEpochMs>.<hexSignature>`), 12-hour validity, constant-time
 *    compare. Never logs or returns secrets.
 */
export function createTerminalAuth(
  env: NodeJS.ProcessEnv = process.env,
  deps: { verifyIdToken?: typeof verifyGoogleIdToken } = {},
  options: { dataDir?: string } = {}
) {
  const verifyIdToken = deps.verifyIdToken || verifyGoogleIdToken;
  const salt = env.TERMINAL_SALT || DEFAULT_SALT;
  const dataDir = options.dataDir || (env.MARINEDRIVE_DATA_DIR || env.GOLDENGATE_DATA_DIR || DEFAULT_DATA_DIR);
  const configuredHash = env.TERMINAL_MASTER_HASH;
  const rawPassword = env.TERMINAL_PASSWORD;
  const password = (typeof rawPassword === 'string' && rawPassword !== '' &&
    rawPassword !== 'ChangeMeToStrongMasterSecret123!' && rawPassword !== 'Goldengate@Quant2026!')
    ? rawPassword
    : null;

  const masterHash = configuredHash
    ? (/^[a-f0-9]{64}$/i.test(configuredHash) ? configuredHash.toLowerCase() : null)
    : (password
        ? crypto.createHash('sha256').update(password + salt).digest('hex')
        : (env.TERMINAL_SESSION_SECRET && typeof env.TERMINAL_SESSION_SECRET === 'string' && env.TERMINAL_SESSION_SECRET.length >= 16
            ? crypto.createHash('sha256').update(env.TERMINAL_SESSION_SECRET + salt).digest('hex')
            : null));
  const configured = masterHash !== null;
  const equalHex = (a: string, b: string) => /^[a-f0-9]{64}$/i.test(a)
    && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

  // GGMD-02: session revocation via a persisted signing "generation". Rotating
  // the generation invalidates every session minted under a prior generation,
  // implementing logout-all. The generation is persisted to the isolated data
  // directory so revocation survives restart; a persistence failure still
  // revokes in-memory but is surfaced honestly.
  const revocationFile = path.join(dataDir, 'terminal_revocation.json');
  let sessionGeneration = loadGeneration();

  function loadGeneration(): string {
    try {
      if (fs.existsSync(revocationFile)) {
        const parsed = JSON.parse(fs.readFileSync(revocationFile, 'utf8'));
        if (parsed && typeof parsed.generation === 'string' && parsed.generation.length >= 16) {
          return parsed.generation;
        }
      }
    } catch {
      // Corrupt/missing revocation state: fall through to the stable default.
    }
    // Stateless platforms (Cloud Run ephemeral filesystem, scale-to-zero, multiple
    // instances) lose `terminal_revocation.json` on every cold start. A fresh RANDOM
    // generation here would invalidate every previously minted session the instant an
    // instance restarts or a request lands on a different instance — producing
    // spurious 401s across the app with no visible crash. Deriving a stable generation
    // from the session secret keeps minted sessions valid across restarts/scale-out;
    // logout-all still rotates the in-memory generation and persists it where a
    // durable data dir is mounted.
    return deriveStableGeneration();
  }

  function deriveStableGeneration(): string {
    if (!masterHash) return crypto.randomBytes(16).toString('hex');
    return crypto.createHmac('sha256', masterHash)
      .update('marinedrive_session_generation_v1')
      .digest('hex');
  }

  function logoutAll(): { ok: boolean; revokedAt: number; persisted: boolean } {
    sessionGeneration = crypto.randomBytes(16).toString('hex');
    const revokedAt = Date.now();
    let persisted = true;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = `${revocationFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ generation: sessionGeneration, revokedAt }), 'utf8');
      fs.renameSync(tmp, revocationFile);
    } catch {
      persisted = false;
    }
    return { ok: true, revokedAt, persisted };
  }

  const sign = (expiry: number) => crypto.createHmac('sha256', masterHash!)
    .update(`${expiry}_${sessionGeneration}_marinedrive_session`).digest('hex');
  const mintSession = () => {
    const expiry = Date.now() + 12 * 60 * 60 * 1000;
    return { token: `${expiry}.${sign(expiry)}`, expiresAt: expiry };
  };

  function validateToken(token: unknown, now = Date.now()): boolean {
    if (!masterHash || typeof token !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/i.test(token)) return false;
    const [expiryText, signature] = token.split('.');
    const expiry = Number(expiryText);
    return Number.isSafeInteger(expiry) && expiry > now && equalHex(signature, sign(expiry));
  }
  const unavailable = (res: Response) => res.status(503).json({
    success: false, errorType: 'TERMINAL_AUTH_NOT_CONFIGURED',
    message: 'Terminal credentials are not configured on this deployment.'
  });
  const requireTerminalAuth: RequestHandler = (req, res, next) => {
    if (!configured) { unavailable(res); return; }
    const header = req.headers.authorization || req.headers['x-terminal-token'];
    const token = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '') : req.body?.token;
    if (!validateToken(token)) {
      res.status(401).json({ success: false, errorType: 'UNAUTHORIZED_API_CALL', message: 'Valid terminal session required.' });
      return;
    }
    next();
  };
  function registerRoutes(app: Express, requireOperatorAuth?: (req: unknown, res: unknown, next: () => void) => void) {
    app.post('/api/auth/google', async (req, res) => {
      if (!configured) { unavailable(res); return; }
      const idToken = req.body?.idToken;
      if (typeof idToken !== 'string' || !idToken) {
        res.status(400).json({ success: false, error: 'Google ID token required' }); return;
      }
      const expectedAudience = env.FIREBASE_PROJECT_ID || env.GOOGLE_CLIENT_ID || undefined;
      const verification = await verifyIdToken(idToken, { expectedAudience });
      if (!verification.ok || !verification.email) {
        res.status(401).json({ success: false, error: verification.error || 'Google sign-in verification failed' }); return;
      }
      if (!isOperatorAllowed(verification.email)) {
        const allowlistEmpty = getOperatorAllowlist().length === 0;
        res.status(403).json({
          success: false,
          error: allowlistEmpty
            ? 'No operators configured. Set MARINEDRIVE_OPERATOR_ALLOWLIST on the server.'
            : `Operator not authorized: ${verification.email}`
        });
        return;
      }
      const session = mintSession();
      res.json({ success: true, ...session, email: verification.email, message: 'Authenticated successfully' });
    });
    app.post('/api/auth/validate-token', (req, res) => {
      res.json({ valid: validateToken(req.body?.token) });
    });
    // GGMD-02: revoke all sessions (logout-all). Requires verified operator
    // identity in addition to the terminal session, matching kill/disarm.
    if (requireOperatorAuth) {
      app.post('/api/auth/logout-all', requireTerminalAuth, (req, res, next) => {
        requireOperatorAuth(req, res, next);
      }, (_req, res) => {
        const result = logoutAll();
        res.json({
          success: true,
          revokedAt: result.revokedAt,
          persisted: result.persisted,
          message: result.persisted
            ? 'All sessions revoked (logout-all).'
            : 'All sessions revoked in-memory, but revocation state could not be persisted to disk.'
        });
      });
    }
    // Read-only, unauthenticated diagnostic (GG-029 operational barrier). Exposes
    // booleans/counts only — never secrets or operator emails.
    app.get('/api/auth/status', (_req, res) => {
      const allowlistCount = getOperatorAllowlist().length;
      res.json({
        ok: true,
        configured,
        operatorAllowlistConfigured: allowlistCount > 0,
        operatorAllowlistCount: allowlistCount,
        message: !configured
          ? 'Terminal credentials not configured (TERMINAL_MASTER_HASH / TERMINAL_PASSWORD).'
          : (allowlistCount === 0
            ? 'Terminal configured but MARINEDRIVE_OPERATOR_ALLOWLIST is empty.'
            : 'Terminal auth ready.')
      });
    });
  }
  return { configured, requireTerminalAuth, registerRoutes, validateToken, logoutAll };
}
