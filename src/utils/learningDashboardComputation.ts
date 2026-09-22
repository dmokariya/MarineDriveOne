// src/utils/learningDashboardComputation.ts
// Read-only Learning Dashboard computation for MarineDrive (US/Alpaca port of
// GoldenGate's learning dashboard). Market-neutral adaptation:
//   - Currency: canonical `netPnlUSD` outcome field is read and exposed as USD
//     (`netPnlUSD`) — MarineDrive is US-only; the USD suffix is a legacy field name.
//   - Clock: ET (etDateKey) replaces IST.
//   - All thresholds/coefficients come from MarineDrive's existing championEvaluation /
//     probabilityCalibrator / learningEligibility — none are copied from GoldenGate.
// This module NEVER alters trading, ranking, learning eligibility, or risk gates.

import type { EmpiricalTradeOutcome } from './probabilityCalibrator';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { computeEffectiveSampleSize } from './effectiveSampleSize.js';
import { etDateKey } from './etClock.js';
import { evaluateLearningEligibility } from './learningEligibility.js';
import type { ChallengerPromotionEvidence } from './championEvaluation.js';

const MIN_TRUSTED_FOR_METRICS = 30;

export interface SummaryMetrics {
  verifiedTrustedN: number;
  heldOutN: number;
  effectiveN: number;
  independenceRatioPct: number;
  uniqueSessions: number;
  netPnlUSD: number;
  netExpectancyPerTrade: number;
  avgRMultiple: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  rocPerHour: number | null;
  avgSlippagePct: number | null;
  sampleSufficient: boolean;
}

export interface RegimePerf {
  regime: string;
  trustedN: number;
  effectiveN: number;
  avgR: number;
  expectancy: number;
  winRatePct: number;
  netPnlUSD: number;
  hasEnoughData: boolean;
}

export type EvidenceTier = 'CONFIDENT' | 'PROVISIONAL' | 'INSUFFICIENT DATA';

export interface StrategyPerf {
  strategyVersion: string;
  sampleSizeN: number;
  effectiveN: number;
  netExpectancyR: number;
  avgRMultiple: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  rocPerHour: number | null;
  winRatePct: number;
  netPnlUSD: number;
  avgWinUSD: number;
  avgLossUSD: number;
  uniqueSessions: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  hasOutOfSampleConfirmation: boolean;
  evidenceTier: EvidenceTier;
  challengerEvidence: ChallengerPromotionEvidence;
}

export interface ConditionBucket {
  dimension: string;
  label: string;
  sampleN: number;
  effectiveN: number;
  expectancy: number;
  avgR: number;
  winRatePct: number;
  netPnlUSD: number;
  hasEnoughData: boolean;
}

export interface SelectedRejectedComparison {
  selectedExpectancy: number | null;
  selectedN: number;
  rejectedCounterfactualExpectancy: number | null;
  rejectedN: number;
  opportunityCostR: number | null;
  hasEnoughData: boolean;
}

export interface DidLearningHelp {
  decisionsChanged: number;
  changedOutcomesImproved: boolean | null;
  summary: string;
  hasEnoughData: boolean;
}

export interface DashboardData {
  summary: SummaryMetrics;
  regimePerformance: RegimePerf[];
  strategyPerformance: StrategyPerf[];
  bestConditions: ConditionBucket[];
  worstConditions: ConditionBucket[];
  selectedRejected: SelectedRejectedComparison;
  didLearningHelp: DidLearningHelp;
}

function safeDiv(num: number, den: number): number {
  return den > 0 ? num / den : 0;
}

export function computeDashboardData(outcomes: EmpiricalTradeOutcome[]): DashboardData {
  const trusted = outcomes.filter(isTrustedLearningOutcome);
  const eff = computeEffectiveSampleSize(trusted);

  const summary = computeSummary(trusted, eff, outcomes.length);
  const regimePerformance = computeRegimePerformance(trusted);
  const strategyPerformance = computeStrategyPerformance(trusted, outcomes);
  const { bestConditions, worstConditions } = computeConditionBuckets(trusted);
  const selectedRejected = computeSelectedRejected(outcomes);
  const didLearningHelp = computeDidLearningHelp(outcomes);

  return {
    summary,
    regimePerformance,
    strategyPerformance,
    bestConditions,
    worstConditions,
    selectedRejected,
    didLearningHelp
  };
}

