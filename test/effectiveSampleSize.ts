// test/effectiveSampleSize.ts
// G5b — independence-aware effective sample size. Proves 100 trades born from ONE
// correlated market move do NOT count as 100 independent proofs: they collapse into
// few effective clusters, while genuinely spread trades stay independent.

import assert from 'node:assert/strict';
import { computeEffectiveSampleSize, DEFAULT_CLUSTER_WINDOW_MS } from '../src/utils/effectiveSampleSize';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

const T0 = Date.now();
const WINDOW = DEFAULT_CLUSTER_WINDOW_MS;
const MINUTE = 60_000;

function outcome(id: string, ts: number, underlying: string, regime = 'CHOPPY_SIDEWAYS', bucket = 'MIDDAY_CONSOLIDATION'): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'SPY',
    category: 'INDEX_FNO',
    underlying,
    marketRegime: regime,
    timeBucket: bucket,
    entryPrice: 100,
    exitPrice: 110,
    quantity: 1,
    grossPnlINR: 10,
    netPnlINR: 9,
    rMultiple: 1,
    costsINR: 1,
    result: 'WIN',
    timestampMs: ts,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO'
  } as EmpiricalTradeOutcome;
}

// 1. 100 trades from ONE correlated move (same underlying/regime/bucket, timestamps
//    inside the correlation window) => a handful of effective clusters, not 100.
{
  const oneMove = [];
  for (let i = 0; i < 100; i++) oneMove.push(outcome(`m${i}`, T0 + (i % 5) * 60_000, 'SPY')); // within 5min
  const eff = computeEffectiveSampleSize(oneMove as any);
  assert.equal(eff.rawCount, 100, 'raw count is 100');
  assert.ok(eff.effectiveClusters <= 5, `correlated move collapses to <=5 clusters, got ${eff.effectiveClusters}`);
  assert.ok(eff.independenceRatioPct < 10, `independence ratio well under 10%, got ${eff.independenceRatioPct}%`);
  assert.equal(eff.windowMs, WINDOW, 'default 15-min window');
}

// 2. 100 trades spread one-per-30-minutes across distinct underlying/regime/bucket
//    combos stay (nearly) fully independent.
{
  const spread = [];
  for (let i = 0; i < 100; i++) {
    const underlying = ['SPY', 'QQQ', 'NVDA', 'AAPL'][i % 4];
    const regime = ['CHOPPY_SIDEWAYS', 'BULLISH_TREND'][i % 2];
    const bucket = ['OPENING_ORB', 'AFTERNOON_TREND'][i % 2];
    spread.push(outcome(`s${i}`, T0 + i * 30 * MINUTE, underlying, regime, bucket));
  }
  const eff = computeEffectiveSampleSize(spread as any);
  assert.equal(eff.rawCount, 100, 'raw count 100');
  assert.ok(eff.effectiveClusters >= 90, `spread evidence is largely independent, got ${eff.effectiveClusters} clusters`);
  assert.ok(eff.independenceRatioPct > 60, `independence ratio >60%, got ${eff.independenceRatioPct}%`);
}

// 3. Empty input is safe.
{
  const eff = computeEffectiveSampleSize([]);
  assert.equal(eff.rawCount, 0, 'no outcomes');
  assert.equal(eff.effectiveClusters, 0, 'no clusters');
  assert.equal(eff.independenceRatioPct, 0, 'zero ratio');
}

// 4. Window is clamped to a sane bound (never unbounded).
{
  const eff = computeEffectiveSampleSize([outcome('a', T0, 'SPY')], 0);
  assert.ok(eff.windowMs >= 1000, 'window clamped to >=1s');
  const effBig = computeEffectiveSampleSize([outcome('b', T0, 'SPY')], 999999_000);
  assert.ok(effBig.windowMs <= 3600_000, 'window clamped to <=1h');
}

// 5. Same-underlying same-move trades in DIFFERENT regimes are NOT clustered together.
{
  const mixed = [
    outcome('a', T0 + 60_000, 'SPY', 'BULLISH_TREND', 'OPENING_ORB'),
    outcome('b', T0 + 90_000, 'SPY', 'BEARISH_TREND', 'AFTERNOON_TREND')
  ];
  const eff = computeEffectiveSampleSize(mixed as any);
  assert.equal(eff.effectiveClusters, 2, 'different regime/bucket combos are separate clusters');
}

console.log('--- Test complete (G5b effective sample size) ---');