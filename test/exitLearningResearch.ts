import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExitLearningResearch, EXIT_LEARNING_VERSION, type ExitPathStudy } from '../src/utils/exitLearningResearch';
import type { CounterfactualExitObservation, OpportunityReplayObservation } from '../src/utils/opportunityReplay';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

function counterfactual(id: string, overrides: Partial<CounterfactualExitObservation> = {}): CounterfactualExitObservation {
  return {
    id,
    tradeId: `T-${id}`,
    symbol: 'NIFTY26SEP24800CE',
    strategyVersion: 'ORB_BREAKOUT_V1',
    direction: 'BUY',
    quantity: 65,
    actualEntryPrice: 100,
    actualExitPrice: 106,
    actualExitReason: 'TARGET',
    actualExitPnL: 390,
    actualExitTimestampMs: new Date('2026-08-01T10:30:00+05:30').getTime(),
    postExitPrices: [],
    mfeAfterActualExitPct: 0,
    maeAfterActualExitPct: 0,
    tighterSlSimulatedPnL: 390,
    widerTargetSimulatedPnL: 390,
    optimalExitAssessment: 'Observing subsequent market excursion...',
    status: 'COMPLETED',
    ...overrides
  };
}

function replay(id: string): OpportunityReplayObservation {
  return {
    id: `R-${id}`,
    signalId: `S-${id}`,
    symbol: 'NIFTY26SEP24800CE',
    strategyVersion: 'ORB_BREAKOUT_V1',
    direction: 'BUY',
    entryPrice: 100,
    stopLoss: 90,
    target: 115,
    filterReason: 'test',
    timestampMs: new Date('2026-08-01T10:00:00+05:30').getTime(),
    timestampStr: '10:00:00',
    observedTicks: [],
    maxFavourableExcursionPct: 0,
    maxAdverseExcursionPct: 0,
    simulatedExitPrice: 100,
    simulatedExitReason: 'HYPOTHETICAL_TARGET',
    simulatedPnL: 0,
    simulatedPnLPct: 0,
    wouldHaveWon: true,
    status: 'COMPLETED'
  };
}

function outcome(id: string, overrides: Partial<EmpiricalTradeOutcome> & Record<string, unknown> = {}): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY26SEP24800CE',
    category: 'INDEX_FNO',
    underlying: 'NIFTY',
    instrumentType: 'OPTION',
    optionType: 'CE',
    positionSide: 'LONG',
    expiryClass: 'WEEKLY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 108,
    quantity: 65,
    grossPnlINR: 520,
    netPnlINR: 470,
    rMultiple: 0.72,
    costsINR: 50,
    result: 'WIN',
    timestampMs: new Date('2026-08-01T10:00:00+05:30').getTime(),
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: `B-${id}`,
    brokerExitId: `X-${id}`,
    origin: 'AUTO',
    evidenceConfidencePct: 82,
    outOfSampleConfirmed: true,
    volatilityRegime: 'NORMAL',
    ...overrides
  } as EmpiricalTradeOutcome;
}

test('exit paths are classified as premature / timely-save / near-optimal', () => {
  const exits = [
    counterfactual('p1', { mfeAfterActualExitPct: 14, maeAfterActualExitPct: -1 }),
    counterfactual('t1', { mfeAfterActualExitPct: 3, maeAfterActualExitPct: -12 }),
    counterfactual('n1', { mfeAfterActualExitPct: 2, maeAfterActualExitPct: -2 })
  ];
  const report = buildExitLearningResearch({ counterfactualExits: exits });
  const byId = new Map(report.exitPaths.map(p => [p.id, p]));
  assert.equal(byId.get('p1')?.classification, 'PREMATURE');
  assert.equal(byId.get('t1')?.classification, 'TIMELY_SAVE');
  assert.equal(byId.get('n1')?.classification, 'NEAR_OPTIMAL');
});

