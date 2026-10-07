/**
 * src/utils/instrumentExpressionResearch.ts
 *
 * Phase 5 (GG-051) instrument-expression research.
 *
 * Compares instrument expressions (equity/cash, futures, weekly options, monthly
 * options) as TRANSPARENT RESEARCH before any AutoTrader behavior change. This
 * module is research-only by construction: it groups trusted evidence by
 * (strategy mandate x instrument expression), judges each group by expectancy /
 * win-rate / drawdown, and always reports `maySwitchInstruments: false`. Switching
 * the instrument expression of a live strategy requires explicit user approval and
 * is never performed here.
 */

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { evaluateLearningEligibility, type LearningEligibility } from './learningEligibility.js';
import { inferStrategyMandate, type StrategyMandateMetadata } from '../config/strategyMandates.js';
import { deriveEvidenceDimensions } from './evidenceDimensions.js';

export const INSTRUMENT_EXPRESSION_VERSION = 'INSTRUMENT_EXPRESSION_V1_2026_09_01';

export type InstrumentExpression =
  | 'EQUITY_CASH'
  | 'FUTURE'
  | 'OPTION_WEEKLY'
  | 'OPTION_MONTHLY'
  | 'UNKNOWN';

export type ExpressionEvidenceTier =
  | 'OBSERVATION_ONLY'
  | 'HYPOTHESIS_ONLY'
  | 'PROVISIONAL_SHADOW_ONLY'
  | 'ELIGIBLE_FOR_RESEARCH_INPUT';

export interface ExpressionMetrics {
  sampleSize: number;
  winRatePct: number;
  netExpectancyUSD: number;
  avgR: number;
  profitFactor: number | null;
  drawdownContributionUSD: number;
  evidenceTier: ExpressionEvidenceTier;
  learningEligibility: LearningEligibility;
}

export interface InstrumentExpressionGroup {
  key: string;
  expression: InstrumentExpression;
  strategyVersion: string;
  mandate: StrategyMandateMetadata;
  mandateVersion: string;
  instruments: string[];
  metrics: ExpressionMetrics;
}

export interface ExpressionComparisonRow {
  expression: InstrumentExpression;
  mandate: StrategyMandateMetadata;
  bestStrategyVersion?: string;
  netExpectancyUSD: number;
  winRatePct: number;
  avgR: number;
  sampleSize: number;
}

export interface InstrumentExpressionResearchReport {
  groups: InstrumentExpressionGroup[];
  comparisons: ExpressionComparisonRow[];
  maySwitchInstruments: false;
  switchRequiresExplicitApproval: true;
  researchOnly: true;
  mayAlterTrading: false;
  version: string;
}

export function expressionKeyFor(outcome: EmpiricalTradeOutcome): InstrumentExpression {
  const instrumentType = outcome.instrumentType ?? 'UNKNOWN';
  const expiryClass = outcome.expiryClass ?? 'UNKNOWN';
  if (instrumentType === 'EQUITY') return 'EQUITY_CASH';
  if (instrumentType === 'FUTURE') return 'FUTURE';
  if (instrumentType === 'OPTION') return expiryClass === 'MONTHLY' ? 'OPTION_MONTHLY' : expiryClass === 'WEEKLY' ? 'OPTION_WEEKLY' : 'UNKNOWN';
  return 'UNKNOWN';
}

/**
 * Fills missing instrument-expression fields (e.g. legacy records) using the
 * canonical symbol parser so older evidence still lands in the right bucket.
 */
function normalizedOutcome(outcome: EmpiricalTradeOutcome): EmpiricalTradeOutcome {
  if (outcome.instrumentType && outcome.expiryClass) return outcome;
  const derived = deriveEvidenceDimensions({
    symbol: outcome.symbol,
    exchange: (outcome as any).exchange,
    direction: (outcome as any).direction,
    expiryDate: (outcome as any).expiryDate
  });
  return {
    ...outcome,
    instrumentType: outcome.instrumentType ?? derived.instrumentType,
    optionType: outcome.optionType ?? derived.optionType,
    positionSide: outcome.positionSide ?? derived.positionSide,
    expiryClass: outcome.expiryClass ?? derived.expiryClass
  };
}

function expressionTier(sampleSize: number, mayInfluenceAutoTrader: boolean): ExpressionEvidenceTier {
  if (mayInfluenceAutoTrader) return 'ELIGIBLE_FOR_RESEARCH_INPUT';
  if (sampleSize >= 50) return 'PROVISIONAL_SHADOW_ONLY';
  if (sampleSize >= 20) return 'HYPOTHESIS_ONLY';
  return 'OBSERVATION_ONLY';
}

