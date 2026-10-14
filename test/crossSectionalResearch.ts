import assert from 'node:assert/strict';
import {
  attachCrossSectionalOutcomes,
  buildCrossSectionalBrainObservation,
  buildCrossSectionalPersistedContext,
  buildCrossSectionalPriority,
  buildCrossSectionalSnapshot,
  crossSectionalPriorityNudge,
  directionalRelativeStrength,
  evaluateCrossSectionalCohorts,
  evaluateCrossSectionalOos,
  evaluatePersistedCrossSectional,
  CROSS_SECTIONAL_PRIORITY_MAX,
  type CrossSectionalObservation,
  type CrossSectionalOutcome,
  type CrossSectionalOosRow,
  type CrossSectionalPersistedContext
} from '../src/utils/crossSectionalResearch.js';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation.js';
import { splitByTime } from '../src/utils/evidenceWalkForward.js';
import { hydrateEmpiricalOutcomesFromDurableSource, type EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import type { LiveTradeSignal } from '../src/types.js';

const WINDOW_MS = 60_000;

function obs(partial: Partial<CrossSectionalObservation> & { candidateId: string; symbol: string }): CrossSectionalObservation {
  return {
    side: 'LONG',
    capturedAtMs: 1_000_000,
    ...partial
  };
}

function testPointInTimeRankingWithinWindow() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1.0 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 3.0 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 2.0 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  const byId = Object.fromEntries(snapshot.entries.map((e) => [e.candidateId, e]));
  assert.equal(byId.b.rank, 1, 'highest abnormal volume ranks first');
  assert.equal(byId.c.rank, 2);
  assert.equal(byId.a.rank, 3);
  assert.equal(byId.b.cohort, 'TOP_DECILE', 'top of a 3-name window is top decile');
  assert.ok(byId.b.percentile !== null && byId.b.percentile >= 0.9);
  assert.equal(snapshot.ranked, 3);
  assert.equal(snapshot.unranked, 0);
}

function testDeterministicRankingAndTieBreak() {
  const build = () => buildCrossSectionalSnapshot([
    obs({ candidateId: 'z', symbol: 'ZZZ', rvol: 2.0 }),
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 2.0 }),
    obs({ candidateId: 'm', symbol: 'MMM', rvol: 1.0 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  const s1 = build();
  const s2 = build();
  assert.equal(JSON.stringify(s1.entries), JSON.stringify(s2.entries), 'ranking is deterministic');
  const tie = s1.entries
    .filter((e) => e.composite === s1.entries[0].composite)
    .sort((a, b) => (a.rank as number) - (b.rank as number))
    .map((e) => e.symbol);
  assert.deepEqual(tie, ['AAA', 'ZZZ'], 'equal composite ties break by symbol ascending');
}

function testNoFutureInputsAndNoLookaheadAcrossWindows() {
  const early = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', capturedAtMs: 1_000_000, rvol: 1.0 }),
    obs({ candidateId: 'b', symbol: 'BBB', capturedAtMs: 1_000_000, rvol: 3.0 }),
    obs({ candidateId: 'c', symbol: 'CCC', capturedAtMs: 1_000_000, rvol: 2.0 })
  ], { windowMs: WINDOW_MS, asOfMs: 5_000_000, minWindowSize: 3 });

  const withLaterWindow = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', capturedAtMs: 1_000_000, rvol: 1.0 }),
    obs({ candidateId: 'b', symbol: 'BBB', capturedAtMs: 1_000_000, rvol: 3.0 }),
    obs({ candidateId: 'c', symbol: 'CCC', capturedAtMs: 1_000_000, rvol: 2.0 }),
    obs({ candidateId: 'x', symbol: 'XXX', capturedAtMs: 4_000_000, rvol: 99 }),
    obs({ candidateId: 'y', symbol: 'YYY', capturedAtMs: 4_000_000, rvol: 98 }),
    obs({ candidateId: 'w', symbol: 'WWW', capturedAtMs: 4_000_000, rvol: 97 })
  ], { windowMs: WINDOW_MS, asOfMs: 5_000_000, minWindowSize: 3 });

  const earlyRanks = Object.fromEntries(early.entries.map((e) => [e.candidateId, e.rank]));
  const laterRanks = Object.fromEntries(
    withLaterWindow.entries.filter((e) => e.capturedAtMs === 1_000_000).map((e) => [e.candidateId, e.rank])
  );
  assert.deepEqual(earlyRanks, laterRanks, 'later-window peers cannot change an earlier window rank');

  const future = buildCrossSectionalSnapshot([
    obs({ candidateId: 'now', symbol: 'AAA', capturedAtMs: 1_000_000, rvol: 1.0 }),
    obs({ candidateId: 'future', symbol: 'FUT', capturedAtMs: 9_000_000, rvol: 5.0 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });
  assert.equal(future.rejectedFutureInputs, 1, 'future-dated observation is refused');
  assert.equal(future.entries.some((e) => e.candidateId === 'future'), false);
}

function testMissingBenchmarkHandledHonestly() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1.0 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 3.0 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 2.0 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  assert.ok(snapshot.unavailableDimensions.includes('relativeStrength'), 'missing benchmark is marked unavailable');
  assert.ok(snapshot.unavailableDimensions.includes('liquidity'));
  for (const entry of snapshot.entries) {
    assert.equal(entry.components.relativeStrength.raw, null);
    assert.equal(entry.components.relativeStrength.normalized, null);
  }
}

