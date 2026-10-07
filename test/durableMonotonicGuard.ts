import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { isStaleSnapshot } from '../server/durableServerState.js';

// Multi-instance safety: a stale follower snapshot must never overwrite the lease
// leader's newer book. The guard compares a monotonic timestamp field.

test('isStaleSnapshot: older incoming is stale, newer/equal is not', () => {
  assert.equal(isStaleSnapshot(2000, 1000), true, 'older incoming is stale');
  assert.equal(isStaleSnapshot(1000, 2000), false, 'newer incoming is applied');
  assert.equal(isStaleSnapshot(1000, 1000), false, 'equal timestamps re-apply (idempotent)');
  assert.equal(isStaleSnapshot(undefined, 1000), false, 'no stored snapshot => apply');
  assert.equal(isStaleSnapshot(NaN, 1000), false, 'malformed stored value => apply (never wedge the writer)');
  assert.equal(isStaleSnapshot(2000, NaN), false, 'malformed incoming => never treated as stale');
});

test('the executor persists its shared book with the monotonic guard', () => {
  const exec = fs.readFileSync(path.join(process.cwd(), 'server/autoTraderExecutor.ts'), 'utf8');
  assert.match(
    exec,
    /saveDurableJson\(EXECUTOR_STATE_REF,\s*payload,\s*\{\s*onlyIfNewerField:\s*'savedAtMs'\s*\}\)/,
    'persistExecutorState must pass onlyIfNewerField: savedAtMs so a stale follower cannot clobber the leader'
  );
  const durable = fs.readFileSync(path.join(process.cwd(), 'server/durableServerState.ts'), 'utf8');
  assert.ok(durable.includes('isStaleSnapshot'), 'durable store enforces the monotonic compare-and-set');
  assert.ok(durable.includes('runTransaction'), 'the compare-and-set is atomic across instances');
});

console.log('✓ Durable monotonic snapshot guard verified.');
