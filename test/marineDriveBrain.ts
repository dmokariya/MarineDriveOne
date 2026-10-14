import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import {
  BRAIN_FORBIDDEN,
  BRAIN_MIN_DEMOTE_N,
  BRAIN_MIN_PROBATION_N,
  BRAIN_MIN_PROMOTE_N,
  MD_BRAIN_VERSION,
  admitBrainEvidence,
  applyBrainAllocation,
  brainBlocksAutoTrader,
  evaluateBrain,
  explainBrainEvent,
  nextTransitionConditions,
  type BrainLifecycleState
} from '../src/utils/marineDriveBrain.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 8, 22, 12, 0, 0);

let seq = 0;
function outcome(overrides: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  seq += 1;
  const net = overrides.netPnlUSD ?? 10;
  return {
    id: overrides.id ?? `T${seq}`,
    strategyVersion: overrides.strategyVersion ?? 'S',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100,
    exitPrice: net > 0 ? 101 : 99,
    quantity: 1,
    grossPnlUSD: net,
    netPnlUSD: net,
    rMultiple: net / 250,
    costsUSD: 0,
    result: net > 0 ? 'WIN' : net < 0 ? 'LOSS' : 'BREAKEVEN',
    timestampMs: overrides.timestampMs ?? NOW,
    tradingMode: 'SHADOW',
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    ...overrides
  } as EmpiricalTradeOutcome;
}

function spread(n: number, pnl: number, strategy = 'S'): EmpiricalTradeOutcome[] {
  return Array.from({ length: n }, (_, i) => outcome({
    strategyVersion: strategy,
    netPnlUSD: pnl,
    timestampMs: NOW - i * DAY
  }));
}

function run(
  outcomes: EmpiricalTradeOutcome[],
  previous: Record<string, BrainLifecycleState> = {},
  extra: Partial<Parameters<typeof evaluateBrain>[0]> = {}
) {
  return evaluateBrain({
    outcomes,
    previous,
    humanDisabled: [],
    strategyVersions: ['S'],
    nowMs: NOW,
    integrityOk: true,
    ...extra
  });
}

function trustedOutcome(overrides: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  const t = NOW - 1000;
  return {
    id: 'trusted_1',
    strategyVersion: 'S',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100.1,
    exitPrice: 101,
    quantity: 1,
    grossPnlUSD: 9,
    netPnlUSD: 8,
    rMultiple: 0.8,
    costsUSD: 1,
    result: 'WIN',
    timestampMs: NOW,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: NOW - 60000,
      instrumentToken: 1,
      exitInstrumentToken: 1,
      lotSizeAtEntry: 1,
      bidPriceAtEntry: 100,
      askPriceAtEntry: 100.1,
      bidPriceAtExit: 101,
      askPriceAtExit: 101.1,
      executableDepthAtEntry: 10,
      executableDepthAtExit: 10,
      entryQuoteTimestampMs: NOW - 60000,
      exitQuoteTimestampMs: t
    },
    ...overrides
  } as EmpiricalTradeOutcome;
}

test('insufficient evidence causes NO promotion/demotion', () => {
  const result = run(spread(4, 10), { S: 'EXPLORING' });
  assert.equal(result.statuses.S, 'EXPLORING');
  const promoted = run(spread(4, 10), { S: 'PROBATION' });
  assert.equal(promoted.statuses.S, 'PROBATION');
});

test('a short losing streak does not demote a promoted strategy', () => {
  const result = run(spread(4, -10), { S: 'PROMOTED' });
  assert.equal(result.statuses.S, 'PROMOTED');
  assert.ok(result.evaluations[0].evidence.trades < BRAIN_MIN_DEMOTE_N);
});

test('positive forward evidence can promote', () => {
  const result = run(spread(BRAIN_MIN_PROMOTE_N, 10), { S: 'PROBATION' });
  assert.equal(result.statuses.S, 'PROMOTED');
  assert.equal(result.evaluations[0].action, 'PROMOTE');
  assert.equal(result.brainVersion, MD_BRAIN_VERSION);
});

test('N>=20 enters probation from exploring', () => {
  const result = run(spread(BRAIN_MIN_PROBATION_N, 1), { S: 'EXPLORING' });
  assert.equal(result.statuses.S, 'PROBATION');
  assert.equal(result.evaluations[0].action, 'ENTER_PROBATION');
});

test('a deteriorating promoted strategy is reduced then can be demoted', () => {
  const baseline = Array.from({ length: 15 }, (_, i) => outcome({ netPnlUSD: 100, timestampMs: NOW - (i + 10) * DAY }));
  const recent = Array.from({ length: 8 }, (_, i) => outcome({ netPnlUSD: -100, timestampMs: NOW - i * DAY }));
  const result = run([...recent, ...baseline], { S: 'PROMOTED' });
  assert.equal(result.statuses.S, 'DETERIORATING');
  assert.equal(result.evaluations[0].allocation, 0.7);
});

test('persistent negative evidence can demote', () => {
  const result = run(spread(BRAIN_MIN_DEMOTE_N, -10), { S: 'PROBATION' });
  assert.equal(result.statuses.S, 'DEMOTED');
  assert.equal(result.evaluations[0].action, 'DEMOTE');
});