function testRelativeCalculationsCorrect() {
  assert.equal(directionalRelativeStrength(2, 'LONG'), 2);
  assert.equal(directionalRelativeStrength(2, 'SHORT'), -2, 'short flips relative strength sign');
  assert.equal(directionalRelativeStrength(undefined, 'LONG'), null);

  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'long', symbol: 'AAA', benchmarkRelativeReturnPct: 2, rvol: 1 }),
    obs({ candidateId: 'short', symbol: 'BBB', side: 'SHORT', benchmarkRelativeReturnPct: 2, rvol: 1 }),
    obs({ candidateId: 'flat', symbol: 'CCC', benchmarkRelativeReturnPct: 0, rvol: 1 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  const byId = Object.fromEntries(snapshot.entries.map((e) => [e.candidateId, e]));
  assert.ok((byId.long.components.relativeStrength.normalized as number) > (byId.short.components.relativeStrength.normalized as number));
  assert.equal(byId.long.rank, 1, 'strong long ranks above weak short');
}

function testCohortsDistinguishableAndFrozen() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', capturedAtMs: 1_000_000, rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', capturedAtMs: 1_000_000, rvol: 9 }),
    obs({ candidateId: 'c', symbol: 'CCC', capturedAtMs: 1_000_000, rvol: 2 }),
    obs({ candidateId: 'd', symbol: 'DDD', capturedAtMs: 1_000_000, rvol: 3 }),
    obs({ candidateId: 'e', symbol: 'EEE', capturedAtMs: 1_000_000, rvol: 4 }),
    obs({ candidateId: 'f', symbol: 'FFF', capturedAtMs: 1_000_000, rvol: 5 }),
    obs({ candidateId: 'g', symbol: 'GGG', capturedAtMs: 1_000_000, rvol: 6 }),
    obs({ candidateId: 'h', symbol: 'HHH', capturedAtMs: 1_000_000, rvol: 7 }),
    obs({ candidateId: 'i', symbol: 'III', capturedAtMs: 1_000_000, rvol: 8 }),
    obs({ candidateId: 'j', symbol: 'JJJ', capturedAtMs: 1_000_000 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  assert.equal(Object.isFrozen(snapshot), true);
  const cohorts = new Set(snapshot.entries.map((e) => e.cohort));
  assert.ok(cohorts.has('TOP_DECILE'));
  assert.ok(cohorts.has('BOTTOM_DECILE'));
  assert.ok(cohorts.has('MIDDLE'));
  assert.ok(cohorts.has('UNRANKED'), 'a candidate with no features is unranked, never fabricated');

  const before = JSON.stringify(snapshot.entries);
  const outcomes: Record<string, CrossSectionalOutcome> = {
    b: { kind: 'TRUSTED', netPnlUSD: 100, pctReturn: 10, result: 'WIN', rMultiple: 2, capitalUSD: 1000, holdingMins: 30 }
  };
  attachCrossSectionalOutcomes(snapshot, outcomes);
  assert.equal(JSON.stringify(snapshot.entries), before, 'attaching outcomes cannot alter frozen ranks');
  assert.equal(snapshot.mayAlterTrading, false);
  assert.equal(snapshot.researchOnly, true);
}

function testTinyWindowStaysUnranked() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 2 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 3 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 5 });
  assert.equal(snapshot.ranked, 0);
  assert.equal(snapshot.unranked, 3);
  assert.ok(snapshot.entries.every((e) => e.cohort === 'UNRANKED'));
}

