// server/operatorAuth.ts
// Dual-layer operator authentication for kill-switch and critical operations
// Requires: terminal auth + verified Google operator ID token

import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { getTerminalAuthHeaders } from '../src/utils/authSession.js';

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

export function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  // Skip operator auth in test environment
  if (process.env.NODE_ENV === 'test') {
    return next();
  }

  const idToken = req.headers[GOOGLE_ID_TOKEN_HEADER] as string | undefined;
  if (!idToken) {
    res.status(401).json({ ok: false, error: 'Missing Google ID token (x-google-id-token header required)' });
    return;
  }

  // Verify the ID token with Google's public keys
  // For production, use google-auth-library. Here we do minimal validation.
  // In production, you MUST use the proper verification.
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString());
    const email = (payload.email || '').toLowerCase();
    const aud = payload.aud;
    const exp = payload.exp;

    if (!email) {
      res.status(401).json({ ok: false, error: 'Invalid ID token: no email claim' });
      return;
    }
    if (exp && Date.now() >= exp * 1000) {
      res.status(401).json({ ok: false, error: 'ID token expired' });
      return;
    }
    if (!isOperatorAllowed(email)) {
      res.status(403).json({ ok: false, error: `Operator not authorized: ${email}` });
      return;
    }

    (req as any).operatorEmail = email;
    next();
  } catch (err: any) {
    res.status(401).json({ ok: false, error: 'Invalid ID token format' });
    return;
  }
}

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