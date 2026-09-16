// test/operatorAuthSignature.ts
// GGMD-035a: operator identity must be cryptographically verified. A forged
// `x-google-id-token` payload (base64 claims carrying an allowlisted email) must
// never reach operator-only routes, and a verifier outage must fail closed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequireOperatorAuth } from '../server/operatorAuth.js';

const ALLOWED = 'ops@marinedrive.trade';

function makeRes() {
  const captured: { status: number | null; body: any } = { status: null, body: null };
  const res: any = {
    status(s: number) { captured.status = s; return res; },
    json(b: any) { captured.body = b; return res; }
  };
  return { res, captured };
}

function run(mw: any, req: any) {
  const { res, captured } = makeRes();
  let nextCalled = false;
  return Promise.resolve(mw(req, res, () => { nextCalled = true; }))
    .then(() => ({ captured, nextCalled, req }));
}

test('forged operator token is rejected and never reaches the next handler', async () => {
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: (email) => email === ALLOWED,
    verifyIdToken: async () => ({ ok: false, error: 'Google rejected the ID token' })
  });
  const { captured, nextCalled } = await run(mw, { headers: { 'x-google-id-token': 'FORGED' } });
  assert.equal(nextCalled, false);
  assert.equal(captured.status, 401);
});

test('missing operator token is rejected', async () => {
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: () => true,
    verifyIdToken: async () => ({ ok: true, email: ALLOWED })
  });
  const { captured, nextCalled } = await run(mw, { headers: {} });
  assert.equal(nextCalled, false);
  assert.equal(captured.status, 401);
});

test('verifier outage fails closed with 503 (never a pass-through)', async () => {
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: () => true,
    verifyIdToken: async () => { throw new Error('network down'); }
  });
  const { captured, nextCalled } = await run(mw, { headers: { 'x-google-id-token': 'ANY' } });
  assert.equal(nextCalled, false);
  assert.equal(captured.status, 503);
});

test('verified allowlisted operator passes and carries the verified email', async () => {
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: (email) => email === ALLOWED,
    verifyIdToken: async () => ({ ok: true, email: ALLOWED })
  });
  const req: any = { headers: { 'x-google-id-token': 'GOOD' } };
  const { nextCalled } = await run(mw, req);
  assert.equal(nextCalled, true);
  assert.equal(req.operatorEmail, ALLOWED);
});

test('verified but non-allowlisted operator is forbidden', async () => {
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: (email) => email === ALLOWED,
    verifyIdToken: async () => ({ ok: true, email: 'stranger@example.com' })
  });
  const { captured, nextCalled } = await run(mw, { headers: { 'x-google-id-token': 'FOREIGN' } });
  assert.equal(nextCalled, false);
  assert.equal(captured.status, 403);
});

test('the raw token is handed to the verifier (no local claim decoding)', async () => {
  let seen: { token?: unknown; opts?: any } = {};
  const mw = createRequireOperatorAuth({
    skipInTest: false,
    isAllowed: () => true,
    verifyIdToken: async (token, opts) => { seen = { token, opts }; return { ok: true, email: ALLOWED }; }
  });
  await run(mw, { headers: { 'x-google-id-token': 'RAW.TOKEN.SIG' } });
  assert.equal(seen.token, 'RAW.TOKEN.SIG');
  assert.ok(seen.opts && typeof seen.opts === 'object' && 'expectedAudience' in seen.opts);
});