test('recovered strategy returns through probation, not a skip to promoted', () => {
  const oldLosses = Array.from({ length: 20 }, (_, i) => outcome({ netPnlUSD: -10, timestampMs: NOW - (i + 10) * DAY }));
  const recentWins = Array.from({ length: 10 }, (_, i) => outcome({ netPnlUSD: 20, timestampMs: NOW - i * DAY }));
  const result = run([...recentWins, ...oldLosses], { S: 'DEMOTED' });
  assert.equal(result.statuses.S, 'PROBATION');
  assert.equal(result.evaluations[0].action, 'RECOVERED');
});

test('corrupt evidence cannot influence Brain', () => {
  const result = run(spread(BRAIN_MIN_PROMOTE_N, 10), { S: 'PROBATION' }, { integrityOk: false });
  assert.equal(result.statuses.S, 'PROBATION');
  assert.equal(result.health, 'PAUSED');
  assert.equal(result.events[0].kind, 'LEARNING_BLOCKED');
});

test('only trusted evidence is admitted; duplicates and foreign rows fail closed', () => {
  const trusted = trustedOutcome({ id: 'OK' });
  const admitted = admitBrainEvidence([trusted]);
  assert.equal(admitted.outcomes.length, 1);
  assert.equal(admitted.integrityOk, true);

  const dup = admitBrainEvidence([trusted, trustedOutcome({ id: 'OK' })]);
  assert.equal(dup.outcomes.length, 1);
  assert.equal(dup.corruptedExcluded, 1);
  assert.equal(dup.integrityOk, false);

  const untrusted = admitBrainEvidence([trustedOutcome({ id: 'U', quoteSource: 'ESTIMATED_TICK' })]);
  assert.equal(untrusted.outcomes.length, 0);
  assert.equal(untrusted.excludedOutcomes, 1);

  const foreign = admitBrainEvidence([{ ...trustedOutcome({ id: 'F' }), appName: 'GOLDENGATE', market: 'INDIA_EQUITY' } as any]);
  assert.equal(foreign.outcomes.length, 0);
  assert.equal(foreign.foreignExcluded, 1);

  // A present-but-wrong app OR market must be foreign on its own (the old
  // `app && market && (...)` check let single-field foreign rows through).
  const foreignMarketOnly = admitBrainEvidence([{ ...trustedOutcome({ id: 'FM' }), market: 'INDIA' } as any]);
  assert.equal(foreignMarketOnly.outcomes.length, 0);
  assert.equal(foreignMarketOnly.foreignExcluded, 1);
  const foreignAppOnly = admitBrainEvidence([{ ...trustedOutcome({ id: 'FA' }), appName: 'GOLDENGATE' } as any]);
  assert.equal(foreignAppOnly.outcomes.length, 0);
  assert.equal(foreignAppOnly.foreignExcluded, 1);
  // Empty-string stamps are treated as absent, not foreign.
  const blank = admitBrainEvidence([{ ...trustedOutcome({ id: 'BL' }), appName: '', market: '' } as any]);
  assert.equal(blank.outcomes.length, 1);
  assert.equal(blank.foreignExcluded, 0);
});

test('Paper still generates DEMOTED strategies; AutoTrader does not', () => {
  assert.equal(brainBlocksAutoTrader('DEMOTED'), true);
  assert.equal(brainBlocksAutoTrader('PROMOTED'), false);
  assert.equal(brainBlocksAutoTrader('EXPLORING'), false);
});

test('allocation prefers promoted and never zeros exploring', () => {
  const weights = applyBrainAllocation({ A: 1, B: 1 }, { A: 'PROMOTED', B: 'EXPLORING' });
  assert.ok(weights.A > weights.B);
  assert.ok(weights.B > 0);
});

test('displayed next-transition conditions match the transition engine', () => {
  const result = run(spread(4, 10), { S: 'EXPLORING' });
  const row = result.evaluations[0];
  assert.deepEqual(row.next, nextTransitionConditions('EXPLORING', row.evidence));
  assert.equal(row.next[0].to, 'PROBATION');
  assert.equal(row.next[0].satisfied, false);
});

test('UI explanation is derived from the canonical record', () => {
  const result = run(spread(BRAIN_MIN_PROMOTE_N, 10), { S: 'PROBATION' });
  const event = result.events[0];
  assert.equal(explainBrainEvent(event), `${event.decision} — ${event.reason}`);
  assert.ok(event.reason.includes('PROBATION → PROMOTED'));
});

test('autonomous Brain cannot enable LIVE or weaken safety', () => {
  const result = run([]);
  assert.equal(result.liveAutonomous, false);
  assert.equal(BRAIN_FORBIDDEN.enableLive, false);
  assert.equal(BRAIN_FORBIDDEN.weakenRisk, false);
  assert.equal(BRAIN_FORBIDDEN.weakenIntegrityGates, false);
  assert.equal(BRAIN_FORBIDDEN.disableStrategies, false);
});

test('human DISABLED cannot be changed by Brain', () => {
  const result = run(spread(BRAIN_MIN_PROMOTE_N, 10), { S: 'DISABLED' }, { humanDisabled: ['S'] });
  assert.equal(result.statuses.S, 'DISABLED');
});
