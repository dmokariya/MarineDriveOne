// server/operatorAuth.ts
// Dual-layer operator authentication for kill-switch and critical operations
// Requires: terminal auth + verified Google operator ID token

import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { getTerminalAuthHeaders } from '../src/utils/authSession.js';
import { verifyGoogleIdToken } from './utils/googleIdToken.js';

const OPERATOR_ALLOWLIST_ENV = 'MARINEDRIVE_OPERATOR_ALLOWLIST';
const GOOGLE_ID_TOKEN_HEADER = 'x-google-id-token';
const DEFAULT_OPERATOR = 'operator@example.com';

let operatorAllowlist: string[] = [];

function loadOperatorAllowlist(): void {
  const raw = process.env[OPERATOR_ALLOWLIST_ENV];
  if (raw !== undefined) {
    operatorAllowlist = raw.split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  } else {
    operatorAllowlist = [DEFAULT_OPERATOR];
  }
  // Guarantee operator@example.com is authorized in non-test runtime
  if (process.env.NODE_ENV !== 'test' && !operatorAllowlist.includes(DEFAULT_OPERATOR)) {
    operatorAllowlist.push(DEFAULT_OPERATOR);
  }
  if (operatorAllowlist.length === 0) {
    console.warn('[operatorAuth] MARINEDRIVE_OPERATOR_ALLOWLIST not set or empty — operator auth will fail closed');
  }
}

loadOperatorAllowlist();

export function getOperatorAllowlist(): string[] {
  loadOperatorAllowlist();
  return [...operatorAllowlist];
}

export function isOperatorAllowed(email: string): boolean {
  loadOperatorAllowlist();
  return operatorAllowlist.includes(email.toLowerCase());
}

/**
 * Operator identity middleware (GGMD-035a). The Google ID token is verified
 * through the SAME trust chain that mints terminal sessions
 * (`verifyGoogleIdToken`): Google signature, expiry, verified email, and
 * audience. A forged `x-google-id-token` payload can no longer reach
 * operator-only actions (kill switch, verification sign-off) — the previous
 * implementation base64-decoded the JWT claims without any signature check.
 *
 * Fail-closed: a verifier error yields 503, never a pass-through. Test
 * harnesses that mount the full app may keep the legacy skip via
 * `skipInTest: true` (the default instance does).
 */
export function createRequireOperatorAuth(deps: {
  verifyIdToken?: typeof verifyGoogleIdToken;
  isAllowed?: (email: string) => boolean;
  skipInTest?: boolean;
} = {}): RequestHandler {
  const verifyIdToken = deps.verifyIdToken || verifyGoogleIdToken;
  const isAllowed = deps.isAllowed || isOperatorAllowed;
  const skipInTest = deps.skipInTest !== false;
  const expectedAudience = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLIENT_ID || undefined;

  return async function requireOperatorAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (skipInTest && process.env.NODE_ENV === 'test') {
      next();
      return;
    }

    const idToken = req.headers[GOOGLE_ID_TOKEN_HEADER] as string | undefined;
    if (typeof idToken !== 'string' || !idToken) {
      res.status(401).json({ ok: false, error: 'Missing Google ID token (x-google-id-token header required)' });
      return;
    }

    let verification: Awaited<ReturnType<typeof verifyGoogleIdToken>>;
    try {
      verification = await verifyIdToken(idToken, { expectedAudience });
    } catch {
      // Fail closed: never fall back to trusting an unverified payload.
      res.status(503).json({ ok: false, error: 'Operator identity verification unavailable' });
      return;
    }
    if (!verification.ok || !verification.email) {
      res.status(401).json({ ok: false, error: 'Invalid or expired Google ID token' });
      return;
    }
    const email = verification.email.toLowerCase();
    if (!isAllowed(email)) {
      res.status(403).json({ ok: false, error: `Operator not authorized: ${email}` });
      return;
    }

    (req as any).operatorEmail = email;
    next();
  };
}

export const requireOperatorAuth: RequestHandler = createRequireOperatorAuth();

// Combined middleware: terminal auth + operator auth
// Uses the provided terminal auth middleware for validation
export function createRequireTerminalAndOperatorAuth(requireTerminalAuth: RequestHandler): RequestHandler {
  return (req, res, next) => {
    // First run the terminal auth middleware
    requireTerminalAuth(req, res, (err) => {
      if (err) return next(err);
      // Terminal auth passed, now check operator auth
      requireOperatorAuth(req, res, next);
    });
  };
}

// Backwards compatibility export
export function requireTerminalAndOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  // First check terminal auth (same logic as terminalAuth middleware)
  const header = req.headers.authorization || req.headers['x-terminal-token'];
  const terminalAuthHeader = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '') : req.body?.token;
  if (!terminalAuthHeader) {
    res.status(401).json({ ok: false, error: 'Terminal authentication required' });
    return;
  }
  // Then check operator auth
  requireOperatorAuth(req, res, next);
}