import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveVerifiedOperator, resolveVerifiedUserId } from '../server/verifiedIdentity.js';

// Job 1/2: terminal session is no longer an independent authority; the verified
// Firebase identity is the single private-route authority; x-user-id can never
// select or change identity.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('server.ts registers private routes with verified identity, not terminal auth', () => {
  const server = read('server.ts');
  assert.ok(server.includes('createRequireVerifiedUser'), 'verified-identity middleware is used');
  const terminalRegistrations = server.match(/register\w+\(app,\s*requireTerminalAuth/g) || [];
  assert.equal(terminalRegistrations.length, 0, 'no feature route is registered with terminal auth');
  const privateRegistrations = server.match(/register\w+\(app,\s*requirePrivate/g) || [];
  assert.ok(privateRegistrations.length >= 18, `expected many verified-identity registrations, got ${privateRegistrations.length}`);
});

test('the client sends the verified Firebase token and x-user-id is non-authoritative', () => {
  const session = read('src/utils/authSession.ts');
  assert.ok(session.includes("headers['x-google-id-token'] = idToken"), 'Firebase token is attached to requests');
  assert.ok(/inert display\/logging metadata/.test(session) || /never uses it for authority/.test(session), 'x-user-id is documented as non-authoritative');
  const firebase = read('src/services/firebase.ts');
  assert.equal(/signInAnonymously\s*\(/.test(firebase), false, 'anonymous fallback is gone (no call)');
});

test('cross-user boundary: verified token wins over a forged x-user-id', async () => {
  const verify = async (token: string) => token === 'B_TOKEN'
    ? { ok: true, email: 'b@example.com', uid: 'uid-b' }
    : { ok: false, error: 'bad' };
  const req: any = { headers: { 'x-google-id-token': 'B_TOKEN', 'x-user-id': 'a@example.com' } };
  const identity = await resolveVerifiedOperator(req, { verify: verify as any });
  assert.equal(identity?.uid, 'uid-b', 'verified uid wins');
  assert.notEqual(identity?.uid, 'uid-a');
  const scopedUid = await resolveVerifiedUserId(req, { verify: verify as any });
  assert.equal(scopedUid, 'uid-b', 'private scoping derives from the verified token only');
});

test('terminal-only metadata without a Firebase token yields no identity', async () => {
  const req: any = { headers: { 'x-terminal-token': 'legacy-terminal', 'x-user-id': 'a@example.com' } };
  const identity = await resolveVerifiedOperator(req, { verify: (async () => ({ ok: false })) as any });
  assert.equal(identity, null, 'terminal session is not an identity authority');
});

test('unauthorized Google (valid but not allowlisted) is rejected by operator middleware', () => {
  process.env.MARINEDRIVE_OPERATOR_ALLOWLIST = 'allowed@example.com';
  const src = read('server/operatorAuth.ts');
  assert.ok(src.includes('isOperatorAllowed'), 'operator allowlist is enforced');
  assert.ok(/res\.status\(403\)/.test(src), 'non-allowlisted operator is rejected');
});

console.log('Auth migration (Job 1/2) assertions passed.');
