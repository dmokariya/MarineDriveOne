// B3-1: durable LIVE entry attempt identity. Proves a retry reuses the same
// attempt key (so the same broker client_order_id is derived and a duplicate is
// rejected), that a terminal clear allows a fresh later attempt, and that stale
// attempts do not pin a key forever.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getOrCreateEntryAttempt,
  clearEntryAttempt,
  boundEntryAttempts,
  MAX_ENTRY_ATTEMPTS,
  ENTRY_ATTEMPT_MAX_AGE_MS,
  type EntryAttemptMap
} from '../src/utils/entryAttemptStore.js';

test('a retry reuses the same attempt key; a cleared attempt starts fresh', () => {
  let n = 0;
  const create = () => `key-${++n}`;
  const first = getOrCreateEntryAttempt({}, 'LIVE|AAPL|BUY|V1|2026-09-21', create, 1000);
  assert.equal(first.reused, false);
  assert.equal(first.attemptKey, 'key-1');

  const retry = getOrCreateEntryAttempt(first.map, 'LIVE|AAPL|BUY|V1|2026-09-21', create, 1500);
  assert.equal(retry.reused, true, 'retry reuses the key');
  assert.equal(retry.attemptKey, 'key-1', 'same client_order_id identity');

  const cleared = clearEntryAttempt(retry.map, 'LIVE|AAPL|BUY|V1|2026-09-21');
  const after = getOrCreateEntryAttempt(cleared, 'LIVE|AAPL|BUY|V1|2026-09-21', create, 2000);
  assert.equal(after.reused, false, 'terminal clear allows a new attempt');
  assert.equal(after.attemptKey, 'key-2');
});

test('a stale unresolved attempt does not pin the key forever', () => {
  let n = 0;
  const create = () => `key-${++n}`;
  const first = getOrCreateEntryAttempt({}, 'K', create, 1000);
  const stale = getOrCreateEntryAttempt(first.map, 'K', create, 1000 + ENTRY_ATTEMPT_MAX_AGE_MS + 1);
  assert.equal(stale.reused, false);
  assert.notEqual(stale.attemptKey, first.attemptKey);
});

test('attempt ledger is bounded', () => {
  let map: EntryAttemptMap = {};
  for (let i = 0; i < MAX_ENTRY_ATTEMPTS + 20; i++) {
    map = getOrCreateEntryAttempt(map, `K${i}`, () => `key-${i}`, i).map;
  }
  assert.ok(Object.keys(boundEntryAttempts(map)).length <= MAX_ENTRY_ATTEMPTS);
});
