import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runHistoricalExitStudy, HIST_EXIT_POLICIES } from '../src/utils/historicalExitPolicyStudy.js';
import { screenStrategiesHistorically, screenStrategiesWalkForward, screenStrategiesWalkForwardRolling } from '../src/utils/historicalStrategyScreener.js';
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

test('walk-forward splits by time, conserves samples, and reports honest verdicts', () => {
  const bars = trend(100, 0.2, 240);
  const all = screenStrategiesHistorically('SPY', bars, { step: 3 });
  const totalAll = all.strategies.reduce((a, s) => a + s.n, 0);
  const wf = screenStrategiesWalkForward('SPY', bars, { step: 3 });
  assert.equal(wf.trainSamples + wf.testSamples, totalAll, 'every simulated sample is assigned to exactly one split');
  assert.ok(wf.testStartMs >= wf.trainEndMs, 'the out-of-sample window starts at/after the in-sample window');
  for (const s of wf.strategies) {
    assert.ok(Number.isFinite(s.trainExpectancyR) && Number.isFinite(s.testExpectancyR));
    assert.ok(['SURVIVOR', 'OVERFIT', 'NO_EDGE', 'INSUFFICIENT'].includes(s.verdict));
    assert.equal(s.heldUp, s.verdict === 'SURVIVOR');
  }
  for (const v of wf.survivors) {
    assert.equal(wf.strategies.find((s) => s.strategyVersion === v)?.heldUp, true);
  }
});

test('walk-forward is INSUFFICIENT when a split has too few samples', () => {
  const bars = trend(100, 0.2, 60);
  const wf = screenStrategiesWalkForward('SPY', bars, { step: 5, minTrainN: 1000, minTestN: 1000 });
  assert.ok(wf.strategies.every((s) => s.verdict === 'INSUFFICIENT'));
  assert.equal(wf.survivors.length, 0);
});

test('transaction-cost model reduces simulated R (gross >= after-cost)', () => {
  const bars = trend(100, 0.2, 240);
  const withCosts = screenStrategiesHistorically('SPY', bars, { step: 3 });
  const gross = screenStrategiesHistorically('SPY', bars, { step: 3, applyCosts: false });
  const grossByVersion = new Map(gross.strategies.map((s) => [s.strategyVersion, s.totalR]));
  let anyReduced = false;
  for (const s of withCosts.strategies) {
    const g = grossByVersion.get(s.strategyVersion);
    if (g === undefined) continue;
    assert.ok(s.totalR <= g + 1e-9, `${s.strategyVersion}: after-cost R must not exceed gross R`);
    if (s.totalR < g - 1e-9) anyReduced = true;
  }
  assert.ok(anyReduced, 'at least one strategy shows a real cost drag');
});

test('rolling walk-forward returns ordered windows and honest verdicts', () => {
  const bars = trend(100, 0.2, 240);
  const roll = screenStrategiesWalkForwardRolling('SPY', bars, { step: 3, folds: 3 });
  assert.ok(roll.folds >= 2);
  for (const s of roll.strategies) {
    assert.equal(s.windowTestExpectancyR.length, roll.folds, 'one metric per fold');
    assert.ok(s.positiveWindows <= s.evaluableWindows);
    assert.ok(['SURVIVOR', 'OVERFIT', 'NO_EDGE', 'INSUFFICIENT'].includes(s.verdict));
    assert.equal(s.heldUp, s.verdict === 'SURVIVOR');
  }
  for (const v of roll.survivors) {
    assert.equal(roll.strategies.find((s) => s.strategyVersion === v)?.heldUp, true);
  }

  const insufficient = screenStrategiesWalkForwardRolling('SPY', trend(100, 0.2, 60), { step: 5, minTrainN: 1000, minTestN: 1000 });
  assert.ok(insufficient.strategies.every((s) => s.verdict === 'INSUFFICIENT'));
  assert.equal(insufficient.survivors.length, 0);
});

test('walk-forward is surfaced read-only in the research panel (existing surface)', () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
  const panel = read('src/components/research/HistoricalResearchPanel.tsx');
  assert.ok(panel.includes('walkForward'), 'panel renders the single-split walk-forward');
  assert.ok(panel.includes('rollingWalkForward'), 'panel renders the multi-window walk-forward');
  assert.ok(panel.includes('SURVIVOR'));
  assert.ok(panel.includes('/api/research/historical'), 'panel uses the existing read-only research route');
  assert.ok(panel.includes('Walk-Forward Dashboard'), 'panel is a dashboard view');
  assert.ok(panel.includes('Refresh'), 'dashboard can be refreshed');
  const lab = read('src/components/research/EvidenceResearchLab.tsx');
  assert.ok(lab.includes('HistoricalResearchPanel'), 'panel is mounted in an existing research surface (no new tab)');
});

console.log('Historical research: exit-policy study and strategy screener verified.');
