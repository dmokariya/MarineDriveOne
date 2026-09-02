import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateChallengerPromotion,
  applyExplicitApproval,
  stageChallenger,
  recordChampionSnapshot,
  preserveChampionBeforePromotion,
  rollbackChampion,
  buildChallengerResearchContext,
  championResearchBoost,
  type ChampionSnapshot,
  type ChallengerPromotionEvidence,
  type ChallengerResearchContext,
  type ChallengerLifecycleStage
} from '../src/utils/championEvaluation.js';
import { rankAutoTraderCandidates, type ShadowResearchContext } from '../src/utils/autoTraderShadowRotation.js';
import type { LiveTradeSignal } from '../src/types.js';

function evidence(overrides: Record<string, unknown> = {}): ChallengerPromotionEvidence {
  return {
    modelId: 'CHALLENGER_INT_A',
    name: 'Int Challenger A',
    sampleSizeN: 45,
    uniqueTradingDays: 12,
    calendarSpanDays: 20,
    maxSingleDayContributionPct: 25,
    netExpectancyR: 0.35,
    netProfitINR: 15000,
    hasOutOfSampleConfirmation: true,
    outOfSampleExpectancyR: 0.3,
    outOfSampleNetProfitINR: 8000,
    walkForwardEfficiencyPct: 72,
    maxDrawdownPct: 8,
    championNetExpectancyR: 0.2,
    championMaxDrawdownPct: 6.5,
    ...overrides
  };
}

function signal(strategyVersion: string, symbol: string, gs: number): LiveTradeSignal {
  return {
    id: symbol,
    symbol,
    category: 'NIFTY_FNO',
    assetName: symbol,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 120,
    stopLossPrice: 90,
    winProbabilityPct: 50,
    riskRewardRatio: 1,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ZERODHA_KITE_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 24800,
    underlyingSymbol: 'NIFTY',
    goldenGateScore: gs,
    netExpectedValueINR: 100,
    expectedTimeHorizon: '15m',
    strategyVersion,
    likelihoodCalculation: { expectedValueINR: 100 } as any,
    zerodhaPayload: {
      tradingsymbol: symbol,
      exchange: 'NFO',
      transaction_type: 'BUY',
      quantity: 65,
      order_type: 'LIMIT',
      product: 'MIS',
      price: 100
    }
  };
}

test('champion is retained when challenger is not yet multi-day validated', () => {
  const decision = evaluateChallengerPromotion(
    evidence({ uniqueTradingDays: 3, calendarSpanDays: 5, maxSingleDayContributionPct: 60 }),
    2
  );
  assert.equal(decision.decision, 'RETAIN_CHAMPION');
  assert.equal(decision.checklist.overallEligibleForApproval, false);
  assert.equal(decision.wouldReplaceChampion, false);
  assert.equal(decision.lifecycleStage, 'HYPOTHESIS' as ChallengerLifecycleStage);
});

test('challenger enters HYPOTHESIS before multi-day validation and advances only after checks', () => {
  // Small, still-positive sample -> HYPOTHESIS (initial checks passed, not yet validated).
  const hyp = stageChallenger(evidence({ sampleSizeN: 25, sampleSize: 25, uniqueTradingDays: 4, calendarSpanDays: 6 }));
  assert.equal(hyp.stage, 'HYPOTHESIS');
  // Full multi-day span but missing OOS -> MULTI_DAY_VALIDATION.
  const mid = stageChallenger(evidence({ hasOutOfSampleConfirmation: false, maxSingleDayContributionPct: 20 }));
  assert.equal(mid.stage, 'MULTI_DAY_VALIDATION');
  // Everything passes -> ELIGIBLE_FOR_APPROVAL.
  const eligible = stageChallenger(evidence(), true);
  assert.equal(eligible.stage, 'ELIGIBLE_FOR_APPROVAL');
  // Too little initial evidence -> CANDIDATE, never a hypothesis.
  const cand = stageChallenger(evidence({ sampleSizeN: 5, sampleSize: 5 }));
  assert.equal(cand.stage, 'CANDIDATE');
});

test('R-distribution and capital efficiency are compared, not just win rate', () => {
  // Challenger has inferior R-distribution (lower mean R) AND worse capital efficiency
  // than the Champion -> blocked even though net expectancy is barely positive.
  const decision = evaluateChallengerPromotion(
    evidence({
      netExpectancyR: 0.21,
      championNetExpectancyR: 0.2,
      rDistribution: { rMean: 0.16, rStdDev: 0.9, rSkew: 0.2, rPositiveRatioPct: 60 },
      championRDistribution: { rMean: 0.3, rStdDev: 0.5, rSkew: 0.1, rPositiveRatioPct: 65 },
      capitalEfficiency: { returnOnCapitalPct: 2, returnOnCapitalPerDayPct: 0.5, expectancyPerUnitRisk: 0.2 },
      championCapitalEfficiency: { returnOnCapitalPct: 6, returnOnCapitalPerDayPct: 1.2, expectancyPerUnitRisk: 0.4 }
    }),
    2
  );
  assert.equal(decision.checklist.rDistributionSuperior, false);
  assert.equal(decision.checklist.capitalEfficiencyPassed, false);
  assert.equal(decision.checklist.overallEligibleForApproval, false);
  assert.equal(decision.decision, 'RETAIN_CHAMPION');
});

