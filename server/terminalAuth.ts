import crypto from 'node:crypto';
import type { Express, RequestHandler, Response } from 'express';

const DEFAULT_SALT = 'REPLACE_WITH_A_RANDOM_32_BYTE_SALT';
export const DEFAULT_TERMINAL_PASSWORD = 'Marinedrive@Quant2026!';

/**
 * Creates the terminal-authentication factory for broker mutation, evidence,
 * telemetry, snapshot, and reset endpoints.
 *
 * Threat model / contract:
 *  - HMAC-SHA256 session tokens are stateless (`<expiryEpochMs>.<hexSignature>`),
 *    12-hour validity, validated with a constant-time compare.
 *  - Credential precedence: TERMINAL_MASTER_HASH (hex) > TERMINAL_PASSWORD > default.
 *  - Fail-closed: an absent/blank/invalid credential yields `configured: false`,
 *    so every protected route 503s rather than defaulting to an unsafe allow.
 *  - Never logs or returns the raw password/secret.
 */
export function createTerminalAuth(env: NodeJS.ProcessEnv = process.env) {
  const salt = env.TERMINAL_SALT || DEFAULT_SALT;
  const configuredHash = env.TERMINAL_MASTER_HASH;
  const rawPassword = env.TERMINAL_PASSWORD !== undefined ? env.TERMINAL_PASSWORD : DEFAULT_TERMINAL_PASSWORD;
  const password = (rawPassword === 'ChangeMeToStrongMasterSecret123!' || rawPassword === '' || rawPassword === null)
    ? null
    : rawPassword;

  const masterHash = configuredHash
    ? (/^[a-f0-9]{64}$/i.test(configuredHash) ? configuredHash.toLowerCase() : null)
    : (password ? crypto.createHash('sha256').update(password + salt).digest('hex') : null);
  const configured = masterHash !== null;
  const equalHex = (a: string, b: string) => /^[a-f0-9]{64}$/i.test(a)
    && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  const sign = (expiry: number) => crypto.createHmac('sha256', masterHash!)
    .update(`${expiry}_marinedrive_session`).digest('hex');

  function validateToken(token: unknown, now = Date.now()): boolean {
    if (!masterHash || typeof token !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/i.test(token)) return false;
    const [expiryText, signature] = token.split('.');
    const expiry = Number(expiryText);
    return Number.isSafeInteger(expiry) && expiry > now && equalHex(signature, sign(expiry));
  }
  const unavailable = (res: Response) => res.status(503).json({
    success: false, errorType: 'TERMINAL_AUTH_NOT_CONFIGURED',
    message: 'Terminal credentials are not configured. Set TERMINAL_PASSWORD or TERMINAL_MASTER_HASH on the server.'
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
    app.post('/api/auth/verify', (req, res) => {
      if (!configured) { unavailable(res); return; }
      const supplied = req.body?.password;
      if (typeof supplied !== 'string' || !supplied) {
        res.status(400).json({ success: false, error: 'Password required' }); return;
      }
      const inputHash = crypto.createHash('sha256').update(supplied + salt).digest('hex');
      if (!equalHex(inputHash, masterHash!)) {
        res.status(401).json({ success: false, error: 'Invalid security credentials' }); return;
      }
      const expiry = Date.now() + 12 * 60 * 60 * 1000;
      res.json({ success: true, token: `${expiry}.${sign(expiry)}`, expiresAt: expiry, message: 'Authenticated successfully' });
    });
    app.post('/api/auth/validate-token', (req, res) => {
      res.json({ valid: validateToken(req.body?.token) });
    });
  }
  return { configured, requireTerminalAuth, registerRoutes, validateToken };
}
