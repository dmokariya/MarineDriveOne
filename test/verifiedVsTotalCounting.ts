/**
 * Item A (data-collection infra) — verified-versus-total trade counting.
 *
 * Proves the per-reason exclusion breakdown is honest and complete:
 *  1. total-recorded >= verified >= learning-eligible is monotonic.
 *  2. Every recorded outcome is partitioned into exactly one bucket (trusted or
 *     one exclusion reason), so no trade is silently dropped or double counted.
 *  3. The GG-005 sample counter (trustedAutoCount) equals the verified-eligible
 *     count reported by the exclusion breakdown.
 *  4. Each exclusion reason (OFF_HOURS, UNKNOWN_REGIME, MANUAL_ORIGIN,
 *     UNVERIFIED_QUOTE_SOURCE, INCOMPLETE_EVIDENCE_PROOF,
 *     UNVERIFIED_EXECUTION_QUALITY) is traceable and reconciles with the
 *     canonical gate `isTrustedLearningOutcome`.
 *
 * Pure / read-only: this test only classifies and counts already-recorded
 * outcomes. It never alters trading, execution, ranking, persistence, or
 * learning.
 */
import assert from 'node:assert/strict';
import {
  computeShadowSampleProgress,
  classifyOutcomeExclusionReason,
  buildExclusionBreakdown,
  type OutcomeExclusionReason
} from '../src/utils/shadowSampleProgress';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence';
import { setLearningEpochForTests, resetLearningEpochForTests } from '../src/utils/learningEpoch';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

const BASE_MS = Date.now() - 60_000;

// Builds a genuinely broker-quote-verified AUTO Shadow outcome (same helper
// semantics as the GG-005 test).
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
    grossPnlUSD: 75,
    netPnlUSD: 75,
    rMultiple: 1,
    costsUSD: 0,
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

// ---- 1. Monotonic funnel: trusted (learning-eligible) <= verified <= total ----
const funnelOutcomes = [
  ...Array.from({ length: 30 }, () => makeOutcome()),
  makeOutcome({ origin: 'MANUAL', tradingMode: 'SHADOW', executionQuality: 'VERIFIED_SHADOW' }),
  makeOutcome({ executionQuality: 'VERIFIED_SHADOW_OFF_HOURS' }),
  makeOutcome({ marketRegime: 'UNKNOWN' }),
  makeOutcome({ quoteSource: 'DEMO' }),
  makeOutcome({ isExecutionVerified: false })
];
const funnel = computeShadowSampleProgress(funnelOutcomes);
assert.equal(funnel.totalRecorded, 35);
assert.equal(funnel.exclusionBreakdown.totalRecorded, 35);
assert.ok(funnel.exclusionBreakdown.monotonic, 'trusted <= total must hold');
assert.ok(funnel.trustedAutoCount <= funnel.totalRecorded, 'trustedAutoCount must not exceed totalRecorded');
// The sample counter must equal the verified-eligible count in the breakdown.
assert.equal(funnel.trustedAutoCount, funnel.exclusionBreakdown.trusted);

// ---- 2. Full partition: every outcome in exactly one bucket ----
const allSources: EmpiricalTradeOutcome[] = [
  makeOutcome(),
  makeOutcome({ origin: 'MANUAL', tradingMode: 'SHADOW', executionQuality: 'VERIFIED_SHADOW' }),
  makeOutcome({ executionQuality: 'OFF_HOURS_EXCLUDED' }),
  makeOutcome({ marketRegime: 'UNKNOWN' }),
  makeOutcome({ quoteSource: 'SHADOW_SIMULATED' }),
  makeOutcome({ isExecutionVerified: false }),
  makeOutcome({ origin: 'MANUAL', tradingMode: 'LIVE', executionQuality: 'VERIFIED_DEPTH' }),
  makeOutcome({ tradingMode: 'LIVE', isExecutionVerified: true, executionQuality: 'VERIFIED_DEPTH', brokerOrderId: 'B', brokerExitId: 'E' }),
  makeOutcome({ evidenceProof: { ...makeOutcome().evidenceProof!, exitQuoteTimestampMs: BASE_MS - 90_000 } })
];
const breakdown = buildExclusionBreakdown(allSources);
const bucketSum =
  breakdown.trusted + breakdown.preEpoch + breakdown.offHours + breakdown.unknownRegime + breakdown.manualOrigin +
  breakdown.unverifiedQuoteSource + breakdown.incompleteEvidenceProof +
  breakdown.unverifiedExecutionQuality + breakdown.unknown;
assert.equal(bucketSum, allSources.length, 'every outcome must be in exactly one bucket');
assert.equal(breakdown.partitionsAll, true, 'emptiness is a full partition');

