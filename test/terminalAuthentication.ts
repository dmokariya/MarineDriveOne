import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import express from 'express';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTerminalAuth } from '../server/terminalAuth.js';
import { createRequireVerifiedUser } from '../server/verifiedIdentity.js';
import { registerRiskRoutes } from '../server/routes/riskRoutes.js';
import { getRiskState } from '../server/riskStore.js';

// Ensure test environment skips operator auth
process.env.NODE_ENV = 'test';
process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'test@marinedrive.io';
const TEST_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-auth-default-'));
process.env.MARINEDRIVE_DATA_DIR = TEST_DATA_DIR;
after(() => {
  try { rmSync(TEST_DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
});

// GG-029: Google is the ONLY terminal identity. The Google verifier is stubbed
// (no network); production verifies with Google's tokeninfo endpoint.
const OPERATOR = 'ops@marinedrive.trade';
function stubVerify(idToken: unknown) {
  if (idToken === 'GOOD-GOOGLE-TOKEN') return Promise.resolve({ ok: true as const, email: OPERATOR });
  if (idToken === 'FOREIGN-GOOGLE-TOKEN') return Promise.resolve({ ok: true as const, email: 'stranger@example.com' });
  return Promise.resolve({ ok: false as const, error: 'Google rejected the ID token' });
}

async function startApp(auth: ReturnType<typeof createTerminalAuth>) {
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  registerRiskRoutes(app, auth.requireTerminalAuth);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  return { server, url };
}

const post = (url: string, route: string, body: any, headers: Record<string, string> = {}) =>
  fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('google-only login mints a terminal session; fabricated credentials stay rejected', async () => {
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = OPERATOR;
  const auth = createTerminalAuth({ TERMINAL_PASSWORD: 'test-only-strong-passphrase' }, { verifyIdToken: stubVerify as any });
  const { server, url } = await startApp(auth);
  try {
    assert.equal((await fetch(url + '/api/server/risk-state')).status, 200);
    const before = getRiskState();
    for (const route of ['/api/server/kill-switch', '/api/server/risk-state', '/api/zerodha/record-trade-result']) {
      for (const headers of [{}, { Authorization: 'Bearer ' + 'x'.repeat(80) }, { 'x-terminal-token': '1234567890123.zz' }]) {
        const response = await post(url, route, { active: true, apiKey: 'fakekey', accessToken: 'fake-token-long-enough', pnlUSD: -50 }, headers);
        assert.equal(response.status, 401, route);
      }
    }
    assert.deepEqual(getRiskState(), before, 'unauthorized writes have no side effects');
    // Password login is gone: the legacy route must not exist.
    assert.equal((await post(url, '/api/auth/verify', { password: 'test-only-strong-passphrase' })).status, 404);
    // Google exchange: missing token, forged token, non-allowlisted operator rejected.
    assert.equal((await post(url, '/api/auth/google', {})).status, 400);
    assert.equal((await post(url, '/api/auth/google', { idToken: 'FORGED' })).status, 401);
    assert.equal((await post(url, '/api/auth/google', { idToken: 'FOREIGN-GOOGLE-TOKEN' })).status, 403);
    const login = await (await post(url, '/api/auth/google', { idToken: 'GOOD-GOOGLE-TOKEN' })).json() as any;
    assert.equal(await auth.validateToken(login.token), true);
    assert.equal(login.email, OPERATOR);
    assert.equal(await auth.validateToken(login.token + '.extra'), false);
    assert.equal(await auth.validateToken(login.token, login.expiresAt), false);
    assert.equal((await post(url, '/api/server/kill-switch', { active: true }, { Authorization: 'Bearer ' + login.token })).status, 200);
    assert.equal(getRiskState().isServerKillSwitchActive, true);
    assert.equal((await post(url, '/api/server/kill-switch', { active: false }, { 'x-terminal-token': login.token })).status, 200);
    assert.equal((await post(url, '/api/server/risk-state', { token: login.token, accountEquity: 123456 })).status, 200);
    assert.equal('token' in getRiskState(), false);
    assert.equal((await post(url, '/api/server/risk-state', { token: login.token, accountEquity: -1 })).status, 400);
    assert.equal((await post(url, '/api/zerodha/record-trade-result', { token: login.token, pnlUSD: -20 })).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});

test('hash-only configuration mints a session for an allowlisted Google identity', async () => {
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = OPERATOR;
  const password = 'test-only-hash-password';
  const hash = crypto.createHash('sha256').update(password + 'test-salt').digest('hex');
  const auth = createTerminalAuth({ TERMINAL_MASTER_HASH: hash, TERMINAL_SALT: 'test-salt' }, { verifyIdToken: stubVerify as any });
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'GOOD-GOOGLE-TOKEN' })
    });
    assert.equal(response.status, 200);
    assert.equal(await auth.validateToken((await response.json() as any).token), true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('no default password exists: unconfigured server fails closed', async () => {
  const auth = createTerminalAuth({});
  assert.equal(auth.configured, false);
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    // The formerly built-in password must not authenticate anything now.
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'GOOD-GOOGLE-TOKEN' })
    });
    assert.equal(response.status, 503);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('empty operator allowlist denies even a valid Google identity', async () => {
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = '';
  const auth = createTerminalAuth({ TERMINAL_PASSWORD: 'test-only-strong-passphrase' }, { verifyIdToken: stubVerify as any });
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'GOOD-GOOGLE-TOKEN' })
    });
    assert.equal(response.status, 403);
  } finally {
    process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'test@marinedrive.io';
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('placeholder and malformed configuration never authorize operations', async () => {
  for (const env of [{ TERMINAL_PASSWORD: '' }, { TERMINAL_MASTER_HASH: 'bad' },
    { TERMINAL_PASSWORD: 'ChangeMeToStrongMasterSecret123!' }, { TERMINAL_PASSWORD: 'Goldengate@Quant2026!' }]) {
    const auth = createTerminalAuth(env);
    assert.equal(auth.configured, false);
    assert.equal(await auth.validateToken('1234567890123.' + 'a'.repeat(64)), false);
    let status = 0;
    await auth.requireTerminalAuth({ headers: {} } as any, { status: (s: number) => { status = s; return { json() {} }; } } as any, () => assert.fail('must not pass'));
    assert.equal(status, 503);
  }
  const hash = crypto.createHash('sha256').update('test-only-strong-passphrase' + 'custom-salt').digest('hex');
  assert.equal(createTerminalAuth({ TERMINAL_MASTER_HASH: hash, TERMINAL_SALT: 'custom-salt' }).configured, true);
});

test('GGMD-02: logout-all revokes previously minted sessions', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'md-auth-revoke-'));
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = OPERATOR;
  const auth = createTerminalAuth(
    { TERMINAL_PASSWORD: 'test-only-strong-passphrase', MARINEDRIVE_DATA_DIR: dir },
    { verifyIdToken: stubVerify as any }
  );
  assert.equal(auth.configured, true);

  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    const login = await (await fetch(`${url}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: 'GOOD-GOOGLE-TOKEN' })
    })).json() as any;
    assert.equal(await auth.validateToken(login.token), true, 'session valid before revocation');

    const result = await auth.logoutAll(OPERATOR);
    assert.equal(result.ok, true);
    assert.equal(result.persisted, true, 'revocation state persisted');
    assert.equal(await auth.validateToken(login.token), false, 'session invalid after logout-all');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'test@marinedrive.io';
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

test('owner-bound sessions isolate operators and reject inherited/stale tokens', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'md-auth-owners-'));
  const A = 'alpha@marinedrive.trade';
  const B = 'beta@marinedrive.trade';
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = `${A},${B}`;
  const ownerVerify = async (idToken: unknown) => {
    if (idToken === 'A-GOOGLE-TOKEN') return { ok: true as const, email: A };
    if (idToken === 'B-GOOGLE-TOKEN') return { ok: true as const, email: B };
    return { ok: false as const, error: 'Google rejected the ID token' };
  };
  const auth = createTerminalAuth(
    { TERMINAL_PASSWORD: 'test-only-strong-passphrase', MARINEDRIVE_DATA_DIR: dir },
    { verifyIdToken: ownerVerify as any }
  );
  const app = express();
  app.use(express.json());
  auth.registerRoutes(app);
  app.get('/api/private-proof', createRequireVerifiedUser({
    verify: ownerVerify as any,
    validateTerminalSession: (token, ownerEmail) => auth.validateToken(token, Date.now(), ownerEmail)
  }), (_req, res) => { res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    const loginA = await (await post(url, '/api/auth/google', { idToken: 'A-GOOGLE-TOKEN' })).json() as any;
    const loginB = await (await post(url, '/api/auth/google', { idToken: 'B-GOOGLE-TOKEN' })).json() as any;
    const privateCall = (terminalToken: string, googleToken: string) =>
      fetch(`${url}/api/private-proof`, { headers: { Authorization: `Bearer ${terminalToken}`, 'x-google-id-token': googleToken } });

    assert.equal((await privateCall(loginA.token, 'A-GOOGLE-TOKEN')).status, 200);
    assert.equal((await privateCall(loginB.token, 'B-GOOGLE-TOKEN')).status, 200);
    assert.equal((await privateCall(loginA.token, 'B-GOOGLE-TOKEN')).status, 401, 'B cannot inherit A terminal session');
    assert.equal((await privateCall(loginB.token, 'A-GOOGLE-TOKEN')).status, 401, 'A cannot use B terminal session');
    assert.equal((await privateCall(loginA.token, '')).status, 401, 'missing Google identity fails closed');
    assert.equal(await auth.validateToken('1234567890123.' + 'a'.repeat(64), Date.now(), A), false, 'legacy token format is rejected');
    assert.equal(await auth.validateToken(loginA.token, Date.now(), B), false, 'owner mismatch is rejected');

    const revokedB = await post(url, '/api/auth/logout-all', {}, { Authorization: `Bearer ${loginB.token}`, 'x-google-id-token': 'B-GOOGLE-TOKEN' });
    assert.equal(revokedB.status, 200);
    const forgedLogout = await post(url, '/api/auth/logout-all', {}, { Authorization: `Bearer ${loginA.token}`, 'x-google-id-token': 'B-GOOGLE-TOKEN' });
    assert.equal(forgedLogout.status, 403, 'B cannot revoke A session with an A token');

    assert.equal(await auth.validateToken(loginB.token), false, 'B session revoked');
    assert.equal(await auth.validateToken(loginA.token), true, 'A session survives B logout');
    assert.equal((await privateCall(loginA.token, 'A-GOOGLE-TOKEN')).status, 200);
    assert.equal((await privateCall(loginB.token, 'B-GOOGLE-TOKEN')).status, 401, 'revoked terminal token rejected by private API');

    const reloginB = await (await post(url, '/api/auth/google', { idToken: 'B-GOOGLE-TOKEN' })).json() as any;
    assert.equal(await auth.validateToken(reloginB.token), true, 'B can sign in again after logout');
    assert.equal(await auth.validateToken(loginA.token), true, 'A remains independent after B re-login');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'test@marinedrive.io';
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

test('client sign-out is owner-scoped and cannot skip Firebase cleanup', () => {
  const session = readFileSync('src/utils/authSession.ts', 'utf8');
  const button = readFileSync('src/components/GoogleAuthButton.tsx', 'utf8');
  const lock = readFileSync('src/components/TerminalSecurityLock.tsx', 'utf8');

  assert.match(session, /TERMINAL_AUTH_OWNER_KEY = 'marinedrive_terminal_auth_owner'/);
  assert.match(session, /TERMINAL_AUTH_LOGOUT_MARKER_KEY = 'marinedrive_auth_logout_marker'/);
  assert.match(session, /export function getTerminalAuthOwner\(\)/);
  assert.match(session, /setTerminalAuthToken\(token: string, expiresAt: number, ownerEmail: string\)/);
  assert.doesNotMatch(session, /Migrate to canonical key/, 'legacy tokens are not silently promoted');
  assert.match(session, /if \(!owner\) \{\s*clearTerminalAuthStorage\(\);\s*return false;/, 'a session with no owner is rejected');
  assert.match(session, /normalizeOwnerEmail\(currentUser.email\) !== owner/, 'a different Google owner is rejected');
  assert.match(session, /addEventListener\('storage'/, 'other tabs observe the logout marker');
  assert.match(session, /return revoked;/, 'server revocation result is returned, not hidden');
  assert.match(lock, /setTerminalAuthToken\(data\.token, data\.expiresAt, fbUser\.email/, 'lock screen records the owner');
  assert.match(lock, /setTerminalAuthToken\(data\.token, data\.expiresAt, user\.email/, 'manual sign-in records the owner');
  assert.match(button, /setTerminalAuthToken\(data\.token, data\.expiresAt, signedInUser\.email/, 'button records the owner');
  assert.match(button, /revoked = await signOutTerminal\(\);/, 'terminal revocation is always attempted');
  assert.match(button, /await signOutFirebaseUser\(\)/, 'Firebase sign-out is always attempted');
  assert.match(button, /Server session revocation could not be confirmed/, 'unconfirmed revocation is reported honestly');
});