function computeSummary(
  trusted: EmpiricalTradeOutcome[],
  eff: ReturnType<typeof computeEffectiveSampleSize>,
  totalRecorded: number
): SummaryMetrics {
  if (trusted.length === 0) {
    return {
      verifiedTrustedN: 0,
      heldOutN: totalRecorded,
      effectiveN: 0,
      independenceRatioPct: 0,
      uniqueSessions: 0,
      netPnlUSD: 0,
      netExpectancyPerTrade: 0,
      avgRMultiple: 0,
      profitFactor: null,
      maxDrawdownPct: 0,
      rocPerHour: null,
      avgSlippagePct: null,
      sampleSufficient: false
    };
  }

  const daySet = new Set<string>();
  let minTs = Infinity;
  let maxTs = -Infinity;
  let rSum = 0;
  let grossWins = 0;
  let grossLosses = 0;
  let netPnl = 0;
  let slippageSum = 0;
  let slippageCount = 0;
  const rSeries: number[] = [];

  for (const o of trusted) {
    if (o.timestampMs) {
      daySet.add(etDateKey(o.timestampMs));
      if (o.timestampMs < minTs) minTs = o.timestampMs;
      if (o.timestampMs > maxTs) maxTs = o.timestampMs;
    }
    const r = Number(o.rMultiple) || 0;
    rSum += r;
    rSeries.push(r);
    if (r > 0) grossWins += r;
    else if (r < 0) grossLosses += Math.abs(r);
    netPnl += Number(o.netPnlUSD) || 0;

    const proof = o.evidenceProof;
    if (proof) {
      const mid = (Number(proof.bidPriceAtEntry) + Number(proof.askPriceAtEntry)) / 2;
      if (mid > 0) {
        const slp = Number(proof.direction === 'BUY' ? proof.askPriceAtEntry : proof.bidPriceAtEntry);
        if (slp > 0) {
          slippageSum += Math.abs(slp - mid) / mid;
          slippageCount++;
        }
      }
    }
  }

  let peakR = 0;
  let cumR = 0;
  let maxDD = 0;
  for (const r of rSeries) {
    cumR += r;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDD) maxDD = dd;
  }

  const pf = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? Infinity : null;

  return {
    verifiedTrustedN: trusted.length,
    heldOutN: Math.max(0, totalRecorded - trusted.length),
    effectiveN: eff.effectiveClusters,
    independenceRatioPct: eff.independenceRatioPct,
    uniqueSessions: daySet.size,
    netPnlUSD: +netPnl.toFixed(2),
    netExpectancyPerTrade: trusted.length > 0 ? +(rSum / trusted.length).toFixed(3) : 0,
    avgRMultiple: trusted.length > 0 ? +(rSum / trusted.length).toFixed(3) : 0,
    profitFactor: pf !== null && isFinite(pf) ? +pf.toFixed(2) : null,
    maxDrawdownPct: maxDD > 0 ? +(maxDD.toFixed(2)) : 0,
    rocPerHour: null,
    avgSlippagePct: slippageCount > 0 ? +((slippageSum / slippageCount) * 100).toFixed(3) : null,
    sampleSufficient: trusted.length >= MIN_TRUSTED_FOR_METRICS
  };
}

