// Phase 2: durable entry-intent identity. Proves one intent maps to one open
// position, that a closed position frees the key for legitimate re-entry, and
// that the ledger is bounded and prunes stale/crashed entries.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildEntryIntentKey,
  hasActiveEntryIntent,
  recordEntryIntent,
  pruneEntryIntents,
  MAX_ENTRY_INTENTS,
  ENTRY_INTENT_GRACE_MS,
  type EntryIntentMap
} from '../src/utils/entryIntentLedger.js';

test('intent key is stable and normalized', () => {
  const k1 = buildEntryIntentKey({ mode: 'SHADOW', symbol: 'aapl', direction: 'buy', strategyVersion: 'orb_breakout_v1', sessionDateET: '2026-09-21' });
  const k2 = buildEntryIntentKey({ mode: 'SHADOW', symbol: ' AAPL ', direction: 'BUY', strategyVersion: 'ORB_BREAKOUT_V1', sessionDateET: '2026-09-21' });
  assert.equal(k1, k2);
});

test('an intent is active only while its position is open', () => {
  const key = buildEntryIntentKey({ mode: 'SHADOW', symbol: 'AAPL', direction: 'BUY', strategyVersion: 'V1', sessionDateET: '2026-09-21' });
  const map = recordEntryIntent({}, key, 'POS_SHD_1', 1000);
  assert.equal(hasActiveEntryIntent(map, key, new Set(['POS_SHD_1'])), true, 'open position => active');
  assert.equal(hasActiveEntryIntent(map, key, new Set(['POS_SHD_2'])), false, 'closed/other position => not active');
});

test('closed position frees the key for legitimate later re-entry', () => {
  const key = buildEntryIntentKey({ mode: 'SHADOW', symbol: 'AAPL', direction: 'BUY', strategyVersion: 'V1', sessionDateET: '2026-09-21' });
  const map = recordEntryIntent({}, key, 'POS_SHD_1', 1000);
  const pruned = pruneEntryIntents(map, new Set(), 1000 + ENTRY_INTENT_GRACE_MS + 1);
  assert.equal(Object.keys(pruned).length, 0, 'stale entry pruned');
  assert.equal(hasActiveEntryIntent(pruned, key, new Set()), false);
});

test('ledger is bounded', () => {
  let map: EntryIntentMap = {};
  for (let i = 0; i < MAX_ENTRY_INTENTS + 25; i++) {
    map = recordEntryIntent(map, `SHADOW|SYM${i}|BUY|V1|2026-09-21`, `P${i}`, i);
  }
  assert.ok(Object.keys(map).length <= MAX_ENTRY_INTENTS, 'bounded to MAX_ENTRY_INTENTS');
});
