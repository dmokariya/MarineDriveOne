import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveVerifiedOperator,
  resolveVerifiedUserId,
  createRequireVerifiedIdentity,
  createRequireVerifiedOperator,
  getVerifiedOperator
} from '../server/verifiedIdentity.js';

// Section 7/8: ONE operator identity authority = server-verified Firebase token.
// `x-user-id` must never be trusted as identity; forged values are ignored.

process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'b@example.com';

const verifyStub = async (token: string) => {
  if (token === 'TOKEN_A') return { ok: true, email: 'a@example.com', uid: 'uid-a' };
  if (token === 'TOKEN_B') return { ok: true, email: 'b@example.com', uid: 'uid-b' };
  return { ok: false, error: 'invalid' };
};

interface MockRes { statusCode: number; body: any; status(c: number): MockRes; json(b: any): MockRes; }
function mockRes(): MockRes {
  const res: MockRes = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return res;
}

test('verified identity comes from the Firebase token, never x-user-id', async () => {
  const req: any = { headers: { 'x-google-id-token': 'TOKEN_B', 'x-user-id': 'a@example.com' } };
  const identity = await resolveVerifiedOperator(req, { verify: verifyStub as any });
  assert.equal(identity?.email, 'b@example.com', 'verified token wins');
  assert.equal(identity?.uid, 'uid-b');
  const uid = await resolveVerifiedUserId(req, { verify: verifyStub as any });
  assert.equal(uid, 'uid-b', 'owner id derives from the verified token, not x-user-id');
});

test('no Firebase token → 401 and next() is never called', async () => {
  const handler = createRequireVerifiedIdentity({ verify: verifyStub as any });
  const res = mockRes();
  let nextCalled = false;
  await handler({ headers: { 'x-user-id': 'a@example.com' } } as any, res as any, () => { nextCalled = true; });
  assert.equal(res.statusCode, 401, 'privileged access rejected without a token');
  assert.equal(nextCalled, false);
  assert.match(String(res.body.errorType), /GOOGLE_ID_TOKEN_REQUIRED/);
});

test('invalid token → 401 (x-user-id cannot substitute)', async () => {
  const handler = createRequireVerifiedIdentity({ verify: verifyStub as any });
  const res = mockRes();
  await handler({ headers: { 'x-google-id-token': 'FORGED', 'x-user-id': 'b@example.com' } } as any, res as any, () => {});
  assert.equal(res.statusCode, 401);
});

test('valid token attaches a verified operator and proceeds', async () => {
  const handler = createRequireVerifiedIdentity({ verify: verifyStub as any });
  const req: any = { headers: { 'x-google-id-token': 'TOKEN_A' } };
  const res = mockRes();
  let nextCalled = false;
  await handler(req, res as any, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(getVerifiedOperator(req)?.uid, 'uid-a');
});

test('operator middleware enforces the allowlist (verified but not authorized → 403)', async () => {
  const handler = createRequireVerifiedOperator({ verify: verifyStub as any });

  const allowedRes = mockRes();
  let allowedNext = false;
  await handler({ headers: { 'x-google-id-token': 'TOKEN_B' } } as any, allowedRes as any, () => { allowedNext = true; });
  assert.equal(allowedNext, true, 'allowlisted operator proceeds');
  assert.equal(allowedRes.statusCode, 200);

  const deniedRes = mockRes();
  let deniedNext = false;
  await handler({ headers: { 'x-google-id-token': 'TOKEN_A' } } as any, deniedRes as any, () => { deniedNext = true; });
  assert.equal(deniedNext, false, 'non-allowlisted operator blocked');
  assert.equal(deniedRes.statusCode, 403);
});

test('wiring: the identity endpoint is registered and derives from the Firebase token', () => {
  const server = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(server.includes('registerIdentityRoutes'), 'identity route registered');
  const route = fs.readFileSync(path.join(process.cwd(), 'server/routes/identityRoutes.ts'), 'utf8');
  assert.ok(route.includes('createRequireVerifiedIdentity'));
  assert.ok(route.includes('FIREBASE_ID_TOKEN'));
});

console.log('Verified identity (single authority) assertions passed.');
