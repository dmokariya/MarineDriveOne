// server/verifiedIdentity.ts
// Single operator-identity authority: a server-VERIFIED Google/Firebase ID token.
//
// `x-user-id` and any localStorage email are DISPLAY/hints only and must never
// authorize private or privileged server access. Anything that needs to know who
// the operator is must resolve it here (or via `requireVerifiedOperator`).
//
// The token is verified with Google on every call (signature/expiry/audience +
// verified email). Operator-only routes additionally require the email to be on
// MARINEDRIVE_OPERATOR_ALLOWLIST.

import type { Request, RequestHandler, Response, NextFunction } from 'express';
import { verifyGoogleIdToken } from './utils/googleIdToken.js';
import { isOperatorAllowed, getOperatorAllowlist } from './operatorAuth.js';

export interface VerifiedOperatorIdentity {
  /** Verified subject (Firebase/Google uid) when present in the token. */
  uid: string | null;
  /** Verified operator email (lowercased). */
  email: string;
}

export interface VerifiedIdentityDeps {
  verify?: typeof verifyGoogleIdToken;
  validateTerminalSession?: (token: unknown, ownerEmail: string, now?: number) => Promise<boolean>;
}

export function readGoogleIdToken(req: Request): string | null {
  const header = req.headers['x-google-id-token'];
  return typeof header === 'string' && header ? header : null;
}

/** Verify the request's Google ID token and return the operator, or null. */
export async function resolveVerifiedOperator(
  req: Request,
  deps: VerifiedIdentityDeps = {}
): Promise<VerifiedOperatorIdentity | null> {
  const token = readGoogleIdToken(req);
  if (!token) return null;
  const verify = deps.verify || verifyGoogleIdToken;
  const expectedAudience = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLIENT_ID || undefined;
  try {
    const verification = await verify(token, { expectedAudience });
    if (!verification.ok || !verification.email) return null;
    return { uid: verification.uid ?? null, email: verification.email.toLowerCase().trim() };
  } catch {
    return null;
  }
}

/**
 * The private-data owner id, derived ONLY from the verified token. Never from
 * `x-user-id`, localStorage, or any client-asserted value.
 */
export async function resolveVerifiedUserId(req: Request, deps: VerifiedIdentityDeps = {}): Promise<string | null> {
  const identity = await resolveVerifiedOperator(req, deps);
  return identity ? (identity.uid || identity.email) : null;
}

/** Require ANY verified Google identity (not necessarily an allowlisted operator). */
export function createRequireVerifiedIdentity(deps: VerifiedIdentityDeps = {}): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = await resolveVerifiedOperator(req, deps);
    if (!identity) {
      res.status(401).json({
        success: false,
        errorType: 'GOOGLE_ID_TOKEN_REQUIRED',
        message: 'A valid Google/Firebase ID token is required (x-google-id-token).'
      });
      return;
    }
    (req as Request & { verifiedOperator?: VerifiedOperatorIdentity }).verifiedOperator = identity;
    next();
  };
}

/**
 * Job 1: the SINGLE private-route authority. Requires a server-verified,
 * non-anonymous Google/Firebase identity. It deliberately does NOT accept the
 * terminal session and NEVER trusts `x-user-id`. Compatibility metadata is inert.
 */
function readTerminalToken(req: Request): string | null {
  const header = req.headers.authorization || req.headers['x-terminal-token'];
  if (typeof header === 'string' && header) return header.replace(/^Bearer\s+/i, '');
  const bodyToken = (req as Request & { body?: { token?: unknown } }).body?.token;
  return typeof bodyToken === 'string' && bodyToken ? bodyToken : null;
}

export function createRequireVerifiedUser(deps: VerifiedIdentityDeps = {}): RequestHandler {
  const validateTerminalSession = deps.validateTerminalSession || (async () => false);
  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = await resolveVerifiedOperator(req, deps);
    if (!identity) {
      res.status(401).json({
        success: false,
        errorType: 'GOOGLE_ID_TOKEN_REQUIRED',
        message: 'A valid Google/Firebase ID token is required (x-google-id-token).'
      });
      return;
    }
    const terminalToken = readTerminalToken(req);
    if (!terminalToken || !(await validateTerminalSession(terminalToken, identity.email))) {
      res.status(401).json({
        success: false,
        errorType: 'TERMINAL_SESSION_REQUIRED',
        message: 'A valid terminal session is required for private access.'
      });
      return;
    }
    (req as Request & { verifiedOperator?: VerifiedOperatorIdentity }).verifiedOperator = identity;
    next();
  };
}

/** Require a verified operator on the server allowlist (privileged actions). */
export function createRequireVerifiedOperator(deps: VerifiedIdentityDeps = {}): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = await resolveVerifiedOperator(req, deps);
    if (!identity) {
      res.status(401).json({
        success: false,
        errorType: 'GOOGLE_ID_TOKEN_REQUIRED',
        message: 'A valid Google/Firebase ID token is required (x-google-id-token).'
      });
      return;
    }
    if (!isOperatorAllowed(identity.email)) {
      const empty = getOperatorAllowlist().length === 0;
      res.status(403).json({
        success: false,
        errorType: 'OPERATOR_NOT_AUTHORIZED',
        message: empty
          ? 'No operators configured. Set MARINEDRIVE_OPERATOR_ALLOWLIST on the server.'
          : `Operator not authorized: ${identity.email}`
      });
      return;
    }
    (req as Request & { verifiedOperator?: VerifiedOperatorIdentity }).verifiedOperator = identity;
    next();
  };
}

export function getVerifiedOperator(req: Request): VerifiedOperatorIdentity | null {
  return (req as Request & { verifiedOperator?: VerifiedOperatorIdentity }).verifiedOperator ?? null;
}

/**
 * Job 1: the private-data scope owner, derived ONLY from the verified identity
 * attached by the verified-identity middleware. Never `x-user-id`, query or body.
 * Falls back to the single-operator default only when no per-user scope exists.
 */
export function requestUserId(req: Request): string {
  const identity = getVerifiedOperator(req);
  return identity ? (identity.uid || identity.email) : 'default_user';
}