function computeRegimePerformance(trusted: EmpiricalTradeOutcome[]): RegimePerf[] {
  const REGIMES = ['BULLISH_TREND', 'BEARISH_TREND', 'CHOPPY_SIDEWAYS', 'HIGH_VOLATILITY'];
  const byRegime = new Map<string, { outcomes: EmpiricalTradeOutcome[]; rSum: number; wins: number; losses: number; pnl: number }>();

  for (const r of REGIMES) {
    byRegime.set(r, { outcomes: [], rSum: 0, wins: 0, losses: 0, pnl: 0 });
  }

  for (const o of trusted) {
    const regime = o.marketRegime && o.marketRegime !== 'UNKNOWN' ? o.marketRegime : 'UNKNOWN';
    if (!byRegime.has(regime)) byRegime.set(regime, { outcomes: [], rSum: 0, wins: 0, losses: 0, pnl: 0 });
    const entry = byRegime.get(regime)!;
    entry.outcomes.push(o);
    const r = Number(o.rMultiple) || 0;
    entry.rSum += r;
    if (o.result === 'WIN') entry.wins++;
    else if (o.result === 'LOSS') entry.losses++;
    entry.pnl += Number(o.netPnlUSD) || 0;
  }

  const result: RegimePerf[] = [];
  for (const [regime, data] of byRegime) {
    const n = data.outcomes.length;
    if (n === 0) continue;
    const effForRegime = computeEffectiveSampleSize(data.outcomes);
    const avgR = safeDiv(data.rSum, n);
    result.push({
      regime,
      trustedN: n,
      effectiveN: effForRegime.effectiveClusters,
      avgR: +avgR.toFixed(3),
      expectancy: +avgR.toFixed(3),
      winRatePct: +((data.wins / n) * 100).toFixed(1),
      netPnlUSD: +data.pnl.toFixed(2),
      hasEnoughData: n >= MIN_TRUSTED_FOR_METRICS
    });
  }

  return result.sort((a, b) => b.trustedN - a.trustedN);
}

