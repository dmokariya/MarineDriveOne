import assert from 'node:assert/strict';
import {
  attachCrossSectionalOutcomes,
  buildCrossSectionalBrainObservation,
  buildCrossSectionalSnapshot,
  directionalRelativeStrength,
  evaluateCrossSectionalCohorts,
  type CrossSectionalObservation,
  type CrossSectionalOutcome
} from '../src/utils/crossSectionalResearch.js';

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

testPointInTimeRankingWithinWindow();
testDeterministicRankingAndTieBreak();
testNoFutureInputsAndNoLookaheadAcrossWindows();
testMissingBenchmarkHandledHonestly();
testRelativeCalculationsCorrect();
testCohortsDistinguishableAndFrozen();
testTinyWindowStaysUnranked();
testTrustedAndCounterfactualNeverConflated();
testResearchOutputsCannotChangeLiveSelection();

console.log('crossSectionalResearch tests passed');
