import assert from 'node:assert/strict';
import { buildEvidenceSummary } from '../src/utils/evidenceSummary';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch';
import { buildExitLearningResearch } from '../src/utils/exitLearningResearch';
import { buildShadowExplorationBuckets } from '../src/utils/shadowExplorationBuckets';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

// Deterministic fresh-quote timestamp so the canonical evidence gate passes.
const BASE_MS = Date.now() - 60_000;
const DAY_MS = 86_400_000;

// Mirrors GG-005 helpers so outcomes are genuinely broker-quote-verified.
function makeOutcome(overrides: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  const merged: EmpiricalTradeOutcome = {
    id: 'o-' + Math.floor(Math.random() * 1_000_000_000),
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 75,
    grossPnlINR: 75,
    netPnlINR: 75,
    rMultiple: 1,
    costsINR: 0,
    result: 'WIN',
    timestampMs: BASE_MS,
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: BASE_MS,
      instrumentToken: 'TOKEN',
      exitInstrumentToken: 'TOKEN',
      lotSizeAtEntry: 75,
      bidPriceAtEntry: 99.9,
      askPriceAtEntry: 100,
      executableDepthAtEntry: 75,
      bidPriceAtExit: 101,
      askPriceAtExit: 101.1,
      executableDepthAtExit: 75,
      entryQuoteTimestampMs: BASE_MS,
      exitQuoteTimestampMs: BASE_MS
    },
    ...overrides
  };
  const suppliedProof = (overrides.evidenceProof || {}) as NonNullable<EmpiricalTradeOutcome['evidenceProof']>;
  const ts = merged.timestampMs;
  merged.evidenceProof = {
    ...merged.evidenceProof!,
    ...suppliedProof,
    openedAtMs: suppliedProof.openedAtMs ?? ts,
    entryQuoteTimestampMs: suppliedProof.entryQuoteTimestampMs ?? ts,
    exitQuoteTimestampMs: suppliedProof.exitQuoteTimestampMs ?? ts
  };
  return merged;
}

// 100 trusted AUTO outcomes across 5 days and 3 regimes so the fingerprint is
// meaningful and every report reconciles to the SAME canonical summary.
const vol = (o: EmpiricalTradeOutcome, pct: number): EmpiricalTradeOutcome => {
  (o as any).volatilityPct = pct;
  return o;
};
const outcomes: EmpiricalTradeOutcome[] = [
  ...Array.from({ length: 40 }, (_, i) => vol(makeOutcome({
    timestampMs: BASE_MS + (i % 5) * DAY_MS,
    marketRegime: 'BULLISH_TREND'
  }), 2.0)),
  ...Array.from({ length: 35 }, (_, i) => vol(makeOutcome({
    symbol: 'BANKNIFTY',
    entryPrice: 200.1,
    exitPrice: 199.1,
    marketRegime: 'BEARISH_TREND',
    timestampMs: BASE_MS + (i % 5) * DAY_MS,
    evidenceProof: { direction: 'SELL', instrumentToken: 'TOKEN', exitInstrumentToken: 'TOKEN',
      lotSizeAtEntry: 75, bidPriceAtEntry: 200.1, askPriceAtEntry: 200, executableDepthAtEntry: 75,
      bidPriceAtExit: 199, askPriceAtExit: 199.1, executableDepthAtExit: 75 } as any
  }), 1.2)),
  ...Array.from({ length: 25 }, (_, i) => vol(makeOutcome({
    strategyVersion: 'VWAP_PULLBACK_V1',
    marketRegime: 'CHOPPY_SIDEWAYS',
    timestampMs: BASE_MS + (i % 5) * DAY_MS
  }), 0.5))
];

const canonical = buildEvidenceSummary(outcomes);
assert.equal(canonical.totalTrustedCount, 100);
assert.equal(canonical.uniqueTradingDays, 5);
assert.equal(canonical.calendarSpanDays, 5);
assert.equal(canonical.maxSingleDayContributionPct, 20);
assert.equal(canonical.researchOnly, true);
assert.equal(canonical.mayAlterTrading, false);
assert.equal(canonical.version.length > 0, true);
assert.deepEqual(canonical.regimeDistribution, {
  BULLISH_TREND: 40,
  BEARISH_TREND: 35,
  CHOPPY_SIDEWAYS: 25
});
assert.deepEqual(canonical.volatilityDistribution, {
  HIGH_VOLATILITY: 40,
  MEDIUM_VOLATILITY: 35,
  LOW_VOLATILITY: 25
});

// GG-FB-01: every consumer reports the SAME unified summary (full reconcile).
const capitalReport = buildCapitalAllocationResearchReport(outcomes);
const exitReport = buildExitLearningResearch({ counterfactualExits: [], trustedOutcomes: outcomes });
const bucketsReport = buildShadowExplorationBuckets({ outcomes });

assert.deepEqual(capitalReport.evidenceSummary, canonical, 'capital allocation reconciles identically');
assert.deepEqual(exitReport.evidenceSummary, canonical, 'exit learning reconciles identically');
assert.deepEqual(bucketsReport.evidenceSummary, canonical, 'shadow buckets reconciles identically');

// Empty input is safe and produces a zero-shaped report.
const empty = buildEvidenceSummary([]);
assert.equal(empty.totalTrustedCount, 0);
assert.equal(empty.uniqueTradingDays, 0);
assert.equal(empty.calendarSpanDays, 0);
assert.equal(empty.maxSingleDayContributionPct, 0);
assert.deepEqual(empty.regimeDistribution, {});
assert.deepEqual(empty.volatilityDistribution, {});

// Excluded (non-verified / mixed-origin) evidence must not inflate the summary.
const withJunk = buildEvidenceSummary([
  ...outcomes,
  makeOutcome({ origin: 'MANUAL', tradingMode: 'LIVE' }),
  makeOutcome({ isExecutionVerified: false }),
  makeOutcome({ executionQuality: 'VERIFIED_SHADOW_OFF_HOURS' })
]);
assert.equal(withJunk.totalTrustedCount, 100, 'non-verified evidence is excluded');

console.log('Evidence summary (GG-FB-01) canonical reporting fingerprint: 15 assertions passed.');