function testTrustedAndCounterfactualNeverConflated() {
  const observations: CrossSectionalObservation[] = [];
  for (let i = 0; i < 200; i++) {
    observations.push(obs({ candidateId: `c${i}`, symbol: `S${String(i).padStart(3, '0')}`, capturedAtMs: 1_000_000, rvol: i + 1 }));
  }
  const snapshot = buildCrossSectionalSnapshot(observations, { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  const trustedOutcomes: Record<string, CrossSectionalOutcome> = {};
  const counterfactualOutcomes: Record<string, CrossSectionalOutcome> = {};
  for (let i = 0; i < 200; i++) {
    // highest rvol -> positive pct, lowest rvol -> negative pct
    const pct = i >= 180 ? 5 : i < 20 ? -5 : 0;
    const isWin = i >= 180;
    trustedOutcomes[`c${i}`] = {
      kind: 'TRUSTED',
      pctReturn: pct,
      netPnlUSD: pct,
      result: isWin ? 'WIN' : 'LOSS',
      rMultiple: isWin ? 1 : -1,
      capitalUSD: 1000,
      holdingMins: 60
    };
    counterfactualOutcomes[`c${i}`] = {
      kind: 'COUNTERFACTUAL',
      pctReturn: pct,
      result: isWin ? 'WOULD_HAVE_WON' : 'WOULD_HAVE_LOST'
    };
  }

  const trustedRows = attachCrossSectionalOutcomes(snapshot, trustedOutcomes);
  const cfRows = attachCrossSectionalOutcomes(snapshot, counterfactualOutcomes);

  const trusted = evaluateCrossSectionalCohorts({ label: 'trusted', evidenceClass: 'TRUSTED', snapshot, results: trustedRows });
  const counterfactual = evaluateCrossSectionalCohorts({ label: 'rejected', evidenceClass: 'COUNTERFACTUAL', snapshot, results: cfRows });

  assert.equal(trusted.edgeVerdict, 'SUPPORTED', 'top decile beats bottom decile when signal is genuinely present');
  assert.equal(counterfactual.evidenceClass, 'COUNTERFACTUAL');
  assert.equal(trusted.evidenceClass, 'TRUSTED');

  const cfQualified = counterfactual.groups.find((g) => g.cohort === 'QUALIFIED');
  assert.ok(cfQualified);
  assert.equal(cfQualified.expectancyUSD, null, 'counterfactual must never fabricate a USD expectancy');
  assert.ok(cfQualified.unavailableMetrics.includes('expectancyUSD'));

  const trustedQualified = trusted.groups.find((g) => g.cohort === 'QUALIFIED');
  assert.ok(trustedQualified && trustedQualified.expectancyUSD !== null);
}

function testResearchOutputsCannotChangeLiveSelection() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 2 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 3 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });
  const rows = attachCrossSectionalOutcomes(snapshot, { b: { kind: 'TRUSTED', netPnlUSD: 5, result: 'WIN' } });
  const section = evaluateCrossSectionalCohorts({ label: 'trusted', evidenceClass: 'TRUSTED', snapshot, results: rows });
  assert.equal(section.mayAlterTrading, false);
  assert.equal(section.researchOnly, true);

  const brainObs = buildCrossSectionalBrainObservation({ trusted: section, counterfactual: null });
  assert.equal(brainObs.mayAlterTrading, false);
  assert.equal(brainObs.advisoryOnly, true);
  assert.equal(brainObs.researchOnly, true);
  assert.equal(brainObs.counterfactualVerdict, 'NO_DATA');
}

function testPersistedContextFreezesRankAndMissingDimensions() {
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 3 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 2 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });
  const entry = snapshot.entries.find((e) => e.candidateId === 'b') as (typeof snapshot.entries)[number];
  const context = buildCrossSectionalPersistedContext(entry, snapshot);
  assert.equal(context.rank, 1);
  assert.equal(context.cohort, 'TOP_DECILE');
  assert.equal(context.peerCount, 3);
  assert.ok(context.missingDimensions.includes('relativeStrength'), 'absent benchmark is recorded as missing, not guessed');
  assert.ok(context.missingDimensions.includes('liquidity'));

  const section = evaluatePersistedCrossSectional({
    label: 'trusted',
    evidenceClass: 'TRUSTED',
    rows: [{ context, outcome: { kind: 'TRUSTED', rMultiple: 2, netPnlUSD: 10, result: 'WIN' } }]
  });
  assert.equal(section.ranked, 1);
  assert.equal(section.groups.find((g) => g.cohort === 'TOP_DECILE')?.n, 1);
}