test('runner candidates require sufficiently high post-exit MFE', () => {
  const premature = counterfactual('p1', { mfeAfterActualExitPct: 30, maeAfterActualExitPct: -1 });
  const modest = counterfactual('m1', { mfeAfterActualExitPct: 5, maeAfterActualExitPct: -1 });
  const report = buildExitLearningResearch({ counterfactualExits: [premature, modest] });
  const p1 = report.exitPaths.find(p => p.id === 'p1') as ExitPathStudy;
  const m1 = report.exitPaths.find(p => p.id === 'm1') as ExitPathStudy;
  assert.equal(p1.runnerCandidate, true);
  assert.equal(m1.runnerCandidate, false);
  assert.equal(p1.partialExitCandidate, true);
});

test('time-stop candidates are flagged for time-based exits that left money behind', () => {
  const timeExit = counterfactual('t1', { actualExitReason: 'TIME_STOP', mfeAfterActualExitPct: 12, maeAfterActualExitPct: -1 });
  const targetExit = counterfactual('ta1', { actualExitReason: 'TARGET', mfeAfterActualExitPct: 6, maeAfterActualExitPct: -1 });
  const report = buildExitLearningResearch({ counterfactualExits: [timeExit, targetExit] });
  const t1 = report.exitPaths.find(p => p.id === 't1') as ExitPathStudy;
  const ta1 = report.exitPaths.find(p => p.id === 'ta1') as ExitPathStudy;
  assert.equal(t1.timeStopCandidate, true);
  assert.equal(ta1.timeStopCandidate, false);
});

test('research never changes live exits and falls back to defensive mode', () => {
  const report = buildExitLearningResearch({
    counterfactualExits: [counterfactual('p1', { mfeAfterActualExitPct: 20 })],
    replays: [replay('1')],
    trustedOutcomes: [outcome('o1')]
  });
  assert.equal(report.mayChangeExits, false);
  assert.equal(report.exitChangeRequiresExplicitApproval, true);
  assert.equal(report.wouldChangeLiveExits, false);
  assert.equal(report.fallbackMode, 'NORMAL_DEFENSIVE');
  assert.equal(report.researchOnly, true);
  assert.equal(report.version, EXIT_LEARNING_VERSION);
});

test('hypotheses are grouped by strategy and ordered by premature-exit rate', () => {
  const a = counterfactual('a1', { strategyVersion: 'ORB_BREAKOUT_V1', mfeAfterActualExitPct: 18, maeAfterActualExitPct: -9 });
  const a2 = counterfactual('a2', { strategyVersion: 'ORB_BREAKOUT_V1', mfeAfterActualExitPct: 1, maeAfterActualExitPct: -2 });
  const b = counterfactual('b1', { strategyVersion: 'VWAP_PULLBACK_V1', mfeAfterActualExitPct: 12, maeAfterActualExitPct: -1 });
  const report = buildExitLearningResearch({ counterfactualExits: [b, a, a2] });
  const names = report.hypotheses.map(h => h.strategyVersion);
  // VWAP has 1/1 premature (100%) vs ORB 1/2 (50%); higher premature rate first.
  assert.deepEqual(names, ['VWAP_PULLBACK_V1', 'ORB_BREAKOUT_V1']);
  const orb = report.hypotheses.find(h => h.strategyVersion === 'ORB_BREAKOUT_V1');
  assert.equal(orb?.sampleSize, 2);
  assert.equal(orb?.prematureExits, 1);
});

test('incomplete (observing) counterfactuals are excluded from research', () => {
  const observing = counterfactual('obs1', { status: 'OBSERVING', mfeAfterActualExitPct: 25 });
  const completed = counterfactual('done1', { mfeAfterActualExitPct: 25 });
  const report = buildExitLearningResearch({ counterfactualExits: [observing, completed] });
  assert.equal(report.exitPaths.length, 1);
  assert.equal(report.exitPaths[0].id, 'done1');
});

test('untrusted outcomes are excluded from learning eligibility', () => {
  const exits = [counterfactual('p1', { mfeAfterActualExitPct: 20 })];
  const untrusted = outcome('x', { tradingMode: 'SHADOW', executionQuality: 'ESTIMATED', quoteSource: 'SHADOW_SIMULATED', isExecutionVerified: false, brokerOrderId: undefined, brokerExitId: undefined });
  const report = buildExitLearningResearch({ counterfactualExits: exits, trustedOutcomes: [untrusted] });
  assert.equal(report.hypotheses[0].sampleSize, 1);
});
