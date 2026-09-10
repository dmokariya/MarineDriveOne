import assert from 'node:assert/strict';
import { computeDashboardData } from '../src/utils/learningDashboardComputation.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// Learning Dashboard computation (GG-FB-06 port): honest-empty, junk exclusion,
// USD fields. Read-only — no trading/learning mutation.

const base = (over: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome => ({
  id: 'o1',
  strategyVersion: 'ORB_BREAKOUT_V1',
  symbol: 'SPY',
  category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 580.05,
  exitPrice: 581.9,
  quantity: 1,
  grossPnlINR: 200,
  netPnlINR: 180,
  rMultiple: 1.8,
  costsINR: 20,
  result: 'WIN',
  timestampMs: 1750000000000,
  tradingMode: 'SHADOW',
  isExecutionVerified: 1,
  quoteSource: 'ALPACA_LIVE',
  executionQuality: 'VERIFIED_SHADOW',
  origin: 'AUTO',
  instrumentType: 'OPTION',
  expiryClass: 'WEEKLY',
  ...over
});

// A trusted outcome must satisfy isTrustedLearningOutcome: SHADOW, verified,
// VERIFIED_SHADOW, ALPACA_LIVE, and complete evidence proof.
const trusted = (over: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome => base({
  ...over,
  evidenceProof: {
    direction: 'BUY',
    openedAtMs: 1750000000000 - 60000,
    instrumentToken: 111,
    exitInstrumentToken: 111,
    lotSizeAtEntry: 1,
    bidPriceAtEntry: 580.0,
    askPriceAtEntry: 580.05,
    executableDepthAtEntry: 1,
    bidPriceAtExit: 581.9,
    askPriceAtExit: 582.0,
    executableDepthAtExit: 1,
    entryQuoteTimestampMs: 1750000000000 - 60000,
    exitQuoteTimestampMs: 1750000000000,
    entryDepth: [{ price: 580.05, quantity: 1 }],
    exitDepth: [{ price: 581.9, quantity: 1 }]
  }
});

// 1. Empty sample -> insufficient, honest zeros, no fabricated metrics.
const empty = computeDashboardData([]);
assert.equal(empty.summary.verifiedTrustedN, 0);
assert.equal(empty.summary.sampleSufficient, false);
assert.equal(empty.summary.netPnlUSD, 0);
assert.equal(empty.summary.profitFactor, null);
assert.equal(empty.summary.netExpectancyPerTrade, 0);
assert.deepEqual(empty.strategyPerformance, []);
assert.deepEqual(empty.regimePerformance, []);

// 2. Unverified/junk outcomes are excluded from trusted metrics.
const junk = base({ id: 'j1', executionQuality: 'UNVERIFIED_LTP', quoteSource: 'ESTIMATED_TICK', isExecutionVerified: 0, evidenceProof: undefined });
const withJunk = computeDashboardData([junk]);
assert.equal(withJunk.summary.verifiedTrustedN, 0, 'junk outcome must not be trusted');
assert.equal(withJunk.summary.heldOutN, 1, 'junk outcome held out');

// 3. Trusted outcomes produce USD fields and a computed summary.
const d = computeDashboardData([trusted({ id: 't1' }), trusted({ id: 't2', rMultiple: -1.0, netPnlINR: -100, grossPnlINR: -100, result: 'LOSS' })]);
assert.equal(d.summary.verifiedTrustedN, 2);
assert.equal(d.summary.heldOutN, 0);
assert.ok('netPnlUSD' in d.summary, 'USD field present');
assert.ok(!('netPnlINR' in d.summary), 'INR field renamed to USD in display');
assert.equal(d.summary.netPnlUSD, 80);
assert.equal(d.strategyPerformance.length, 1);
assert.ok(d.strategyPerformance[0].netPnlUSD !== undefined);
assert.ok('netPnlUSD' in d.strategyPerformance[0]);
// Effective sample size is clustered; 2 trades same key+window -> <= 2 clusters.
assert.ok(d.summary.effectiveN >= 1 && d.summary.effectiveN <= 2);

// 4. Honest-insufficient: below MIN_TRUSTED_FOR_METRICS (30) => sampleSufficient false.
assert.equal(d.summary.sampleSufficient, false, 'N < 30 must be insufficient');

console.log('Learning Dashboard computation tests passed.');