function testFrozenRankNotRerankedByLaterPeers() {
  // A persisted context with rank=1 stays TOP even though its current-looking
  // features are weak; the store must trust what was frozen at decision time.
  const frozen: CrossSectionalPersistedContext = {
    version: 'CROSS_SECTIONAL_RESEARCH_V1',
    candidateId: 'legacy-strong',
    symbol: 'AAA',
    capturedAtMs: 1_000_000,
    windowStartMs: 960_000,
    peerCount: 40,
    composite: 0.9,
    rank: 1,
    percentile: 1,
    decile: 10,
    cohort: 'TOP_DECILE',
    components: {} as CrossSectionalPersistedContext['components'],
    availableComponents: [],
    missingDimensions: ['relativeStrength'],
    side: 'LONG'
  };
  const section = evaluatePersistedCrossSectional({
    label: 'trusted',
    evidenceClass: 'TRUSTED',
    rows: [{ context: frozen, outcome: { kind: 'TRUSTED', rMultiple: -1, netPnlUSD: -5, result: 'LOSS' } }]
  });
  assert.equal(section.groups.find((g) => g.cohort === 'TOP_DECILE')?.n, 1, 'frozen rank is used verbatim');
}

function buildOosRows(opts: {
  trainTop: number; trainBottom: number; testTop: number; testBottom: number;
  trainTopR: number; trainBottomR: number; testTopR: number; testBottomR: number;
}): CrossSectionalOosRow[] {
  const rows: CrossSectionalOosRow[] = [];
  const push = (startMs: number, cohort: 'TOP_DECILE' | 'BOTTOM_DECILE', n: number, metric: number) => {
    for (let i = 0; i < n; i++) rows.push({ capturedAtMs: startMs + i * 1000, cohort, metric });
  };
  push(1_000_000, 'TOP_DECILE', opts.trainTop, opts.trainTopR);
  push(1_000_000, 'BOTTOM_DECILE', opts.trainBottom, opts.trainBottomR);
  push(9_000_000, 'TOP_DECILE', opts.testTop, opts.testTopR);
  push(9_000_000, 'BOTTOM_DECILE', opts.testBottom, opts.testBottomR);
  return rows;
}

function testOosQualificationStates() {
  const insufficient = evaluateCrossSectionalOos(
    buildOosRows({ trainTop: 5, trainBottom: 5, testTop: 5, testBottom: 5, trainTopR: 2, trainBottomR: -2, testTopR: 2, testBottomR: -2 }),
    { trainFraction: 0.5 }
  );
  assert.equal(insufficient.verdict, 'INSUFFICIENT');

  const weak = evaluateCrossSectionalOos(
    buildOosRows({ trainTop: 22, trainBottom: 22, testTop: 9, testBottom: 9, trainTopR: 2, trainBottomR: -2, testTopR: 2, testBottomR: -2 }),
    { trainFraction: 0.71 }
  );
  assert.equal(weak.verdict, 'WEAK', 'in-sample separation alone is not OOS proof');

  const supported = evaluateCrossSectionalOos(
    buildOosRows({ trainTop: 30, trainBottom: 30, testTop: 30, testBottom: 30, trainTopR: 2, trainBottomR: -2, testTopR: 2, testBottomR: -2 }),
    { trainFraction: 0.5 }
  );
  assert.equal(supported.verdict, 'SUPPORTED_OOS');

  const reversed = evaluateCrossSectionalOos(
    buildOosRows({ trainTop: 30, trainBottom: 30, testTop: 30, testBottom: 30, trainTopR: 2, trainBottomR: -2, testTopR: -2, testBottomR: 2 }),
    { trainFraction: 0.5 }
  );
  assert.equal(reversed.verdict, 'NOT_SUPPORTED', 'a test-split reversal removes the preference');

  const onlyInSample = evaluateCrossSectionalOos(
    buildOosRows({ trainTop: 30, trainBottom: 30, testTop: 2, testBottom: 2, trainTopR: 2, trainBottomR: -2, testTopR: 2, testBottomR: -2 }),
    { trainFraction: 0.9 }
  );
  assert.equal(onlyInSample.verdict, 'WEAK');
}