function computeStrategyPerformance(
  trusted: EmpiricalTradeOutcome[],
  allOutcomes: EmpiricalTradeOutcome[]
): StrategyPerf[] {
  const byStrategy = new Map<string, {
    outcomes: EmpiricalTradeOutcome[];
    rSum: number;
    wins: number;
    losses: number;
    pnl: number;
    days: Set<string>;
    daysByDate: Map<string, number>;
  }>();

  for (const o of trusted) {
    const key = o.strategyVersion || 'UNKNOWN';
    if (!byStrategy.has(key)) {
      byStrategy.set(key, { outcomes: [], rSum: 0, wins: 0, losses: 0, pnl: 0, days: new Set(), daysByDate: new Map() });
    }
    const entry = byStrategy.get(key)!;
    entry.outcomes.push(o);
    const r = Number(o.rMultiple) || 0;
    entry.rSum += r;
    if (o.result === 'WIN') entry.wins++;
    else if (o.result === 'LOSS') entry.losses++;
    entry.pnl += Number(o.netPnlUSD) || 0;
    if (o.timestampMs) {
      const day = etDateKey(o.timestampMs);
      entry.days.add(day);
      entry.daysByDate.set(day, (entry.daysByDate.get(day) || 0) + 1);
    }
  }

  const result: StrategyPerf[] = [];
  for (const [strategy, data] of byStrategy) {
    const n = data.outcomes.length;
    const avgR = safeDiv(data.rSum, n);
    const effForStrategy = computeEffectiveSampleSize(data.outcomes);
    const gw = data.outcomes.filter(o => (Number(o.rMultiple) || 0) > 0).reduce((s, o) => s + (Number(o.rMultiple) || 0), 0);
    const gl = Math.abs(data.outcomes.filter(o => (Number(o.rMultiple) || 0) < 0).reduce((s, o) => s + (Number(o.rMultiple) || 0), 0));
    const pf = gl > 0 ? gw / gl : gw > 0 ? Infinity : null;

    let peakR = 0;
    let cumR = 0;
    let maxDD = 0;
    for (const o of data.outcomes) {
      cumR += Number(o.rMultiple) || 0;
      if (cumR > peakR) peakR = cumR;
      const dd = peakR - cumR;
      if (dd > maxDD) maxDD = dd;
    }

    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const o of data.outcomes) {
      if (o.timestampMs) {
        if (o.timestampMs < minTs) minTs = o.timestampMs;
        if (o.timestampMs > maxTs) maxTs = o.timestampMs;
      }
    }
    const spanMs = maxTs - minTs;
    const spanHrs = spanMs > 0 ? spanMs / 3_600_000 : 1;
    const roc = spanHrs > 0 ? data.pnl / spanHrs : null;

    const days = Array.from(data.days).sort();
    const calendarSpan = days.length > 0
      ? Math.max(1, Math.round((new Date(days[days.length - 1]).getTime() - new Date(days[0]).getTime()) / 86_400_000) + 1)
      : 0;

    const oosConfirmed = data.outcomes.some(o => Boolean((o as any).outOfSampleConfirmed));

    const winning = data.outcomes.filter(o => (Number(o.rMultiple) || 0) > 0);
    const losing = data.outcomes.filter(o => (Number(o.rMultiple) || 0) < 0);
    const avgWinUSD = winning.length > 0
      ? +(winning.reduce((s, o) => s + (Number(o.netPnlUSD) || 0), 0) / winning.length).toFixed(2)
      : 0;
    const avgLossUSD = losing.length > 0
      ? +(losing.reduce((s, o) => s + (Number(o.netPnlUSD) || 0), 0) / losing.length).toFixed(2)
      : 0;

    const perDay = Array.from(data.daysByDate.values());
    const maxSingleDayContributionPct = n > 0 && perDay.length > 0
      ? +((Math.max(...perDay) / n) * 100).toFixed(1)
      : 0;

    const eligibility = evaluateLearningEligibility({
      sampleSize: n,
      uniqueTradingDays: data.days.size,
      calendarSpanDays: calendarSpan,
      maxSingleDayContributionPct,
      hasOutOfSampleConfirmation: oosConfirmed
    });
    const evidenceTier: EvidenceTier = eligibility.mayInfluenceAutoTrader
      ? 'CONFIDENT'
      : eligibility.status === 'PROVISIONAL_SHADOW_ONLY'
        ? 'PROVISIONAL'
        : 'INSUFFICIENT DATA';

    const ev: ChallengerPromotionEvidence = {
      modelId: strategy,
      name: strategy,
      sampleSizeN: n,
      uniqueTradingDays: data.days.size,
      calendarSpanDays: calendarSpan,
      maxSingleDayContributionPct,
      netExpectancyR: +avgR.toFixed(3),
      netProfitUSD: +data.pnl.toFixed(2),
      hasOutOfSampleConfirmation: oosConfirmed,
      championNetExpectancyR: 0
    };

    result.push({
      strategyVersion: strategy,
      sampleSizeN: n,
      effectiveN: effForStrategy.effectiveClusters,
      netExpectancyR: +avgR.toFixed(3),
      avgRMultiple: +avgR.toFixed(3),
      profitFactor: pf !== null && isFinite(pf) ? +pf.toFixed(2) : null,
      maxDrawdownPct: maxDD > 0 ? +maxDD.toFixed(2) : 0,
      rocPerHour: roc !== null && isFinite(roc) ? +roc.toFixed(2) : null,
      winRatePct: +((data.wins / n) * 100).toFixed(1),
      netPnlUSD: +data.pnl.toFixed(2),
      avgWinUSD,
      avgLossUSD,
      uniqueSessions: data.days.size,
      calendarSpanDays: calendarSpan,
      maxSingleDayContributionPct,
      hasOutOfSampleConfirmation: oosConfirmed,
      evidenceTier,
      challengerEvidence: ev
    });
  }

  return result.sort((a, b) => b.sampleSizeN - a.sampleSizeN);
}

