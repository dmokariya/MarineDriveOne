// src/utils/promotionScorecard.ts
// READ-ONLY, PRE-REGISTERED promotion gate (Phase 5). The thresholds are fixed
// here BEFORE results are inspected so the goalposts cannot move. It never
// promotes anything by itself — it only reports which criteria a sample meets.
//
// A "ready" scorecard is necessary but not sufficient for live: it must also be
// out-of-sample, verified, and pass the live-runtime readiness checks.

import type { EdgeStats, MeanCI, ConcentrationReport, CohortRow } from './tradeEdgeAnalysis.js';

export const PROMOTION_GATE = Object.freeze({
  MIN_SAMPLE_N: 100,
  MIN_REGIME_COHORTS: 2,
  MIN_REGIME_COHORT_N: 10,
  MAX_TOP1_SHARE_PCT: 25,
  MAX_TOP3_SHARE_PCT: 50,
  MIN_NAMED_STRATEGY_SHARE_PCT: 50,
  /** Lower bound of the 95% bootstrap CI on expectancy (R) must exceed 0. */
  REQUIRE_EXPECTANCY_CI_POSITIVE: true,
  REQUIRE_OUT_OF_SAMPLE: true
});

export interface PromotionCriterion {
  id: string;
  description: string;
  pass: boolean;
  observed: string;
}

export interface PromotionInput {
  edge: EdgeStats;
  expectancyRCI: MeanCI;
  expectancyUSDCI: MeanCI;
  concentration: ConcentrationReport;
  byRegime: readonly CohortRow[];
  namedStrategySharePct: number;
  outOfSample: boolean;
}

export interface PromotionScorecard {
  criteria: PromotionCriterion[];
  ready: boolean;
  blockers: string[];
}

export function evaluatePromotion(input: PromotionInput): PromotionScorecard {
  const g = PROMOTION_GATE;
  const positiveRegimes = input.byRegime.filter((c) => c.n >= g.MIN_REGIME_COHORT_N && c.expectancyR > 0);

  const criteria: PromotionCriterion[] = [
    {
      id: 'EXPECTANCY_R',
      description: 'Average R multiple is positive',
      pass: input.edge.avgR > 0,
      observed: `avgR=${input.edge.avgR}`
    },
    {
      id: 'EXPECTANCY_CI_LOWER_GT_0',
      description: 'Lower 95% CI bound on expectancy (R) exceeds 0',
      pass: input.expectancyRCI.low > 0,
      observed: `R CI [${input.expectancyRCI.low}, ${input.expectancyRCI.high}]`
    },
    {
      id: 'SAMPLE_N',
      description: `At least ${g.MIN_SAMPLE_N} trades`,
      pass: input.edge.n >= g.MIN_SAMPLE_N,
      observed: `n=${input.edge.n}`
    },
    {
      id: 'CONCENTRATION_TOP1',
      description: `Best trade < ${g.MAX_TOP1_SHARE_PCT}% of net`,
      pass: input.concentration.top1SharePct < g.MAX_TOP1_SHARE_PCT,
      observed: `top1=${input.concentration.top1SharePct}%`
    },
    {
      id: 'CONCENTRATION_TOP3',
      description: `Top-3 trades < ${g.MAX_TOP3_SHARE_PCT}% of net`,
      pass: input.concentration.top3SharePct < g.MAX_TOP3_SHARE_PCT,
      observed: `top3=${input.concentration.top3SharePct}%`
    },
    {
      id: 'REGIME_BREADTH',
      description: `Positive expectancy in >= ${g.MIN_REGIME_COHORTS} regimes (n>=${g.MIN_REGIME_COHORT_N})`,
      pass: positiveRegimes.length >= g.MIN_REGIME_COHORTS,
      observed: `${positiveRegimes.length} positive regime cohort(s): ${positiveRegimes.map((c) => c.key).join(', ') || 'none'}`
    },
    {
      id: 'ATTRIBUTION',
      description: `>= ${g.MIN_NAMED_STRATEGY_SHARE_PCT}% of trades attributed to a named strategy`,
      pass: input.namedStrategySharePct >= g.MIN_NAMED_STRATEGY_SHARE_PCT,
      observed: `named=${input.namedStrategySharePct.toFixed(1)}%`
    },
    {
      id: 'OUT_OF_SAMPLE',
      description: 'Sample is out-of-sample',
      pass: input.outOfSample,
      observed: input.outOfSample ? 'yes' : 'no'
    },
    {
      id: 'COSTS_INCLUDED',
      description: 'Net P&L is after costs',
      pass: input.edge.costsUSD >= 0 && input.edge.netPnlUSD !== input.edge.grossPnlUSD,
      observed: `costs=$${input.edge.costsUSD}, gross=$${input.edge.grossPnlUSD}, net=$${input.edge.netPnlUSD}`
    }
  ];

  const blockers = criteria.filter((c) => !c.pass).map((c) => `${c.id}: ${c.observed}`);
  return { criteria, ready: blockers.length === 0, blockers };
}