function testPriorityGateAndBounds() {
  assert.equal(crossSectionalPriorityNudge(1), CROSS_SECTIONAL_PRIORITY_MAX);
  assert.equal(crossSectionalPriorityNudge(0), -CROSS_SECTIONAL_PRIORITY_MAX);
  assert.equal(crossSectionalPriorityNudge(0.5), 0);
  assert.equal(crossSectionalPriorityNudge(null), 0);

  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 3 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 2 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });

  assert.equal(buildCrossSectionalPriority(snapshot, 'INSUFFICIENT').size, 0);
  assert.equal(buildCrossSectionalPriority(snapshot, 'WEAK').size, 0);
  assert.equal(buildCrossSectionalPriority(snapshot, 'NOT_SUPPORTED').size, 0);
  const supported = buildCrossSectionalPriority(snapshot, 'SUPPORTED_OOS');
  assert.ok(supported.size > 0);
  for (const value of supported.values()) {
    assert.ok(Math.abs(value) <= CROSS_SECTIONAL_PRIORITY_MAX, 'priority nudge is bounded');
  }
}

function signal(symbol: string, goldenGateScore = 50): LiveTradeSignal {
  return {
    id: symbol,
    symbol,
    category: 'EQUITY_INTRADAY',
    assetName: symbol,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 105,
    stopLossPrice: 98,
    winProbabilityPct: 50,
    riskRewardRatio: 1,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ALPACA_LIVE',
    status: 'ACTIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 100,
    underlyingSymbol: symbol,
    goldenGateScore,
    netExpectedValueUSD: 100,
    expectedTimeHorizon: '15m',
    likelihoodCalculation: { expectedValueUSD: 100 } as never,
    zerodhaPayload: { tradingsymbol: symbol, exchange: 'NSE', transaction_type: 'BUY', quantity: 1, order_type: 'LIMIT', product: 'MIS', price: 100 },
    marketRegime: 'BULLISH_TREND',
    strategyVersion: 'ORB_BREAKOUT_V1'
  } as unknown as LiveTradeSignal;
}

function testRankingInfluenceIsOosGatedAndBounded() {
  const bbb = signal('BBB');
  const aaa = signal('AAA');
  const priority = new Map([['BBB', 3], ['AAA', -3]]);

  const inSample = rankAutoTraderCandidates([bbb, aaa], 'SHADOW', 2, { crossSectionalVerdict: 'INSUFFICIENT', crossSectionalPriority: priority });
  assert.deepEqual(inSample.map((s) => s.symbol), ['AAA', 'BBB'], 'INSUFFICIENT leaves order unchanged');

  const weak = rankAutoTraderCandidates([bbb, aaa], 'SHADOW', 2, { crossSectionalVerdict: 'WEAK', crossSectionalPriority: priority });
  assert.deepEqual(weak.map((s) => s.symbol), ['AAA', 'BBB'], 'WEAK leaves order unchanged');

  const supported = rankAutoTraderCandidates([bbb, aaa], 'SHADOW', 2, { crossSectionalVerdict: 'SUPPORTED_OOS', crossSectionalPriority: priority });
  assert.deepEqual(supported.map((s) => s.symbol), ['BBB', 'AAA'], 'only SUPPORTED_OOS reorders candidates');

  const live = rankAutoTraderCandidates([bbb, aaa], 'LIVE', 2, { crossSectionalVerdict: 'SUPPORTED_OOS', crossSectionalPriority: priority });
  assert.deepEqual(live.map((s) => s.symbol), ['AAA', 'BBB'], 'LIVE ranking is untouched by cross-sectional priority');

  // A high rank cannot create a trade: output is always a subset of the input.
  const subset = rankAutoTraderCandidates([bbb], 'SHADOW', 5, { crossSectionalVerdict: 'SUPPORTED_OOS', crossSectionalPriority: priority });
  assert.deepEqual(subset.map((s) => s.symbol), ['BBB']);
}

function testSplitByTimeDiscipline() {
  const rows = [{ t: 3 }, { t: 1 }, { t: 2 }, { t: 4 }];
  const split = splitByTime(rows, { trainFraction: 0.5, timeOf: (r) => r.t });
  assert.deepEqual(split.train.map((r) => r.t), [1, 2]);
  assert.deepEqual(split.test.map((r) => r.t), [3, 4]);
}

