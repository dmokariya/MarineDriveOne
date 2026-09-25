import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, RequestHandler, Response } from 'express';
import { verifyGoogleIdToken } from './utils/googleIdToken.js';
import { isOperatorAllowed, getOperatorAllowlist } from './operatorAuth.js';
import { getAdminFirestore } from './durableServerState.js';

const DEFAULT_SALT = 'REPLACE_WITH_A_RANDOM_32_BYTE_SALT';
const DEFAULT_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || 'data';
const OWNER_STATE_COLLECTION = 'marinedrive_terminal_auth';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const OWNER_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_PATTERN = /^[a-f0-9]{64}$/i;

type TerminalRequest = Request & {
  terminalSessionOwner?: string;
  terminalSessionExpiresAt?: number;
};

type OwnerState = { generation: string };

type TokenParts = { expiry: number; ownerKey: string; signature: string };

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function ownerKeyForEmail(email: string): string {
  return crypto.createHash('sha256').update(`terminal-owner:${normalizeEmail(email)}`).digest('base64url');
}

function isGeneration(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value);
}

function readOwnerStateFile(file: string): OwnerState | null {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as OwnerState;
    return parsed && isGeneration(parsed.generation) ? parsed : null;
  } catch {
    return null;
  }
}

function writeOwnerStateFile(file: string, state: OwnerState): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

function readTokenParts(token: unknown): TokenParts | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expiry = Number(parts[0]);
  if (!Number.isSafeInteger(expiry) || expiry <= 0 || !OWNER_KEY_PATTERN.test(parts[1]) || !SIGNATURE_PATTERN.test(parts[2])) {
    return null;
  }
  return { expiry, ownerKey: parts[1], signature: parts[2] };
}

