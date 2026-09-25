import test from 'node:test';
import assert from 'node:assert/strict';
import { runHistoricalExitStudy, HIST_EXIT_POLICIES } from '../src/utils/historicalExitPolicyStudy.js';
import { screenStrategiesHistorically } from '../src/utils/historicalStrategyScreener.js';
import type { CandleData } from '../src/types.js';

function mk(ts: number, o: number, h: number, l: number, c: number, v = 1000): CandleData {
  return { time: new Date(ts).toISOString(), timestamp: ts, open: o, high: h, low: l, close: c, volume: v };
}

function trend(base: number, slope: number, n = 120): CandleData[] {
  const out: CandleData[] = [];
  let p = base;
  const t0 = Date.now() - n * 300_000;
  for (let i = 0; i < n; i++) {
    p += slope;
    out.push(mk(t0 + i * 300_000, p - slope / 2, p + Math.abs(slope) * 1.2 + 0.05, p - Math.abs(slope) * 1.2 - 0.05, p, 1000 + i * 10));
  }
  return out;
}

test('historical exit study returns all policies with finite expectancy', () => {
  const bars = trend(100, 0.2);
  const r = runHistoricalExitStudy('SPY', bars, { step: 3, maxHoldBars: 10 });
  assert.ok(r.entries > 0, 'produced entries');
  assert.equal(r.policies.length, HIST_EXIT_POLICIES.length);
  for (const p of r.policies) assert.ok(Number.isFinite(p.avgR), `${p.policy} avgR finite`);
  // In a persistent uptrend, fixed 2R targets should be reached and positive.
  const f2 = r.policies.find((p) => p.policy === 'FIXED_2R')!;
  assert.ok(f2.avgR > 0, `fixed 2R positive in uptrend, got ${f2.avgR}`);
});

test('historical exit study is INSUFFICIENT with too few usable bars', () => {
  const r = runHistoricalExitStudy('SPY', trend(100, 0.2, 40), { step: 3, maxHoldBars: 10 });
  assert.equal(r.verdict, 'INSUFFICIENT');
});

test('strategy screener runs over history without throwing and returns rows', () => {
  const bars = trend(100, 0.25, 200);
  const r = screenStrategiesHistorically('SPY', bars, { step: 3 });
  assert.equal(r.symbol, 'SPY');
  assert.equal(r.bars, bars.length);
  assert.ok(Array.isArray(r.strategies));
  for (const s of r.strategies) {
    assert.ok(s.n > 0);
    assert.ok(Number.isFinite(s.expectancyR));
  }
});

console.log('Historical research: exit-policy study and strategy screener verified.');
