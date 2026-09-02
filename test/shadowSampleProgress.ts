import assert from 'node:assert/strict';
import {
  computeShadowSampleProgress,
  selectTrustedAutoOutcomes,
  GG005_PRELIMINARY_TARGET,
  GG005_MATURITY_TARGET,
  type ShadowSampleProgress
} from '../src/utils/shadowSampleProgress';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

// Deterministic fresh-quote timestamp so the canonical evidence gate passes.
const BASE_MS = Date.now() - 60_000;
const DAY_MS = 86_400_000;

// Builds a genuinely broker-quote-verified AUTO Shadow outcome. Quotes are
// fresh relative to the outcome timestamp and entry/exit prices match the
// executable side, so isTrustedLearningOutcome honestly passes it.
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

const isolated = computeShadowSampleProgress([]);
assert.ok(isolated instanceof Object);
assert.equal(isolated.trustedAutoCount, 0);
assert.equal(isolated.uniqueTradingDays, 0);
assert.equal(isolated.calendarSpanDays, 0);
assert.equal(isolated.prelimTargetMet, false);
assert.equal(isolated.maturityTargetMet, false);
assert.equal(isolated.shortfallPreliminary, GG005_PRELIMINARY_TARGET);
assert.equal(isolated.shortfallMaturity, GG005_MATURITY_TARGET);
assert.equal(isolated.researchOnly, true);
assert.equal(isolated.mayAlterTrading, false);
assert.deepEqual(isolated.regimeDistribution, {});

assert.equal(selectTrustedAutoOutcomes([makeOutcome()]).length, 1);
assert.equal(computeShadowSampleProgress([makeOutcome()]).trustedAutoCount, 1);
assert.equal(computeShadowSampleProgress([makeOutcome()]).uniqueTradingDays, 1);
assert.equal(computeShadowSampleProgress([makeOutcome()]).calendarSpanDays, 1);

const excluded = [
  makeOutcome({ origin: 'MANUAL' }),
  makeOutcome({ isExecutionVerified: false }),
  makeOutcome({ executionQuality: 'VERIFIED_DEPTH' }),
  makeOutcome({ quoteSource: 'DEMO' }),
  makeOutcome({ marketRegime: 'UNKNOWN' }),
  makeOutcome({ tradingMode: 'LIVE', executionQuality: 'VERIFIED_DEPTH', brokerOrderId: 'B1' }),
  makeOutcome({ executionQuality: 'VERIFIED_SHADOW_OFF_HOURS' }),
  makeOutcome({ evidenceProof: { ...makeOutcome().evidenceProof!, entryQuoteTimestampMs: BASE_MS - 90_000 } })
];
assert.equal(selectTrustedAutoOutcomes(excluded).length, 0);
assert.equal(excluded[7].executionQuality, 'VERIFIED_SHADOW');
assert.equal(computeShadowSampleProgress(excluded).trustedAutoCount, 0);

const regimeMix = [
  ...Array.from({ length: 30 }, () => makeOutcome({ marketRegime: 'BULLISH_TREND' })),
  ...Array.from({ length: 7 }, () => makeOutcome({
    marketRegime: 'BEARISH_TREND',
    symbol: 'BANKNIFTY',
    entryPrice: 200.1,
    exitPrice: 199.1,
    evidenceProof: { ...makeOutcome().evidenceProof!, direction: 'SELL', bidPriceAtEntry: 200.1, askPriceAtEntry: 200, bidPriceAtExit: 199, askPriceAtExit: 199.1 }
  })),
  ...Array.from({ length: 63 }, () => makeOutcome({ marketRegime: 'CHOPPY_SIDEWAYS' }))
];
const mature = computeShadowSampleProgress(regimeMix);
assert.equal(mature.trustedAutoCount, 100);
assert.equal(mature.prelimTargetMet, true);
assert.equal(mature.maturityTargetMet, true);
assert.equal(mature.shortfallPreliminary, 0);
assert.equal(mature.shortfallMaturity, 0);
assert.deepEqual(mature.regimeDistribution, {
  BULLISH_TREND: 30,
  BEARISH_TREND: 7,
  CHOPPY_SIDEWAYS: 63
});

assert.equal(computeShadowSampleProgress(Array.from({ length: 29 }, () => makeOutcome())).prelimTargetMet, false);
assert.equal(computeShadowSampleProgress(Array.from({ length: 29 }, () => makeOutcome())).shortfallPreliminary, 1);

const threeDays = computeShadowSampleProgress([
  makeOutcome({ timestampMs: BASE_MS }),
  makeOutcome({ timestampMs: BASE_MS + DAY_MS }),
  makeOutcome({ timestampMs: BASE_MS + 2 * DAY_MS })
]);
assert.equal(threeDays.uniqueTradingDays, 3);
assert.equal(threeDays.calendarSpanDays, 3);

const exported: ShadowSampleProgress = mature;
assert.equal(typeof exported.version, 'string');
assert.equal(exported.version.length > 0, true);

console.log('Shadow sample progress (GG-005) helper: 12 assertions passed.');