export function createTerminalAuth(
  env: NodeJS.ProcessEnv = process.env,
  deps: { verifyIdToken?: typeof verifyGoogleIdToken } = {},
  options: { dataDir?: string } = {}
) {
  const verifyIdToken = deps.verifyIdToken || verifyGoogleIdToken;
  const salt = env.TERMINAL_SALT || DEFAULT_SALT;
  const dataDir = options.dataDir || env.MARINEDRIVE_DATA_DIR || env.GOLDENGATE_DATA_DIR ||
    process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || DEFAULT_DATA_DIR;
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
  const equalHex = (a: string, b: string) => /^[a-f0-9]{64}$/i.test(a) &&
    /^[a-f0-9]{64}$/i.test(b) &&
    crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

  const ownerStateFile = (ownerKey: string) => path.join(dataDir, `terminal_owner_${ownerKey}.json`);

  async function readOwnerGeneration(ownerKey: string): Promise<string | null> {
    const db = getAdminFirestore(env);
    if (db) {
      const snap = await db.collection(OWNER_STATE_COLLECTION).doc(ownerKey).get();
      if (!snap.exists) return null;
      const generation = (snap.data()?.payload as OwnerState | undefined)?.generation;
      return isGeneration(generation) ? generation : null;
    }
    return readOwnerStateFile(ownerStateFile(ownerKey))?.generation ?? null;
  }

  async function ensureOwnerGeneration(ownerKey: string): Promise<string> {
    const db = getAdminFirestore(env);
    if (db) {
      return db.runTransaction(async (tx: any) => {
        const ref = db.collection(OWNER_STATE_COLLECTION).doc(ownerKey);
        const snap = await tx.get(ref);
        const current = snap.exists ? (snap.data()?.payload as OwnerState | undefined)?.generation : null;
        if (isGeneration(current)) return current;
        const generation = crypto.randomBytes(16).toString('hex');
        tx.set(ref, { payload: { generation }, updatedAtMs: Date.now() });
        return generation;
      });
    }
    const file = ownerStateFile(ownerKey);
    const current = readOwnerStateFile(file);
    if (current) return current.generation;
    const generation = crypto.randomBytes(16).toString('hex');
    if (!writeOwnerStateFile(file, { generation })) throw new Error('TERMINAL_OWNER_STATE_UNAVAILABLE');
    return generation;
  }

  async function rotateOwnerGeneration(ownerKey: string): Promise<string | null> {
    const db = getAdminFirestore(env);
    if (db) {
      return db.runTransaction(async (tx: any) => {
        const ref = db.collection(OWNER_STATE_COLLECTION).doc(ownerKey);
        const snap = await tx.get(ref);
        const current = snap.exists ? (snap.data()?.payload as OwnerState | undefined)?.generation : null;
        if (!isGeneration(current)) return null;
        const generation = crypto.randomBytes(16).toString('hex');
        tx.set(ref, { payload: { generation }, updatedAtMs: Date.now() });
        return generation;
      });
    }
    const file = ownerStateFile(ownerKey);
    const current = readOwnerStateFile(file);
    if (!current) return null;
    const generation = crypto.randomBytes(16).toString('hex');
    if (!writeOwnerStateFile(file, { generation })) return null;
    return generation;
  }

  const sign = (expiry: number, ownerKey: string, generation: string) => crypto.createHmac('sha256', masterHash!)
    .update(`${expiry}.${ownerKey}.${generation}.marinedrive_session_v2`).digest('hex');

  async function validateToken(token: unknown, now = Date.now(), expectedEmail?: string): Promise<boolean> {
    if (!masterHash) return false;
    const parts = readTokenParts(token);
    if (!parts || parts.expiry <= now) return false;
    if (expectedEmail && parts.ownerKey !== ownerKeyForEmail(expectedEmail)) return false;
    try {
      const generation = await readOwnerGeneration(parts.ownerKey);
      if (!generation) return false;
      return equalHex(parts.signature, sign(parts.expiry, parts.ownerKey, generation));
    } catch {
      return false;
    }
  }

  async function mintSession(email: string): Promise<{ token: string; expiresAt: number }> {
    if (!masterHash) throw new Error('TERMINAL_AUTH_NOT_CONFIGURED');
    const ownerKey = ownerKeyForEmail(email);
    const generation = await ensureOwnerGeneration(ownerKey);
    const expiry = Date.now() + TOKEN_TTL_MS;
    return { token: `${expiry}.${ownerKey}.${sign(expiry, ownerKey, generation)}`, expiresAt: expiry };
  }

  async function logoutAll(email: string): Promise<{ ok: boolean; revokedAt: number; persisted: boolean }> {
    const revokedAt = Date.now();
    try {
      const generation = await rotateOwnerGeneration(ownerKeyForEmail(email));
      return { ok: generation !== null, revokedAt, persisted: generation !== null };
    } catch {
      return { ok: false, revokedAt, persisted: false };
    }
  }

  const unavailable = (res: Response) => res.status(503).json({
    success: false, errorType: 'TERMINAL_AUTH_NOT_CONFIGURED',
    message: 'Terminal credentials are not configured on this deployment.'
  });

  const requireTerminalAuth: RequestHandler = async (req, res, next) => {
    if (!configured) { unavailable(res); return; }
    const header = req.headers.authorization || req.headers['x-terminal-token'];
    const token = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '') : req.body?.token;
    const parts = readTokenParts(token);
    if (!parts || !(await validateToken(token))) {
      res.status(401).json({ success: false, errorType: 'UNAUTHORIZED_API_CALL', message: 'Valid terminal session required.' });
      return;
    }
    (req as TerminalRequest).terminalSessionOwner = parts.ownerKey;
    (req as TerminalRequest).terminalSessionExpiresAt = parts.expiry;
    next();
  };

  function registerRoutes(app: Express, _requireOperatorAuth?: RequestHandler) {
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
      const email = normalizeEmail(verification.email);
      if (!isOperatorAllowed(email)) {
        const allowlistEmpty = getOperatorAllowlist().length === 0;
        res.status(403).json({
          success: false,
          error: allowlistEmpty
            ? 'No operators configured. Set MARINEDRIVE_OPERATOR_ALLOWLIST on the server.'
            : `Operator not authorized: ${email}`
        });
        return;
      }
      try {
        const session = await mintSession(email);
        res.json({ success: true, ...session, email, message: 'Authenticated successfully' });
      } catch {
        res.status(503).json({ success: false, error: 'Terminal session store unavailable.' });
      }
    });

    app.post('/api/auth/validate-token', async (req, res) => {
      res.json({ valid: await validateToken(req.body?.token) });
    });

    app.post('/api/auth/logout-all', requireTerminalAuth, async (req, res) => {
      const idToken = req.headers['x-google-id-token'];
      if (typeof idToken !== 'string' || !idToken) {
        res.status(401).json({ success: false, error: 'GOOGLE_ID_TOKEN_REQUIRED' });
        return;
      }
      const expectedAudience = env.FIREBASE_PROJECT_ID || env.GOOGLE_CLIENT_ID || undefined;
      const verification = await verifyIdToken(idToken, { expectedAudience });
      if (!verification.ok || !verification.email) {
        res.status(401).json({ success: false, error: verification.error || 'Google sign-in verification failed' });
        return;
      }
      const email = normalizeEmail(verification.email);
      if (!isOperatorAllowed(email)) {
        res.status(403).json({ success: false, error: 'Operator not authorized' });
        return;
      }
      if ((req as TerminalRequest).terminalSessionOwner !== ownerKeyForEmail(email)) {
        res.status(403).json({ success: false, error: 'Terminal session does not belong to the verified operator.' });
        return;
      }
      const result = await logoutAll(email);
      if (!result.ok) {
        res.status(503).json({ success: false, error: 'Terminal session revocation unavailable.' });
        return;
      }
      res.json({
        success: true,
        revokedAt: result.revokedAt,
        persisted: result.persisted,
        message: 'Your sessions revoked.'
      });
    });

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
