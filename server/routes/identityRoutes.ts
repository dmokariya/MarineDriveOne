import type { Express } from 'express';
import {
  createRequireVerifiedIdentity,
  getVerifiedOperator,
  type VerifiedIdentityDeps
} from '../verifiedIdentity.js';

/**
 * Single operator-identity authority endpoint. The client sends its Firebase ID
 * token (`x-google-id-token`); the server verifies it with Google and returns the
 * authoritative operator identity. `x-user-id` is ignored entirely. Read-only.
 */
export function registerIdentityRoutes(app: Express, deps: VerifiedIdentityDeps = {}): void {
  const requireVerified = createRequireVerifiedIdentity(deps);
  app.get('/api/identity/verified', requireVerified, (req, res) => {
    const identity = getVerifiedOperator(req);
    res.json({
      success: true,
      identity: { uid: identity?.uid ?? null, email: identity?.email ?? null },
      authority: 'FIREBASE_ID_TOKEN',
      mayAlterTrading: false
    });
  });
}
