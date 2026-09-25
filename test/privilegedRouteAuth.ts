import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequireOperatorAuth, createRequireTerminalAndOperatorAuth } from '../server/operatorAuth.js';

// Section 8/12: privileged actions require a server-verified Google/Firebase
// operator. A terminal session ALONE must not authorize NEW exposure (orders).

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

const verifyStub = async (token: string) => token === 'TOKEN_OK'
  ? { ok: true, email: 'ok@example.com', uid: 'u-ok' }
  : { ok: false, error: 'bad' };

function mockRes() {
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  return res;
}

test('a terminal session alone cannot authorize an operator action', async () => {
  const requireOperator = createRequireOperatorAuth({ skipInTest: false, verifyIdToken: verifyStub as any, isAllowed: () => true });
  const res = mockRes();
  let nextCalled = false;
  // Terminal auth already passed (simulated by reaching operator middleware),
  // but no Google ID token is present.
  await requireOperator({ headers: { 'x-user-id': 'ok@example.com', authorization: 'Bearer terminal' } } as any, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false, 'terminal token is not sufficient');
  assert.equal(res.statusCode, 401);
  assert.match(String(res.body.error), /Google ID token/i);
});

test('verified but non-allowlisted operator is rejected (403)', async () => {
  const requireOperator = createRequireOperatorAuth({ skipInTest: false, verifyIdToken: verifyStub as any, isAllowed: () => false });
  const res = mockRes();
  let nextCalled = false;
  await requireOperator({ headers: { 'x-google-id-token': 'TOKEN_OK' } } as any, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('verified allowlisted operator proceeds and identity is attached', async () => {
  const requireOperator = createRequireOperatorAuth({ skipInTest: false, verifyIdToken: verifyStub as any, isAllowed: (e) => e === 'ok@example.com' });
  const req: any = { headers: { 'x-google-id-token': 'TOKEN_OK' } };
  const res = mockRes();
  let nextCalled = false;
  await requireOperator(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.operatorEmail, 'ok@example.com');
});

test('combined middleware runs terminal auth first, then operator auth', async () => {
  const terminalOk = (_req: any, _res: any, next: any) => next();
  const combined = createRequireTerminalAndOperatorAuth(terminalOk as any);
  const res = mockRes();
  let nextCalled = false;
  // No Google token → operator layer rejects even though terminal passed.
  await combined({ headers: {} } as any, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('orders require the operator middleware; reduce-only cancel/unhook remain terminal (management)', () => {
  const routes = read('server/routes/alpacaRoutes.ts');
  assert.ok(/app\.post\('\/api\/alpaca\/order', requireOperator,/.test(routes), 'order placement is operator-gated');
  assert.ok(/app\.post\('\/api\/alpaca\/cancel', requireTerminalAuth,/.test(routes), 'cancel stays terminal (reduce-only management)');
  assert.ok(/app\.post\('\/api\/alpaca\/unhook', requireTerminalAuth,/.test(routes), 'unhook stays terminal (no new exposure)');
  assert.ok(/app\.post\('\/api\/alpaca\/credentials', requireOperator,/.test(routes), 'credential ops are operator-gated');
  assert.ok(/app\.post\('\/api\/alpaca\/live-arm', requireOperator,/.test(routes), 'LIVE arm is operator-gated');
});

test('the order client sends a fresh Google ID token (operatorAuth)', () => {
  const api = read('src/utils/alpacaOrderApi.ts');
  const orderFn = api.slice(api.indexOf('placeAlpacaOrder'));
  assert.ok(/operatorAuth:\s*true/.test(orderFn), 'placeAlpacaOrder requests operator auth');
});

test('starting the AutoTrader requires a verified operator; stopping stays terminal (management)', () => {
  const routes = read('server/routes/autoTraderRoutes.ts');
  assert.ok(routes.includes('resolveVerifiedOperator'), 'state route resolves verified identity');
  assert.ok(/OPERATOR_IDENTITY_REQUIRED/.test(routes), 'start without operator is rejected');
  // Start is gated inside the handler on running === true; stop is not.
  assert.ok(/body\.running === true/.test(routes), 'start path is the gated branch');
  const hook = read('src/hooks/useAutoTraderServerState.ts');
  assert.ok(/getOperatorAuthHeaders/.test(hook), 'client sends the Google token for state changes');
});

console.log('Privileged route auth assertions passed.');