function computeConditionBuckets(trusted: EmpiricalTradeOutcome[]): {
  bestConditions: ConditionBucket[];
  worstConditions: ConditionBucket[];
} {
  const dimensions: Array<{ key: string; selector: (o: EmpiricalTradeOutcome) => string }> = [
    { key: 'strategy', selector: o => o.strategyVersion || 'UNKNOWN' },
    { key: 'regime', selector: o => o.marketRegime || 'UNKNOWN' },
    { key: 'timeBucket', selector: o => o.timeBucket || 'UNKNOWN' },
    { key: 'instrument', selector: o => String(o.instrumentType || 'UNKNOWN') },
    { key: 'expiry', selector: o => String(o.expiryClass || 'UNKNOWN') }
  ];

  const allBuckets: ConditionBucket[] = [];

  for (const dim of dimensions) {
    const grouped = new Map<string, EmpiricalTradeOutcome[]>();
    for (const o of trusted) {
      const label = dim.selector(o);
      if (!grouped.has(label)) grouped.set(label, []);
      grouped.get(label)!.push(o);
    }
    for (const [label, outcomes] of grouped) {
      const n = outcomes.length;
      if (n === 0) continue;
      const eff = computeEffectiveSampleSize(outcomes);
      const rSum = outcomes.reduce((s, o) => s + (Number(o.rMultiple) || 0), 0);
      const avgR = safeDiv(rSum, n);
      const wins = outcomes.filter(o => o.result === 'WIN').length;
      const pnl = outcomes.reduce((s, o) => s + (Number(o.netPnlUSD) || 0), 0);
      allBuckets.push({
        dimension: dim.key,
        label,
        sampleN: n,
        effectiveN: eff.effectiveClusters,
        expectancy: +avgR.toFixed(3),
        avgR: +avgR.toFixed(3),
        winRatePct: +((wins / n) * 100).toFixed(1),
        netPnlUSD: +pnl.toFixed(2),
        hasEnoughData: n >= MIN_TRUSTED_FOR_METRICS
      });
    }
  }

  const eligible = allBuckets.filter(b => b.hasEnoughData);
  if (eligible.length === 0) {
    return { bestConditions: allBuckets.slice(0, 3), worstConditions: allBuckets.slice(-3).reverse() };
  }
  const sorted = [...eligible].sort((a, b) => b.expectancy - a.expectancy);
  return {
    bestConditions: sorted.slice(0, 5),
    worstConditions: sorted.slice(-5).reverse()
  };
}

function computeSelectedRejected(allOutcomes: EmpiricalTradeOutcome[]): SelectedRejectedComparison {
  const selected = allOutcomes.filter(o => o.origin === 'AUTO' && isTrustedLearningOutcome(o));
  const rejected = allOutcomes.filter(o =>
    o.executionQuality?.includes('OFF_HOURS') ||
    o.marketRegime === 'UNKNOWN' ||
    (o.isExecutionVerified !== true && o.isExecutionVerified !== 1)
  );

  const selectedR = selected.length > 0
    ? selected.reduce((s, o) => s + (Number(o.rMultiple) || 0), 0) / selected.length
    : null;
  const rejectedR = rejected.length > 0
    ? rejected.reduce((s, o) => s + (Number(o.rMultiple) || 0), 0) / rejected.length
    : null;
  const opportunityCost = selectedR !== null && rejectedR !== null ? selectedR - rejectedR : null;

  return {
    selectedExpectancy: selectedR !== null ? +selectedR.toFixed(3) : null,
    selectedN: selected.length,
    rejectedCounterfactualExpectancy: rejectedR !== null ? +rejectedR.toFixed(3) : null,
    rejectedN: rejected.length,
    opportunityCostR: opportunityCost !== null ? +opportunityCost.toFixed(3) : null,
    hasEnoughData: selected.length >= 5 && rejected.length >= 5
  };
}

function computeDidLearningHelp(_allOutcomes: EmpiricalTradeOutcome[]): DidLearningHelp {
  // MarineDrive does not persist a `decisionContext` stamp on outcomes (that
  // GoldenGate feature is not ported), so "Did Learning Help?" is honestly
  // reported as unmeasured rather than inferred. Read-only; never fabricates.
  return {
    decisionsChanged: 0,
    changedOutcomesImproved: null,
    summary: 'MarineDrive does not record learning-adjusted decision context on outcomes yet; this readout is unmeasured.',
    hasEnoughData: false
  };
}
