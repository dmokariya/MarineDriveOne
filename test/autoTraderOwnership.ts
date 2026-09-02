import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acquireAutoTraderOwnership } from '../src/utils/autoTraderOwnership.js';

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
