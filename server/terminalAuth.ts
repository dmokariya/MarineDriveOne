import crypto from 'node:crypto';
import type { Express, RequestHandler, Response } from 'express';
import { verifyGoogleIdToken } from './utils/googleIdToken.js';
import { isOperatorAllowed, getOperatorAllowlist } from './operatorAuth.js';

const DEFAULT_SALT = 'REPLACE_WITH_A_RANDOM_32_BYTE_SALT';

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
  deps: { verifyIdToken?: typeof verifyGoogleIdToken } = {}
) {
  const verifyIdToken = deps.verifyIdToken || verifyGoogleIdToken;
  const salt = env.TERMINAL_SALT || DEFAULT_SALT;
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
  const sign = (expiry: number) => crypto.createHmac('sha256', masterHash!)
    .update(`${expiry}_marinedrive_session`).digest('hex');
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
    message: 'Terminal credentials are not configured. Set TERMINAL_MASTER_HASH (or TERMINAL_PASSWORD) and MARINEDRIVE_OPERATOR_ALLOWLIST on the server.'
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
  function registerRoutes(app: Express) {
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
  return { configured, requireTerminalAuth, registerRoutes, validateToken };
}
