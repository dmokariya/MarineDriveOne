import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acquireAutoTraderOwnership, serverExecutorOwnsShadowDispatch } from '../src/utils/autoTraderOwnership.js';

test('only one tab owns dispatch and closing its owner allows takeover', async () => {
  let held = false;
  const locks = { request: async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => {
    if (held) return callback(null);
    held = true;
    try { await callback({}); } finally { held = false; }
  }} as unknown as Pick<LockManager, 'request'>;
  let a = false, b = false;
  const stopA = acquireAutoTraderOwnership(locks, value => { a = value; });
  const stopB = acquireAutoTraderOwnership(locks, value => { b = value; });
  assert.equal(a, true);
  assert.equal(b, false);
  stopB();
  stopA();
  await new Promise(resolve => setImmediate(resolve));
  const stopNext = acquireAutoTraderOwnership(locks, value => { b = value; });
  assert.equal(a, false);
  assert.equal(b, true);
  stopNext();
  assert.equal(b, false);
});

test('server owns SHADOW dispatch only while it is leader (follower/unavailable => browser fallback)', () => {
  const base = { active: true, effectiveMode: 'SHADOW' };
  assert.equal(serverExecutorOwnsShadowDispatch({ ...base, ownership: { role: 'LEADER' } }), true, 'leader owns dispatch');
  assert.equal(serverExecutorOwnsShadowDispatch({ ...base, ownership: { role: 'FOLLOWER' } }), false, 'follower must NOT suppress the browser');
  assert.equal(serverExecutorOwnsShadowDispatch({ ...base, ownership: { role: 'UNAVAILABLE' } }), false, 'unavailable lease must NOT suppress the browser (fail open to browser)');
  assert.equal(serverExecutorOwnsShadowDispatch({ ...base }), true, 'absent ownership is treated as leader (older payload)');
  assert.equal(serverExecutorOwnsShadowDispatch({ active: false, effectiveMode: 'SHADOW', ownership: { role: 'LEADER' } }), false, 'inactive server never owns dispatch');
  assert.equal(serverExecutorOwnsShadowDispatch({ active: true, effectiveMode: 'LIVE', ownership: { role: 'LEADER' } }), false, 'LIVE is not browser SHADOW fallback territory');
  assert.equal(serverExecutorOwnsShadowDispatch(null), false);
});
