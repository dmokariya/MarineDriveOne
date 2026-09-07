import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import crypto from 'node:crypto';
import { createTerminalAuth } from '../server/terminalAuth.js';
import { registerRiskRoutes } from '../server/routes/riskRoutes.js';
import { getRiskState } from '../server/riskStore.js';

// Ensure test environment skips operator auth
process.env.NODE_ENV = 'test';
process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'test@marinedrive.io';

test('terminal auth rejects fabricated credentials and preserves valid risk controls', async () => {
  const app = express();
  app.use(express.json());
  const auth = createTerminalAuth({ TERMINAL_PASSWORD: 'test-only-strong-passphrase' });
  auth.registerRoutes(app);
  registerRiskRoutes(app, auth.requireTerminalAuth);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = (route: string, body: any, headers: Record<string, string> = {}) =>
    fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await fetch(url + '/api/server/risk-state')).status, 200);
    const before = getRiskState();
    for (const route of ['/api/server/kill-switch', '/api/server/risk-state', '/api/zerodha/record-trade-result']) {
      for (const headers of [{}, { Authorization: 'Bearer ' + 'x'.repeat(80) }, { 'x-terminal-token': '1234567890123.zz' }]) {
        const response = await post(route, { active: true, apiKey: 'fakekey', accessToken: 'fake-token-long-enough', pnlINR: -50 }, headers);
        assert.equal(response.status, 401, route);
      }
    }
    assert.deepEqual(getRiskState(), before, 'unauthorized writes have no side effects');
    assert.equal((await post('/api/auth/verify', { password: 'wrong' })).status, 401);
    const login = await (await post('/api/auth/verify', { password: 'test-only-strong-passphrase' })).json() as any;
    assert.equal(auth.validateToken(login.token), true);
    assert.equal(auth.validateToken(login.token + '.extra'), false);
    assert.equal(auth.validateToken(login.token, login.expiresAt), false);
    assert.equal((await post('/api/server/kill-switch', { active: true }, { Authorization: 'Bearer ' + login.token })).status, 200);
    assert.equal(getRiskState().isServerKillSwitchActive, true);
    assert.equal((await post('/api/server/kill-switch', { active: false }, { 'x-terminal-token': login.token })).status, 200);
    assert.equal((await post('/api/server/risk-state', { token: login.token, accountEquity: 123456 })).status, 200);
    assert.equal('token' in getRiskState(), false);
    assert.equal((await post('/api/server/risk-state', { token: login.token, accountEquity: -1 })).status, 400);
    assert.equal((await post('/api/zerodha/record-trade-result', { token: login.token, pnlINR: -20 })).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});

test('hash-only configuration issues a valid session for the matching password', async () => {
  const password = 'test-only-hash-password';
  const hash = crypto.createHash('sha256').update(password + 'test-salt').digest('hex');
  const auth = createTerminalAuth({ TERMINAL_MASTER_HASH: hash, TERMINAL_SALT: 'test-salt' });
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/auth/verify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password })
    });
    assert.equal(response.status, 200);
    assert.equal(auth.validateToken((await response.json() as any).token), true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('default configuration provides valid terminal session for canonical master password', async () => {
  const auth = createTerminalAuth({});
  assert.equal(auth.configured, true);
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/auth/verify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Goldengate@Quant2026!' })
    });
    assert.equal(response.status, 200);
    const body = await response.json() as any;
    assert.equal(auth.validateToken(body.token), true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('placeholder and malformed configuration never authorize operations', () => {
  for (const env of [{ TERMINAL_PASSWORD: '' }, { TERMINAL_MASTER_HASH: 'bad' },
    { TERMINAL_PASSWORD: 'ChangeMeToStrongMasterSecret123!' }]) {
    const auth = createTerminalAuth(env);
    assert.equal(auth.configured, false);
    assert.equal(auth.validateToken('1234567890123.' + 'a'.repeat(64)), false);
    let status = 0;
    auth.requireTerminalAuth({ headers: {} } as any, { status: (s: number) => { status = s; return { json() {} }; } } as any, () => assert.fail('must not pass'));
    assert.equal(status, 503);
  }
  const hash = crypto.createHash('sha256').update('test-only-strong-passphrase' + 'custom-salt').digest('hex');
  assert.equal(createTerminalAuth({ TERMINAL_MASTER_HASH: hash, TERMINAL_SALT: 'custom-salt' }).configured, true);
});