function testTiedValuesUseAverageRank() {
  // Three peers share a value and one differs. The tied peers must share a
  // mid-rank (2/3), NOT collapse onto the extreme (1.0) as the old unique-index
  // normalizer did. That collapse mislabeled a tie-cluster as the top decile.
  const snapshot = buildCrossSectionalSnapshot([
    obs({ candidateId: 'a', symbol: 'AAA', rvol: 1 }),
    obs({ candidateId: 'b', symbol: 'BBB', rvol: 2 }),
    obs({ candidateId: 'c', symbol: 'CCC', rvol: 2 }),
    obs({ candidateId: 'd', symbol: 'DDD', rvol: 2 })
  ], { windowMs: WINDOW_MS, asOfMs: 2_000_000, minWindowSize: 3 });
  const byId = Object.fromEntries(snapshot.entries.map((e) => [e.candidateId, e]));
  assert.equal(byId.a.components.abnormalVolume.normalized, 0);
  for (const id of ['b', 'c', 'd']) {
    assert.equal(byId[id].components.abnormalVolume.normalized, 0.6667, `${id} ties share a mid-rank`);
  }
}

function trustedEquityOutcome(i: number, strategyVersion: string) {
  const now = Date.now();
  return {
    id: `eq-${strategyVersion}-${i}`, strategyVersion, symbol: 'AAPL', category: 'EQUITY_INTRADAY',
    underlying: 'AAPL', instrumentType: 'EQUITY', optionType: 'NA', positionSide: 'LONG', expiryClass: 'NA',
    marketRegime: 'BULLISH_TREND', timeBucket: 'OPENING_ORB',
    entryPrice: 100.1, exitPrice: 101, quantity: 1, grossPnlUSD: 9, netPnlUSD: 8, rMultiple: 0.8,
    costsUSD: 1, result: 'WIN', timestampMs: now, tradingMode: 'SHADOW', isExecutionVerified: 1,
    quoteSource: 'ALPACA_LIVE', depthAvailable: 1, executionQuality: 'VERIFIED_SHADOW', origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY', openedAtMs: now - 60000, instrumentToken: 1, exitInstrumentToken: 1, lotSizeAtEntry: 1,
      bidPriceAtEntry: 100, askPriceAtEntry: 100.1, bidPriceAtExit: 101, askPriceAtExit: 101.1,
      executableDepthAtEntry: 10, executableDepthAtExit: 10,
      entryQuoteTimestampMs: now - 60000, exitQuoteTimestampMs: now
    }
  } as unknown as EmpiricalTradeOutcome;
}

function testEquityEvidenceContextAdjustsRanking() {
  // The evidence lookup must use EQUITY/NA/NA for equity signals (mirroring how
  // outcomes are stamped). With the old hardcoded OPTION context, equity evidence
  // could never match and the boost silently never fired.
  hydrateEmpiricalOutcomesFromDurableSource(
    Array.from({ length: 30 }, (_, i) => trustedEquityOutcome(i, 'ORB_BREAKOUT_V1'))
  );
  const boosted = { ...signal('ZZZ'), underlyingSymbol: 'AAPL' }; // ORB_BREAKOUT_V1, has trusted equity evidence
  const control = { ...signal('AAA'), strategyVersion: 'VWAP_PULLBACK_V1', underlyingSymbol: 'AAPL' }; // no evidence
  const ranked = rankAutoTraderCandidates([control, boosted], 'SHADOW', 2);
  assert.equal(ranked[0].symbol, 'ZZZ', 'equity with trusted evidence outranks an equal-score strategy without it');
  assert.deepEqual(ranked.map((s) => s.symbol), ['ZZZ', 'AAA']);
}

testPointInTimeRankingWithinWindow();
testDeterministicRankingAndTieBreak();
testNoFutureInputsAndNoLookaheadAcrossWindows();
testMissingBenchmarkHandledHonestly();
testRelativeCalculationsCorrect();
testCohortsDistinguishableAndFrozen();
testTinyWindowStaysUnranked();
testTrustedAndCounterfactualNeverConflated();
testResearchOutputsCannotChangeLiveSelection();
testPersistedContextFreezesRankAndMissingDimensions();
testFrozenRankNotRerankedByLaterPeers();
testOosQualificationStates();
testPriorityGateAndBounds();
testRankingInfluenceIsOosGatedAndBounded();
testSplitByTimeDiscipline();
testTiedValuesUseAverageRank();
testEquityEvidenceContextAdjustsRanking();

console.log('crossSectionalResearch tests passed');
