import test from 'node:test';
import assert from 'node:assert/strict';
import { compareExitPolicies, type ExitPathRecord } from '../src/utils/exitPathAnalysis.js';
import { computeCohortEdgeGates, evaluateCohortGates, cohortEdgeKey, signalCohortEdgeKey, type CohortEdgeRow } from '../src/utils/cohortEdgeGate.js';
import { evaluateWalkForward, type WalkForwardRow } from '../src/utils/evidenceWalkForward.js';

function pathRecord(over: Partial<ExitPathRecord> = {}): ExitPathRecord {
  const base = Date.now();
  return {
    id: over.id ?? 'p1',
    symbol: 'SPY',
    direction: 'BUY',
    entryPrice: 100,
    initialStopLossPrice: 90,
    atr: 2,
    openedAtMs: base,
    closedAtMs: base + 60_000,
    exitPrice: 105,
    exitReason: 'TIME_STOP',
    // +1R then +2R then pullback
    ticks: [
      { t: base + 10_000, p: 100 },
      { t: base + 20_000, p: 110 },
      { t: base + 30_000, p: 120 },
      { t: base + 40_000, p: 115 }
    ],
    ...over
  };
}

test('compareExitPolicies finds a fixed target that beats the actual exit', () => {
  const records = Array.from({ length: 10 }, (_, i) => pathRecord({ id: `p${i}` }));
  const cmp = compareExitPolicies(records);
  assert.equal(cmp.n, 10);
  const actual = cmp.policies.find((p) => p.policy === 'ACTUAL')!;
  const f2 = cmp.policies.find((p) => p.policy === 'FIXED_2R')!;
  assert.equal(actual.avgR, 0.5);
  assert.equal(f2.avgR, 2);
  assert.equal(f2.reachedCount, 10);
  assert.equal(cmp.verdict, 'FIXED_TARGET_WOULD_HELP');
});

test('compareExitPolicies is INSUFFICIENT with too few records', () => {
  const cmp = compareExitPolicies([pathRecord()]);
  assert.equal(cmp.verdict, 'INSUFFICIENT');
});

test('computeCohortEdgeGates penalizes only confidently-negative cohorts', () => {
  const negative: CohortEdgeRow[] = Array.from({ length: 25 }, () => ({ instrumentType: 'EQUITY', direction: 'SHORT', marketRegime: 'BEARISH_TREND', rMultiple: -1 }));
  const gates = evaluateCohortGates(negative);
  assert.equal(gates[0].verdict, 'NEGATIVE');
  const map = computeCohortEdgeGates(negative);
  assert.equal(map.get(cohortEdgeKey('EQUITY', 'SHORT', 'BEARISH_TREND')), -3);

  const thin = computeCohortEdgeGates([{ instrumentType: 'EQUITY', direction: 'SHORT', marketRegime: 'BEARISH_TREND', rMultiple: -1 }]);
  assert.equal(thin.size, 0, 'insufficient sample yields no gate');

  const mixed: CohortEdgeRow[] = Array.from({ length: 25 }, (_, i) => ({ instrumentType: 'OPTION', direction: 'LONG', marketRegime: 'BULLISH_TREND', rMultiple: i % 2 === 0 ? 1 : -1 }));
  assert.equal(computeCohortEdgeGates(mixed).size, 0, 'mixed cohort is not confidently negative');
});

test('option cohorts are gated per side (CE/PE) with a legacy fallback', () => {
  // CE and PE must never share one expectancy bucket.
  assert.notEqual(
    cohortEdgeKey('OPTION', 'LONG', 'BEARISH_TREND', 'CE'),
    cohortEdgeKey('OPTION', 'LONG', 'BEARISH_TREND', 'PE')
  );
  assert.equal(cohortEdgeKey('OPTION', 'LONG', 'BEARISH_TREND', 'CE'), 'OPTION:CE|LONG|BEARISH_TREND');
  // Equity ignores optionType (no accidental split).
  assert.equal(cohortEdgeKey('EQUITY', 'LONG', 'CHOPPY_SIDEWAYS', 'CE'), 'EQUITY|LONG|CHOPPY_SIDEWAYS');
  // No optionType keeps the legacy OPTION-level key.
  assert.equal(cohortEdgeKey('OPTION', 'LONG', 'BEARISH_TREND'), 'OPTION|LONG|BEARISH_TREND');
  // A live BUY call maps to the same CE key the outcomes use.
  assert.equal(
    signalCohortEdgeKey('OPTION', 'BUY', 'BEARISH_TREND', 'CE'),
    cohortEdgeKey('OPTION', 'LONG', 'BEARISH_TREND', 'CE')
  );

  const ceOnly: CohortEdgeRow[] = Array.from({ length: 25 }, () => ({
    instrumentType: 'OPTION', optionType: 'CE', direction: 'LONG', marketRegime: 'BEARISH_TREND', rMultiple: -1
  }));
  const gates = computeCohortEdgeGates(ceOnly);
  assert.equal(gates.get('OPTION:CE|LONG|BEARISH_TREND'), -3, 'CE cohort is gated');
  assert.equal(gates.get('OPTION:PE|LONG|BEARISH_TREND'), undefined, 'PE has no evidence and no gate');
  assert.equal(gates.get('OPTION|LONG|BEARISH_TREND'), undefined, 'no coarse gate is invented');
});

test('evaluateWalkForward separates survivors from overfit strategies', () => {
  const rows: WalkForwardRow[] = [];
  // survivor: positive in both halves
  for (let i = 0; i < 30; i++) rows.push({ strategyVersion: 'GOOD_V1', timestampMs: i, rMultiple: 0.5, netPnlUSD: 5 });
  // overfit: positive early, negative late
  for (let i = 0; i < 30; i++) rows.push({ strategyVersion: 'BAD_V1', timestampMs: i, rMultiple: i < 15 ? 1 : -1, netPnlUSD: i < 15 ? 10 : -10 });
  const wf = evaluateWalkForward(rows, { trainFraction: 0.7, minTrainN: 5, minTestN: 3 });
  const good = wf.strategies.find((s) => s.strategyVersion === 'GOOD_V1')!;
  const bad = wf.strategies.find((s) => s.strategyVersion === 'BAD_V1')!;
  assert.equal(good.verdict, 'SURVIVOR');
  assert.equal(bad.verdict, 'OVERFIT');
  assert.deepEqual(wf.survivors, ['GOOD_V1']);
});

console.log('Exit path, cohort gate and walk-forward: verified.');
