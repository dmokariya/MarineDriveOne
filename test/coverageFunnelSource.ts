// test/coverageFunnelSource.ts
// GGMD-030: verified-only funnel built from real recorded outcomes, with
// per-candidate exclusion reasons that reconcile with the canonical gate.
import assert from 'node:assert/strict';
import { buildCoverageFunnelFromOutcomes } from '../src/utils/coverageFunnelSource.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

const BASE_MS = Date.now() - 60_000;

function makeOutcome(overrides: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  const merged: EmpiricalTradeOutcome = {
    id: 'o-' + Math.floor(Math.random() * 1_000_000_000),
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'SPY',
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
    quoteSource: 'ALPACA_LIVE',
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

// A single trusted AUTO outcome is observed/verified/learning-eligible (it is
// not in the "executed-but-unverified" or "rejected" buckets).
const one = buildCoverageFunnelFromOutcomes([makeOutcome()]);
assert.equal(one.report.stages.observed, 1);
assert.equal(one.report.stages.executed, 0);
assert.equal(one.report.stages.verified, 1);
assert.equal(one.report.stages.learningEligible, 1);
assert.equal(one.report.stages.rejected, 0);
assert.deepEqual(one.report.exclusionReasonCounts, {});

// Excluded outcomes carry exactly one reason each, and totals reconcile. A
// verified MANUAL Shadow trade is trusted (verified) but not learning-eligible.
const mixed = [
  makeOutcome(),                                              // trusted AUTO: verified + learning-eligible
  makeOutcome({ origin: 'MANUAL' }),                          // trusted MANUAL: verified, NOT learning-eligible
  makeOutcome({ isExecutionVerified: false }),                // UNVERIFIED_EXECUTION_QUALITY
  makeOutcome({ quoteSource: 'DEMO' }),                       // UNVERIFIED_QUOTE_SOURCE
  makeOutcome({ marketRegime: 'UNKNOWN' }),                   // UNKNOWN_REGIME
  makeOutcome({ executionQuality: 'VERIFIED_SHADOW_OFF_HOURS' }) // OFF_HOURS
];
const report = buildCoverageFunnelFromOutcomes(mixed).report;
assert.equal(report.stages.observed, 6);
assert.equal(report.stages.verified, 2, 'AUTO + verified MANUAL Shadow are both trusted');
assert.equal(report.stages.learningEligible, 1, 'only trusted AUTO is learning-eligible');
assert.equal(report.stages.executed, 4, 'excluded-but-closed outcomes land in executed-but-unverified');
// Reason counts must add up to the excluded total (no double counting).
const reasonSum = Object.values(report.exclusionReasonCounts).reduce((a, b) => a + b, 0);
assert.equal(reasonSum, 4, 'reasons sum exactly to excluded count');
assert.equal(report.exclusionReasonCounts['MANUAL_ORIGIN'], undefined, 'verified MANUAL is trusted, not excluded');
assert.equal(report.exclusionReasonCounts['UNVERIFIED_EXECUTION_QUALITY'], 1);
assert.equal(report.exclusionReasonCounts['UNVERIFIED_QUOTE_SOURCE'], 1);
assert.equal(report.exclusionReasonCounts['UNKNOWN_REGIME'], 1);
assert.equal(report.exclusionReasonCounts['OFF_HOURS'], 1);

// Adding a reason then removing it must not double count.
const twoDemo = buildCoverageFunnelFromOutcomes([
  makeOutcome({ quoteSource: 'DEMO' }),
  makeOutcome({ quoteSource: 'DEMO' })
]).report;
assert.equal(twoDemo.exclusionReasonCounts['UNVERIFIED_QUOTE_SOURCE'], 2);

// Zero outcomes returns an explicit empty funnel.
const empty = buildCoverageFunnelFromOutcomes([]);
assert.equal(empty.report.totalObserved, 0);
assert.equal(empty.report.monotonic, true);
assert.equal(empty.report.mayAlterTrading, false);
assert.equal(empty.candidates.length, 0);

console.log('coverage funnel source (GGMD-030) tests passed');