function buildMetrics(outcomes: EmpiricalTradeOutcome[]): ExpressionMetrics {
  const n = outcomes.length;
  const wins = outcomes.filter(o => o.result === 'WIN').length;
  const winRatePct = n > 0 ? +((wins / n) * 100).toFixed(1) : 0;
  const netExpectancyUSD = n > 0 ? +(outcomes.reduce((s, o) => s + (o.netPnlUSD || 0), 0) / n).toFixed(2) : 0;
  const avgR = n > 0 ? +(outcomes.reduce((s, o) => s + (o.rMultiple || 0), 0) / n).toFixed(2) : 0;
  const grossProfit = outcomes.filter(o => (o.netPnlUSD || 0) > 0).reduce((s, o) => s + (o.netPnlUSD || 0), 0);
  const grossLoss = Math.abs(outcomes.filter(o => (o.netPnlUSD || 0) < 0).reduce((s, o) => s + (o.netPnlUSD || 0), 0));
  const profitFactor = grossLoss > 0 ? +(grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? Infinity : null;
  const drawdownContributionUSD = +Math.abs(Math.min(0, outcomes.reduce((peak, o) => {
    peak = Math.max(peak, peak + (o.netPnlUSD || 0));
    return peak;
  }, 0))).toFixed(2);

  const uniqueDays = new Set(outcomes.map(o => {
    const d = new Date(o.timestampMs || 0);
    return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
  })).size;
  const hasOos = outcomes.some(o => Boolean((o as any).outOfSampleConfirmed));

  const learningEligibility = evaluateLearningEligibility({
    sampleSize: n,
    uniqueTradingDays: uniqueDays,
    calendarSpanDays: uniqueDays,
    maxSingleDayContributionPct: uniqueDays > 0 ? +(100 / uniqueDays).toFixed(2) : 100,
    hasOutOfSampleConfirmation: hasOos
  });

  return {
    sampleSize: n,
    winRatePct,
    netExpectancyUSD,
    avgR,
    profitFactor,
    drawdownContributionUSD,
    evidenceTier: expressionTier(n, learningEligibility.mayInfluenceAutoTrader),
    learningEligibility
  };
}

export function buildInstrumentExpressionResearch(
  outcomes: EmpiricalTradeOutcome[]
): InstrumentExpressionResearchReport {
  const groups: InstrumentExpressionGroup[] = [];
  const bucket = new Map<string, InstrumentExpressionGroup>();

  for (const raw of outcomes) {
    if (!isTrustedLearningOutcome(raw)) continue;
    const outcome = normalizedOutcome(raw);
    const expression = expressionKeyFor(outcome);
    if (expression === 'UNKNOWN') continue;
    const profile = inferStrategyMandate(outcome.strategyVersion);
    const mandate = profile.mandate;
    const mandateVersion = (outcome as any).strategyMandateVersion || profile.mandateVersion;
    const key = `${mandate}|${expression}|${outcome.strategyVersion}`;
    let group = bucket.get(key);
    if (!group) {
      group = {
        key,
        expression,
        strategyVersion: outcome.strategyVersion,
        mandate,
        mandateVersion,
        instruments: [],
        metrics: {
          sampleSize: 0,
          winRatePct: 0,
          netExpectancyUSD: 0,
          avgR: 0,
          profitFactor: null,
          drawdownContributionUSD: 0,
          evidenceTier: 'OBSERVATION_ONLY',
          learningEligibility: {
            mayInfluenceAutoTrader: false,
            mayInfluenceLive: false,
            status: 'OBSERVATION_ONLY',
            reasons: [],
            restrictedToObservedRegime: false,
            requiresOutOfSampleConfirmation: false
          }
        }
      };
      bucket.set(key, group);
      groups.push(group);
    }
    group.instruments.push(outcome.underlying || outcome.symbol);
  }

  // Recompute group metrics from the collected outcomes.
  const collected = new Map<string, EmpiricalTradeOutcome[]>();
  for (const raw of outcomes) {
    if (!isTrustedLearningOutcome(raw)) continue;
    const outcome = normalizedOutcome(raw);
    const expression = expressionKeyFor(outcome);
    if (expression === 'UNKNOWN') continue;
    const profile = inferStrategyMandate(outcome.strategyVersion);
    const mandate = profile.mandate;
    const key = `${mandate}|${expression}|${outcome.strategyVersion}`;
    const arr = collected.get(key) ?? [];
    arr.push(outcome);
    collected.set(key, arr);
  }
  for (const group of groups) {
    group.metrics = buildMetrics(collected.get(group.key) ?? []);
    group.instruments = Array.from(new Set(group.instruments));
  }

  const comparisons: ExpressionComparisonRow[] = [];
  const byMandateExpression = new Map<string, InstrumentExpressionGroup[]>();
  for (const group of groups) {
    const mk = `${group.mandate}|${group.expression}`;
    const arr = byMandateExpression.get(mk) ?? [];
    arr.push(group);
    byMandateExpression.set(mk, arr);
  }
  for (const [mk, sameExpression] of byMandateExpression) {
    const [mandate, expression] = mk.split('|');
    const best = sameExpression.slice().sort((a, b) => b.metrics.netExpectancyUSD - a.metrics.netExpectancyUSD)[0];
    comparisons.push({
      expression: expression as InstrumentExpression,
      mandate: mandate as StrategyMandateMetadata,
      bestStrategyVersion: best.strategyVersion,
      netExpectancyUSD: best.metrics.netExpectancyUSD,
      winRatePct: best.metrics.winRatePct,
      avgR: best.metrics.avgR,
      sampleSize: best.metrics.sampleSize
    });
  }

  return {
    groups,
    comparisons,
    maySwitchInstruments: false,
    switchRequiresExplicitApproval: true,
    researchOnly: true,
    mayAlterTrading: false,
    version: INSTRUMENT_EXPRESSION_VERSION
  };
}
