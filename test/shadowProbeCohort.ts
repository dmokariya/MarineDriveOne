// test/shadowProbeCohort.ts
// Verifies the operator-directed SHADOW strategy-bucket probe:
// - inactive by default, when malformed, or when expired (fail closed),
// - bounded parsing (16 buckets, incomplete pairs skipped),
// - exact `${STRATEGY}:${REGIME}` matching only,
// - a bounded rank boost in SHADOW that never touches LIVE or eligibility.

import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTradeSignal } from '../src/types';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation';
import {
  INACTIVE_SHADOW_PROBE,
  SHADOW_PROBE_RANK_BOOST,
  isShadowProbeBucket,
  parseShadowProbeBuckets,
  parseShadowProbeUntil,
  resolveShadowProbeConfig,
  shadowProbeBucketKey,
  shadowProbeConfigFromEnv
} from '../src/utils/shadowProbeCohort';

const NOW = Date.parse('2026-11-16T15:00:00Z');
const FUTURE = '2026-12-01T21:00:00Z';
const PAST = '2026-11-01T21:00:00Z';

function signal(overrides: Partial<LiveTradeSignal>): LiveTradeSignal {
  return {
    id: overrides.symbol || 'SIG',
    symbol: overrides.symbol || 'SPY261127C00752000',
    category: 'INDEX_FNO',
    assetName: overrides.symbol || 'SPY261127C00752000',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 7,
    targetPrice: 9,
    stopLossPrice: 6,
    winProbabilityPct: 50,
    riskRewardRatio: 1,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ALPACA_LIVE',
    dataTimestampMs: NOW,
    spotPriceUsed: 700,
    underlyingSymbol: overrides.underlyingSymbol || 'SPY',
    marketRegime: 'BULLISH_TREND',
    goldenGateScore: 50,
    netExpectedValueUSD: 100,
    expectedTimeHorizon: '15m',
    likelihoodCalculation: { expectedValueUSD: 100 } as any,
    ...overrides
  } as LiveTradeSignal;
}

test('probe is inactive when unset, unparsable, or expired', () => {
  const saved = { ...process.env };
  try {
    delete process.env.MARINEDRIVE_SHADOW_PROBE_BUCKETS;
    delete process.env.MARINEDRIVE_SHADOW_PROBE_UNTIL;
    assert.equal(shadowProbeConfigFromEnv(NOW).active, false, 'unset env is inactive');
    assert.equal(INACTIVE_SHADOW_PROBE.active, false);

    // Buckets without an expiry must never activate.
    assert.equal(resolveShadowProbeConfig('A:B', undefined, NOW).active, false, 'missing until fails closed');
    assert.equal(resolveShadowProbeConfig('A:B', 'not-a-date', NOW).active, false, 'malformed until fails closed');
    assert.equal(resolveShadowProbeConfig('A:B', PAST, NOW).active, false, 'expired probe is inactive');
    assert.equal(resolveShadowProbeConfig('A:B', FUTURE, NOW).active, true, 'future until activates');

    // Malformed bucket tokens alone must not activate an empty set.
    assert.equal(resolveShadowProbeConfig(',,:,A:,', FUTURE, NOW).active, false, 'no valid pairs => inactive');
  } finally {
    process.env = saved;
  }
});

test('bucket parsing is bounded, case-insensitive, and skips incomplete pairs', () => {
  const parsed = parseShadowProbeBuckets(' ema_cross_momentum_v1:bullish_trend , LIQUIDITY_SWEEP_V1:BEARISH_TREND, bad, :REGIME, STRAT:, EMA_CROSS_MOMENTUM_V1:BULLISH_TREND ');
  assert.deepEqual([...parsed].sort(), [
    'EMA_CROSS_MOMENTUM_V1:BULLISH_TREND',
    'LIQUIDITY_SWEEP_V1:BEARISH_TREND'
  ]);

  const many = Array.from({ length: 40 }, (_, i) => `S${i}:BULLISH_TREND`).join(',');
  assert.equal(parseShadowProbeBuckets(many).size, 16, 'bucket list is bounded to 16');

  const long = `${'X'.repeat(200)}:BULLISH_TREND`;
  assert.equal(parseShadowProbeBuckets(long).size, 0, 'oversized token is skipped');
});

test('until parses ISO and epoch milliseconds only', () => {
  assert.equal(parseShadowProbeUntil(FUTURE), Date.parse(FUTURE));
  assert.equal(parseShadowProbeUntil(String(NOW)), NOW);
  assert.equal(parseShadowProbeUntil(''), null);
  assert.equal(parseShadowProbeUntil('someday'), null);
  assert.equal(parseShadowProbeUntil('0'), null);
});

test('bucket matching requires the exact strategy and regime pair', () => {
  const config = resolveShadowProbeConfig('EMA_CROSS_MOMENTUM_V1:BULLISH_TREND', FUTURE, NOW);
  assert.equal(shadowProbeBucketKey('ema_cross_momentum_v1', 'bullish_trend'), 'EMA_CROSS_MOMENTUM_V1:BULLISH_TREND');
  assert.equal(shadowProbeBucketKey(undefined, 'BULLISH_TREND'), '');
  assert.equal(isShadowProbeBucket(config, 'EMA_CROSS_MOMENTUM_V1', 'BULLISH_TREND'), true);
  assert.equal(isShadowProbeBucket(config, 'EMA_CROSS_MOMENTUM_V1', 'CHOPPY_SIDEWAYS'), false, 'regime must match');
  assert.equal(isShadowProbeBucket(config, 'OTHER_STRATEGY', 'BULLISH_TREND'), false, 'strategy must match');
  assert.equal(isShadowProbeBucket({ ...config, active: false }, 'EMA_CROSS_MOMENTUM_V1', 'BULLISH_TREND'), false, 'inactive probe never matches');
});

test('probe boost reorders equal SHADOW candidates but never affects LIVE', () => {
  assert.ok(SHADOW_PROBE_RANK_BOOST > 0 && SHADOW_PROBE_RANK_BOOST <= 10, 'boost is bounded');
  const a = signal({ symbol: 'AAA', underlyingSymbol: 'AAA', strategyVersion: 'PLAIN_V1', marketRegime: 'BULLISH_TREND' });
  const b = signal({ symbol: 'BBB', underlyingSymbol: 'BBB', strategyVersion: 'PROBE_V1', marketRegime: 'BULLISH_TREND' });
  const probeBuckets = new Set(['PROBE_V1:BULLISH_TREND']);

  // Equal candidates tie-break alphabetically without the probe.
  assert.equal(rankAutoTraderCandidates([b, a], 'SHADOW', 2)[0].symbol, 'AAA');
  // The declared bucket wins the slot when the probe is supplied.
  assert.equal(rankAutoTraderCandidates([b, a], 'SHADOW', 2, { probeBuckets })[0].symbol, 'BBB');
  // A regime mismatch gets no boost.
  assert.equal(
    rankAutoTraderCandidates([b, a], 'SHADOW', 2, { probeBuckets: new Set(['PROBE_V1:BEARISH_TREND']) })[0].symbol,
    'AAA',
    'wrong regime is not boosted'
  );
  // LIVE keeps strict ordering.
  assert.equal(rankAutoTraderCandidates([b, a], 'LIVE', 2, { probeBuckets })[0].symbol, 'AAA');
});
