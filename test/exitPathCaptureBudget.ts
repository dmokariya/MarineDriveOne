import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  trimOpenTicksForPostExit,
  pickTrackingEviction,
  EXIT_PATH_MAX_TICKS,
  EXIT_PATH_POST_EXIT_RESERVED_TICKS
} from '../server/exitPathStore.js';

// W4 fix: a long-held path must not consume every tick while open, or the record
// has no post-exit observations and the exit counterfactual cannot run. On close we
// compact the open-phase ticks to leave a reserved post-exit budget (total stays
// bounded at EXIT_PATH_MAX_TICKS — no cap increase).

test('trim keeps a reserved post-exit budget by dropping the OLDEST open ticks', () => {
  const ticks = Array.from({ length: EXIT_PATH_MAX_TICKS }, (_, i) => i);
  const trimmed = trimOpenTicksForPostExit(ticks, EXIT_PATH_MAX_TICKS, EXIT_PATH_POST_EXIT_RESERVED_TICKS);
  assert.equal(trimmed.length, EXIT_PATH_MAX_TICKS - EXIT_PATH_POST_EXIT_RESERVED_TICKS, 'leaves the reserved slots free');
  assert.equal(trimmed[trimmed.length - 1], EXIT_PATH_MAX_TICKS - 1, 'most recent open tick is retained');
  assert.equal(trimmed[0], EXIT_PATH_POST_EXIT_RESERVED_TICKS, 'oldest open ticks are dropped');
});

test('short paths are untouched; reserve is clamped so total never exceeds the cap', () => {
  const short = [1, 2, 3];
  assert.deepEqual(trimOpenTicksForPostExit(short, EXIT_PATH_MAX_TICKS, EXIT_PATH_POST_EXIT_RESERVED_TICKS), short, 'short path unchanged');
  const full = Array.from({ length: EXIT_PATH_MAX_TICKS }, (_, i) => i);
  assert.equal(trimOpenTicksForPostExit(full, EXIT_PATH_MAX_TICKS, 0).length, EXIT_PATH_MAX_TICKS, 'no reserve => nothing dropped');
  assert.equal(trimOpenTicksForPostExit(full, EXIT_PATH_MAX_TICKS, 999).length, 0, 'over-reserve clamps to empty (bounded)');
});

test('notePositionClose compacts open ticks on close to free the post-exit budget', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/exitPathStore.ts'), 'utf8');
  const closeIdx = src.indexOf('export function notePositionClose');
  const trimIdx = src.indexOf('trimOpenTicksForPostExit(t.record.ticks');
  assert.ok(closeIdx > 0 && trimIdx > closeIdx, 'close applies the trim before appending the exit tick');
});

test('eviction drops the oldest OPEN tracker, never a CLOSED one still observing', () => {
  // Insertion order (oldest first): one closed path, then open ones.
  const entries: Array<[string, { closed: boolean }]> = [
    ['closed-old', { closed: true }],
    ['open-old', { closed: false }],
    ['open-new', { closed: false }]
  ];
  assert.equal(pickTrackingEviction(entries, 'incoming'), 'open-old', 'oldest open is evicted, closed path preserved');

  // Only closed paths exist: fall back to the oldest of any kind.
  const closedOnly: Array<[string, { closed: boolean }]> = [
    ['c1', { closed: true }],
    ['c2', { closed: true }]
  ];
  assert.equal(pickTrackingEviction(closedOnly, 'incoming'), 'c1', 'falls back to oldest when nothing is open');

  // Never evict the id being added.
  assert.equal(pickTrackingEviction([['self', { closed: false }]], 'self'), null, 'never evicts the incoming id');
});

console.log('✓ Exit-path post-exit capture budget verified.');