// live fully-verified outcome is trusted
assert.equal(classifyOutcomeExclusionReason(allSources[7]), null);
// off-hours
assert.equal(classifyOutcomeExclusionReason(allSources[2]), 'OFF_HOURS');
// unknown regime
assert.equal(classifyOutcomeExclusionReason(allSources[3]), 'UNKNOWN_REGIME');
// manual origin (even MANUAL+SHADOW counts as MANUAL_ORIGIN for the GG-005 AUTO funnel)
assert.equal(classifyOutcomeExclusionReason(allSources[1]), 'MANUAL_ORIGIN');
assert.equal(classifyOutcomeExclusionReason(allSources[6]), 'MANUAL_ORIGIN');
// unverified quote source (Shadow simulated)
assert.equal(classifyOutcomeExclusionReason(allSources[4]), 'UNVERIFIED_QUOTE_SOURCE');
// unverified execution quality (Shadow not verified)
assert.equal(classifyOutcomeExclusionReason(allSources[5]), 'UNVERIFIED_EXECUTION_QUALITY');
// incomplete evidence proof (stale exit quote)
assert.equal(classifyOutcomeExclusionReason(allSources[8]), 'INCOMPLETE_EVIDENCE_PROOF');
// pre-learning-epoch (legacy/audit) outcome: the classifier must agree with the
// canonical gate, which rejects pre-epoch timestamps first. Pinned via the test
// epoch override so the assertion is independent of the suite's epoch env.
setLearningEpochForTests(Date.parse('2026-09-25T15:40:00.000Z'));
const preEpochOutcome = makeOutcome({ timestampMs: Date.parse('2026-01-01T00:00:00Z') });
assert.equal(isTrustedLearningOutcome(preEpochOutcome), false, 'pre-epoch outcome is not trusted');
assert.equal(classifyOutcomeExclusionReason(preEpochOutcome), 'PRE_EPOCH', 'pre-epoch is classified, never reported as trusted');
resetLearningEpochForTests();

// ---- 3. Classifier reconciles with the canonical gate for AUTO outcomes ----
const randomPool = Array.from({ length: 200 }, (_, i) => makeOutcome({
  origin: (i % 5 === 0 ? 'MANUAL' : 'AUTO') as 'MANUAL' | 'AUTO',
  marketRegime: i % 7 === 0 ? 'UNKNOWN' : i % 7 === 1 ? 'BULLISH_TREND' : 'CHOPPY_SIDEWAYS',
  tradingMode: i % 13 === 0 ? 'LIVE' : 'SHADOW',
  executionQuality: i % 11 === 0 ? 'VERIFIED_SHADOW_OFF_HOURS' : i % 3 === 0 ? 'VERIFIED_DEPTH' : 'VERIFIED_SHADOW',
  quoteSource: i % 9 === 0 ? 'DEMO' : 'ALPACA_LIVE',
  isExecutionVerified: i % 17 === 0 ? false : true
}));
for (const o of randomPool) {
  const reason = classifyOutcomeExclusionReason(o);
  if (o.origin === 'AUTO') {
    const trusted = isTrustedLearningOutcome(o);
    assert.equal(reason === null, trusted, `AUTO ${o.id}: reason=${reason} trusted=${trusted}`);
  } else {
    assert.notEqual(reason, null, `manual ${o.id} must never count toward the AUTO funnel`);
  }
}

// ---- 4. Each reason is traceable and countable per reason ----
const perReason = {
  OFF_HOURS: makeOutcome({ executionQuality: 'OFF_HOURS_EXCLUDED' }),
  UNKNOWN_REGIME: makeOutcome({ marketRegime: 'UNKNOWN' }),
  MANUAL_ORIGIN: makeOutcome({ origin: 'MANUAL', tradingMode: 'LIVE' }),
  UNVERIFIED_QUOTE_SOURCE: makeOutcome({ quoteSource: 'DEMO' }),
  INCOMPLETE_EVIDENCE_PROOF: makeOutcome({ evidenceProof: { ...makeOutcome().evidenceProof!, entryQuoteTimestampMs: BASE_MS - 90_000 } }),
  UNVERIFIED_EXECUTION_QUALITY: makeOutcome({ isExecutionVerified: false })
} as Record<OutcomeExclusionReason, EmpiricalTradeOutcome>;
const reasonBreakdown = buildExclusionBreakdown(Object.values(perReason));
assert.equal(reasonBreakdown.offHours, 1);
assert.equal(reasonBreakdown.unknownRegime, 1);
assert.equal(reasonBreakdown.manualOrigin, 1);
assert.equal(reasonBreakdown.unverifiedQuoteSource, 1);
assert.equal(reasonBreakdown.incompleteEvidenceProof, 1);
assert.equal(reasonBreakdown.unverifiedExecutionQuality, 1);
assert.equal(reasonBreakdown.trusted, 0);
assert.equal(reasonBreakdown.monotonic, true);

console.log('Item A verified-vs-total counting: assertions passed.');
