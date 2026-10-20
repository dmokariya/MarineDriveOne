import assert from 'node:assert';
import test from 'node:test';
import {
  STRATEGY_REGISTRY,
  STRATEGY_COUNT,
  evaluateAllStrategies,
  selectBestQualifiedStrategy
} from '../src/utils/strategyRegistry.js';
import type { CandleData } from '../src/types.js';

function makeCandle(ts: number, open: number, high: number, low: number, close: number, volume = 1000): CandleData {
  return { time: new Date(ts).toISOString(), timestamp: ts, open, high, low, close, volume };
}

function trendSeries(base: number, slope: number, n = 40): CandleData[] {
  const out: CandleData[] = [];
  let price = base;
  const t0 = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    price += slope;
    const open = price - slope / 2;
    const high = price + Math.abs(slope) * 1.2 + 0.1;
    const low = price - Math.abs(slope) * 1.2 - 0.1;
    out.push(makeCandle(t0 + i * 60_000, open, high, low, price, 1000 + i * 20));
  }
  return out;
}

const bullish = trendSeries(100, 0.3);
const bearish = trendSeries(100, -0.3);

// 1. A genuine, expanded universe (>= 30 distinct strategies).
assert.ok(STRATEGY_COUNT >= 30, `expected >= 30 strategies, got ${STRATEGY_COUNT}`);

// 2. Every strategy carries full rule metadata and evaluates without throwing.
for (const [version, rule] of Object.entries(STRATEGY_REGISTRY)) {
  assert.equal(rule.version, version, `${version} version field matches key`);
  assert.ok(rule.name.length > 0, `${version} has a name`);
  assert.ok(rule.entryConditionsDescription.length > 0, `${version} has entry conditions`);
  assert.ok(rule.stopLossRule && rule.profitTargetRule && rule.invalidationRule && rule.timeStopRule, `${version} has exit/invalidation/time-stop rules`);
  for (const series of [bullish, bearish]) {
    const sig = rule.evaluateSignal(series, series[series.length - 1].close, 1.5, true);
    assert.equal(typeof sig.isQualified, 'boolean', `${version} isQualified boolean`);
    assert.ok(sig.direction === 'BUY' || sig.direction === 'SELL', `${version} direction valid`);
    assert.ok(sig.modelScore >= 0 && sig.modelScore <= 100, `${version} modelScore bounded`);
    assert.ok(typeof sig.rationale === 'string' && sig.rationale.length > 0, `${version} rationale present`);
  }
}

// 3. evaluateAllStrategies returns one result per strategy.
assert.equal(evaluateAllStrategies(bullish, bullish[bullish.length - 1].close, 2.5, true).length, STRATEGY_COUNT);

// 4. selectBestQualifiedStrategy returns a registered, direction-matched result or null.
const best = selectBestQualifiedStrategy(bullish, bullish[bullish.length - 1].close, 2.5, true, 'BUY');
if (best) {
  assert.ok(best.version in STRATEGY_REGISTRY, 'best version is a registered strategy');
  assert.equal(best.signal.direction, 'BUY');
  assert.equal(best.signal.isQualified, true);
}

// 5. Fails closed (never throws) on flat/insufficient data.
const flat = trendSeries(100, 0, 40);
assert.doesNotThrow(() => selectBestQualifiedStrategy(flat, 100, 1.0, true, 'BUY'));

// 6. Coverage-aware selection: an under-quota preference wins when it also
// qualifies in the target direction (broad-exploration rotation, never changes
// the strategy's own math).
const bullishLtp = bullish[bullish.length - 1].close;
const qualifiedBuy = evaluateAllStrategies(bullish, bullishLtp, 2.5, true)
  .filter((e) => e.signal.isQualified && e.signal.direction === 'BUY');
if (qualifiedBuy.length > 1) {
  const unpreferred = selectBestQualifiedStrategy(bullish, bullishLtp, 2.5, true, 'BUY');
  const alt = qualifiedBuy.find((e) => e.version !== unpreferred!.version)!;
  const preferred = selectBestQualifiedStrategy(bullish, bullishLtp, 2.5, true, 'BUY', new Set([alt.version]));
  assert.equal(preferred!.version, alt.version, 'under-quota preference selects the preferred qualified strategy');
}

console.log(`Strategy registry: ${STRATEGY_COUNT} strategies, all evaluate cleanly.`);

import { MIN_STRATEGY_ATTRIBUTION_BARS, selectBestQualifiedStrategy as selectForBarGate } from '../src/utils/strategyRegistry.js';
test('strategy attribution requires at least 25 real bars', () => {
  const thin = Array.from({ length: MIN_STRATEGY_ATTRIBUTION_BARS - 1 }, (_, i) => ({
    time: new Date(2026, 0, 1, 9, 30 + i).toISOString(), timestamp: 1 + i, open: 100, high: 101, low: 99, close: 100.5, volume: 1000
  })) as any[];
  assert.equal(selectForBarGate(thin, 100.5, 1, false, 'BUY'), null);
});
