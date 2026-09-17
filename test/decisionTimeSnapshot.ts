// test/decisionTimeSnapshot.ts
// GGMD-028: the decision-time snapshot is frozen at entry and survives downstream
// processing byte-for-byte, so later market state can never rewrite entry context.
import assert from 'node:assert/strict';
import {
  buildDecisionTimeSnapshot,
  copyDecisionTimeSnapshot,
  getUsSessionBucket,
  type DecisionTimeSnapshot
} from '../src/utils/decisionTimeSnapshot.js';

const sessionCases: Array<[string, number, string]> = [
  ['pre-market', Date.UTC(2026, 8, 15, 12, 30), 'PRE_MARKET'], // 08:30 ET
  ['regular', Date.UTC(2026, 8, 15, 14, 0), 'REGULAR'], // 10:00 ET
  ['post-market', Date.UTC(2026, 8, 15, 20, 30), 'POST_MARKET'], // 16:30 ET
  ['closed', Date.UTC(2026, 8, 16, 1, 0), 'CLOSED'] // 21:00 ET
];
for (const [label, ms, expected] of sessionCases) {
  assert.equal(getUsSessionBucket(ms), expected, `session bucket for ${label}`);
}

const snap = buildDecisionTimeSnapshot({
  symbol: 'SPY',
  marketRegime: 'BULLISH_TREND',
  rvol: 1.4,
  atr: 3.2,
  strategyVersion: 'ORB_BREAKOUT_V1',
  predictionVersion: 'entry-model-2026-08-31',
  quoteSource: 'ALPACA_LIVE',
  capturedAtMs: Date.UTC(2026, 8, 15, 14, 0)
});

assert.equal(snap.symbol, 'SPY');
assert.equal(snap.marketRegime, 'BULLISH_TREND');
assert.equal(snap.volatilityContext?.rvol, 1.4);
assert.equal(snap.sessionBucket, 'REGULAR');
assert.equal(snap.quoteSource, 'ALPACA_LIVE');
assert.equal(snap.capturedAtMs, Date.UTC(2026, 8, 15, 14, 0));

// The snapshot is frozen: mutation attempts throw in strict mode and never land.
assert.equal(Object.isFrozen(snap), true, 'snapshot must be frozen');
assert.equal(Object.isFrozen(snap.volatilityContext), true, 'nested context must be frozen');
assert.throws(() => {
  (snap as { symbol: string }).symbol = 'QQQ';
}, /read only|frozen|Cannot assign|not extensible/i);

// A later "market-state change" (new snapshot for the same symbol) never rewrites the original.
const later = buildDecisionTimeSnapshot({
  symbol: 'SPY',
  marketRegime: 'BEARISH_TREND',
  rvol: 2.1,
  capturedAtMs: Date.UTC(2026, 8, 15, 20, 30)
});
assert.equal(later.marketRegime, 'BEARISH_TREND');
assert.equal(snap.marketRegime, 'BULLISH_TREND', 'original snapshot unchanged after market state change');

// Serializable copy preserves values and is a distinct object.
const copy = copyDecisionTimeSnapshot(snap);
assert.deepEqual(copy, JSON.parse(JSON.stringify(snap)));
assert.notEqual(copy, snap);

// Missing context resolves to UNKNOWN / undefined, never fabricated values.
const bare = buildDecisionTimeSnapshot({ symbol: 'AAPL' });
assert.equal(bare.marketRegime, 'UNKNOWN');
assert.equal(bare.volatilityContext?.rvol, undefined);
assert.equal(bare.quoteSource, undefined);

const reused: DecisionTimeSnapshot = snap;
assert.equal(reused.sessionBucket, 'REGULAR');

console.log('decisionTimeSnapshot tests passed');
