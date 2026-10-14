// test/decisionGradeResearch.ts
// Verifies the decision-grade research scoreboard: exit-policy simulation and the
// rolling out-of-sample PASS / OVERFIT / NO_EDGE verdicts.

import assert from 'node:assert/strict';
import {
  rForPolicy,
  evaluateDecisionGrid,
  type DecisionSample
} from '../src/utils/decisionGradeResearch.js';
import type { CandleData } from '../src/types.js';

function bar(overrides: Partial<CandleData> = {}): CandleData {
  return { time: 't', timestamp: 0, open: 100, high: 100, low: 100, close: 100, volume: 1, ...overrides };
}

function sample(overrides: Partial<DecisionSample> = {}): DecisionSample {
  return {
    strategyVersion: 'S', symbol: 'T', regime: 'BULLISH_TREND', timeBucket: 'SESSION',
    direction: 'BUY', entry: 100, risk: 1, maxHoldBars: 12,
    forward: [bar()], timestampMs: 0, ...overrides
  };
}

// --- rForPolicy: fixed targets, stop, time-stop ---
const win = sample({ forward: [bar({ high: 102, low: 99.5, close: 101.5 })] });
assert.equal(rForPolicy(win, 'FIXED_1R').grossR, 1, 'FIXED_1R hits the +1R target');
assert.equal(rForPolicy(win, 'FIXED_2R').grossR, 2, 'FIXED_2R hits the +2R target');

const lose = sample({ forward: [bar({ high: 100.2, low: 99, close: 99 })] });
assert.equal(rForPolicy(lose, 'FIXED_1R').grossR, -1, 'stop is checked first -> -1R');

const openEnded = sample({ forward: [bar({ high: 100.5, low: 100.1, close: 100.4 })] });
assert.ok(rForPolicy(openEnded, 'TIME_STOP').grossR > 0 && rForPolicy(openEnded, 'TIME_STOP').grossR < 1, 'TIME_STOP exits at the close, no target cap');

// --- evaluateDecisionGrid verdicts ---
const WINS = [bar({ high: 102, low: 99.5, close: 101.5 })];
const LOSSES = [bar({ high: 100.2, low: 99, close: 99 })];

function makeSamples(version: string, n: number, isWin: (i: number) => boolean): DecisionSample[] {
  const out: DecisionSample[] = [];
  for (let i = 0; i < n; i++) {
    out.push(sample({
      strategyVersion: version,
      forward: isWin(i) ? WINS : LOSSES,
      timestampMs: i * 20 * 60_000 // 20 min apart -> independent clusters
    }));
  }
  return out;
}

const samples = [
  ...makeSamples('S_PASS', 20, () => true),
  ...makeSamples('S_OVERFIT', 20, (i) => i < 8), // first 40% (train) wins, rest lose
  ...makeSamples('S_NOEDGE', 20, () => false)
];

const report = evaluateDecisionGrid(samples, ['T'], {
  applyCosts: false,
  acceptance: { minEffectiveN: 4, minTestExpectancyR: 0.01, trainFraction: 0.4, folds: 3, minWindowEffectiveN: 2 }
});

const row = (v: string, p: string) => report.rows.find((r) => r.strategyVersion === v && r.policy === p)!;

assert.equal(row('S_PASS', 'FIXED_1R').verdict, 'PASS', 'consistently positive across windows -> PASS');
assert.equal(row('S_OVERFIT', 'FIXED_1R').verdict, 'OVERFIT', 'positive train, failed OOS -> OVERFIT');
assert.equal(row('S_NOEDGE', 'FIXED_1R').verdict, 'NO_EDGE', 'negative in-sample -> NO_EDGE');

assert.ok(report.winners.some((w) => w.strategyVersion === 'S_PASS'), 'winner is listed');
assert.equal(report.researchOnly, true);
assert.equal(report.mayAlterTrading, false);

console.log('✓ decision-grade research verified.');