test('old champion evidence snapshot is preserved on promotion for rollback', () => {
  const currentChampion: ChampionSnapshot = {
    modelId: 'CHAMPION_ORIG',
    name: 'Original Champion',
    capturedAtMs: 1000,
    evidence: evidence({ modelId: 'CHAMPION_ORIG', name: 'Original Champion', championNetExpectancyR: 0.2 })
  };
  const { history, preserved } = preserveChampionBeforePromotion(
    [],
    currentChampion,
    { modelId: 'CHALLENGER_INT_A', name: 'Int Challenger A' }
  );
  const restored = rollbackChampion(history, 'CHAMPION_ORIG');
  assert.ok(restored, 'old champion must remain rollback-able');
  assert.equal(restored.modelId, 'CHAMPION_ORIG');
  assert.equal(restored.evidence.championNetExpectancyR, 0.2);
  assert.equal(history[0].replacedBy, 'CHALLENGER_INT_A');
  assert.ok(preserved, 'preserved snapshot returned');
});

test('promotion requires explicit approval; evaluation never auto-promotes', () => {
  const base = evaluateChallengerPromotion(evidence(), 2);
  assert.equal(base.decision, 'CHALLENGER_ELIGIBLE_FOR_APPROVAL');
  assert.equal(base.wouldReplaceChampion, false, 'evaluation alone must not mark for replacement');
  const approved = applyExplicitApproval(base, true);
  assert.equal(approved.approvalState, 'APPROVED');
  assert.equal(approved.wouldReplaceChampion, true, 'only explicit approval can mark for replacement');
});

test('auto-trader reads challenger rankings in SHADOW but never in LIVE, and never promotes', () => {
  const context = buildChallengerResearchContext([
    { modelId: 'CHALL_STRAT_A', researchRank: 2, stage: 'HYPOTHESIS' },
    { modelId: 'CHALL_PENDING', researchRank: 1, stage: 'ELIGIBLE_FOR_APPROVAL' }
  ]);
  const research: ShadowResearchContext = {
    challengers: context,
    lifecycleByStrategy: new Map<string, ChallengerLifecycleStage>([
      ['CHALL_STRAT_A', 'HYPOTHESIS'],
      ['CHALL_PENDING', 'ELIGIBLE_FOR_APPROVAL']
    ])
  };

  const shadow = rankAutoTraderCandidates(
    [
      signal('PLAIN_STRAT', 'NIFTY26SEP24800CE', 40),
      signal('CHALL_STRAT_A', 'NIFTY26SEP24900CE', 40)
    ],
    'SHADOW',
    2,
    research
  );
  // In SHADOW the active HYPOTHESIS challenger gets a visibility boost.
  assert.equal(shadow[0].strategyVersion, 'CHALL_STRAT_A');

  const live = rankAutoTraderCandidates(
    [
      signal('PLAIN_STRAT', 'NIFTY26SEP24800CE', 40),
      signal('CHALL_STRAT_A', 'NIFTY26SEP24900CE', 40)
    ],
    'LIVE',
    2,
    research
  );
  // In LIVE the boost is ignored -> EV/GS ties broken deterministically by symbol.
  assert.equal(live[0].strategyVersion, 'PLAIN_STRAT');

  // A challenger pending approval never receives a research boost (no auto-promote signal).
  assert.equal(championResearchBoost('CHALL_PENDING', context, 'ELIGIBLE_FOR_APPROVAL'), 0);
  assert.equal(championResearchBoost('CHALL_STRAT_A', context, 'HYPOTHESIS'), 1.5);
});

test('without a research context the auto-trader ranking is unchanged and challengers stay invisible', () => {
  const shadow = rankAutoTraderCandidates(
    [
      signal('PLAIN_STRAT', 'NIFTY26SEP24800CE', 40),
      signal('CHALL_STRAT_A', 'NIFTY26SEP24900CE', 40)
    ],
    'SHADOW',
    2
  );
  assert.equal(shadow[0].strategyVersion, 'PLAIN_STRAT');
});

test('buildChallengerResearchContext excludes approved/rejected challengers from active research', () => {
  const ctx = buildChallengerResearchContext([
    { modelId: 'A', researchRank: 2, stage: 'HYPOTHESIS' },
    { modelId: 'B', researchRank: 1, stage: 'ELIGIBLE_FOR_APPROVAL' },
    { modelId: 'C', researchRank: 3, stage: 'REJECTED' }
  ]);
  assert.ok((ctx as ChallengerResearchContext).activeResearchModelIds.has('A'));
  assert.equal((ctx as ChallengerResearchContext).activeResearchModelIds.has('B'), false);
  assert.equal((ctx as ChallengerResearchContext).activeResearchModelIds.has('C'), false);
});
