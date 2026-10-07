import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import type { CapitalProductivityMetrics } from './capitalProductivityMetrics.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { evaluateLearningEligibility, type LearningEligibility } from './learningEligibility.js';
import { inferStrategyMandate, type StrategyMandateMetadata } from '../config/strategyMandates.js';
import { buildEvidenceSummary, type EvidenceSummaryReport } from './evidenceSummary.js';
import { istDateKey } from './istClock.js';

export interface MandateAwareAnalysis {
  strategyMandate: StrategyMandateMetadata;
  mandateVersion: string;
  researchRankWithinMandate: number | null;
  verdict: 'POSITIVE_RESEARCH' | 'NEGATIVE_OR_WEAK_RESEARCH' | 'RESEARCH_ONLY' | 'LEGACY_OR_UNKNOWN_RESTRICTED';
  liveEligibleFromMandate: boolean;
  primaryEvidence: string[];
}

export interface CapitalEfficiencyGroup {
  key: string;
  sampleSize: number;
  evidenceTier: 'OBSERVATION_ONLY' | 'HYPOTHESIS_ONLY' | 'PROVISIONAL_SHADOW_ONLY' | 'ELIGIBLE_FOR_RESEARCH_INPUT';
  learningEligibility: LearningEligibility;
  hierarchyLevel: 'GLOBAL' | 'STRATEGY' | 'INSTRUMENT' | 'REGIME' | 'VOLATILITY' | 'EXPIRY' | 'TIME' | 'COMBINATION';
  uniqueTradingDays: number;
  firstObservationDate: string | null;
  lastObservationDate: string | null;
  calendarSpanDays: number;
  observationsByDay: Record<string, number>;
  observationsByRegime: Record<string, number>;
  observationsByVolatilityRegime: Record<string, number>;
  observationsByTimeBucket: Record<string, number>;
  observationsByExpiryContext: Record<string, number>;
  observationsByEventContext: Record<string, number>;
  maxSingleDayContributionPct: number;
  unusualSessionTags: string[];
  winRatePct: number;
  netExpectancyUSD: number;
  expectancyPctOfCapital: number | null;
  profitFactor: number | null;
  avgR: number;
  avgHoldingTimeMinutes: number | null;
  returnOnCapitalPct: number | null;
  returnOnCapitalPerHourPct: number | null;
  expectancyPerRiskUSD: number | null;
  avgMFE_INR: number | null;
  avgMAE_INR: number | null;
  drawdownContributionUSD: number;
  slippageCostDragUSD: number | null;
  capitalOccupancyMinutes: number | null;
  mandateAnalysis: MandateAwareAnalysis;
  evidenceSummary: EvidenceSummaryReport;
}

export interface CapitalAllocationResearchReport {
  generatedAtMs: number;
  groups: CapitalEfficiencyGroup[];
  comparisons: Record<string, CapitalEfficiencyGroup | null>;
  mandateRankings: Record<string, CapitalEfficiencyGroup[]>;
  evidenceSummary: EvidenceSummaryReport;
  researchOnly: true;
  mayAlterTrading: false;
}

function n(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function avg(values: Array<number | null | undefined>): number | null {
  const clean = values.filter((value): value is number => Number.isFinite(value));
  return clean.length ? +(clean.reduce((a, b) => a + b, 0) / clean.length).toFixed(2) : null;
}

function tier(sampleSize: number, eligibility: LearningEligibility): CapitalEfficiencyGroup['evidenceTier'] {
  if (eligibility.mayInfluenceAutoTrader) return 'ELIGIBLE_FOR_RESEARCH_INPUT';
  if (sampleSize >= 50) return 'PROVISIONAL_SHADOW_ONLY';
  if (sampleSize >= 20) return 'HYPOTHESIS_ONLY';
  return 'OBSERVATION_ONLY';
}

function metric(outcome: EmpiricalTradeOutcome): CapitalProductivityMetrics | undefined {
  return outcome.capitalProductivityMetrics;
}

function groupKey(outcome: EmpiricalTradeOutcome): string {
  const scoreBucket = bucket(n((outcome as any).goldenGateScore), 20, 'SCORE_UNKNOWN');
  const liquidityBucket = bucket(n((outcome as any).liquidityScore), 25, 'LIQUIDITY_UNKNOWN');
  const volatilityBucket = bucket(n((outcome as any).volatilityPct), 1, 'VOL_UNKNOWN');
  return [
    outcome.underlying || outcome.symbol,
    outcome.strategyVersion,
    outcome.marketRegime,
    outcome.optionType || 'NA',
    outcome.positionSide || 'NA',
    outcome.expiryClass || 'UNKNOWN',
    outcome.timeBucket,
    scoreBucket,
    liquidityBucket,
    volatilityBucket
  ].join('|');
}

function hierarchyKeys(outcome: EmpiricalTradeOutcome): Array<{ level: CapitalEfficiencyGroup['hierarchyLevel']; key: string }> {
  const volatility = String((outcome as any).volatilityRegime || 'UNKNOWN');
  return [
    { level: 'GLOBAL', key: 'GLOBAL' },
    { level: 'STRATEGY', key: `STRATEGY|${outcome.strategyVersion}` },
    { level: 'INSTRUMENT', key: `INSTRUMENT|${outcome.underlying || outcome.symbol}` },
    { level: 'REGIME', key: `REGIME|${outcome.marketRegime || 'UNKNOWN'}` },
    { level: 'VOLATILITY', key: `VOLATILITY|${volatility}` },
    { level: 'EXPIRY', key: `EXPIRY|${outcome.expiryClass || 'UNKNOWN'}` },
    { level: 'TIME', key: `TIME|${outcome.timeBucket || 'UNKNOWN'}` },
    { level: 'COMBINATION', key: `COMBINATION|${groupKey(outcome)}` }
  ];
}

function groupMandate(list: EmpiricalTradeOutcome[]): ReturnType<typeof inferStrategyMandate> {
  const explicit = list.map(o => o.strategyMandate).find(Boolean);
  return inferStrategyMandate(explicit ? String(explicit) : list[0]?.strategyVersion || null);
}

function dateKey(ms: number): string {
  return istDateKey(ms);
}

function daysBetween(first: string | null, last: string | null): number {
  if (!first || !last) return 0;
  const start = Date.parse(`${first}T00:00:00Z`);
  const end = Date.parse(`${last}T00:00:00Z`);
  return Math.max(1, Math.floor((end - start) / 86400000) + 1);
}

function countBy(list: EmpiricalTradeOutcome[], selector: (outcome: EmpiricalTradeOutcome) => string): Record<string, number> {
  return list.reduce<Record<string, number>>((acc, outcome) => {
    const key = selector(outcome) || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function keysWithCount(counts: Record<string, number>): string[] {
  return Object.keys(counts).filter(key => counts[key] > 0);
}

function detectUnusualSessionTags(list: EmpiricalTradeOutcome[]): string[] {
  const tags = new Set<string>();
  for (const outcome of list) {
    const eventContext = String((outcome as any).eventContext || '').toUpperCase();
    const expiryContext = String(outcome.expiryClass || '').toUpperCase();
    const volatility = String((outcome as any).volatilityRegime || '').toUpperCase();
    if (eventContext && eventContext !== 'NORMAL' && eventContext !== 'UNKNOWN') tags.add(eventContext);
    if (expiryContext.includes('EXPIRY')) tags.add('EXPIRY_SESSION');
    if (volatility.includes('HIGH') || volatility.includes('EXPANDING')) tags.add('ABNORMAL_VOLATILITY');
    if (Number((outcome as any).gapPct) && Math.abs(Number((outcome as any).gapPct)) >= 1) tags.add('ABNORMAL_GAP');
  }
  return [...tags].sort();
}

function bucket(value: number | null, size: number, fallback: string): string {
  if (value === null) return fallback;
  const start = Math.floor(value / size) * size;
  return `${start}-${start + size}`;
}

export function buildCapitalAllocationResearchReport(outcomes: EmpiricalTradeOutcome[]): CapitalAllocationResearchReport {
  const trusted = outcomes.filter(isTrustedLearningOutcome);
  const grouped = new Map<string, { level: CapitalEfficiencyGroup['hierarchyLevel']; list: EmpiricalTradeOutcome[] }>();
  for (const outcome of trusted) {
    for (const item of hierarchyKeys(outcome)) {
      const existing = grouped.get(item.key);
      grouped.set(item.key, { level: item.level, list: [...(existing?.list || []), outcome] });
    }
  }

  const groups = rankMandateResearchGroups([...grouped.entries()].map(([key, item]) => summarizeGroup(key, item.list, item.level)));
  return {
    generatedAtMs: Date.now(),
    groups,
    comparisons: {
      highestAbsoluteExpectancy: maxBy(groups, g => g.netExpectancyUSD),
      bestReturnOnCapital: maxBy(groups, g => g.returnOnCapitalPct),
      bestReturnOnCapitalPerHour: maxBy(groups, g => g.returnOnCapitalPerHourPct),
      bestExpectancyPerRisk: maxBy(groups, g => g.expectancyPerRiskUSD),
      lowestDrawdownProfile: minBy(groups, g => Math.abs(g.drawdownContributionUSD)),
      lowestExecutionCostDrag: minBy(groups, g => g.slippageCostDragUSD),
      fastestProfitableSetup: minBy(groups.filter(g => g.netExpectancyUSD > 0), g => g.avgHoldingTimeMinutes)
    },
    mandateRankings: buildMandateRankings(groups),
    evidenceSummary: buildEvidenceSummary(trusted),
    researchOnly: true,
    mayAlterTrading: false
  };
}

function summarizeGroup(key: string, list: EmpiricalTradeOutcome[], hierarchyLevel: CapitalEfficiencyGroup['hierarchyLevel']): CapitalEfficiencyGroup {
  const wins = list.filter(o => o.result === 'WIN').length;
  const winningPnls = list.filter(o => o.netPnlUSD > 0).map(o => o.netPnlUSD);
  const losingPnls = list.filter(o => o.netPnlUSD < 0).map(o => Math.abs(o.netPnlUSD));
  const grossProfit = list.filter(o => o.netPnlUSD > 0).reduce((sum, o) => sum + o.netPnlUSD, 0);
  const grossLoss = Math.abs(list.filter(o => o.netPnlUSD < 0).reduce((sum, o) => sum + o.netPnlUSD, 0));
  const metrics = list.map(metric);
  const capital = avg(metrics.map(m => m?.capitalDeployedUSD));
  const netExpectancy = list.reduce((sum, o) => sum + o.netPnlUSD, 0) / list.length;
  const observationsByDay = countBy(list, o => dateKey(o.timestampMs));
  const sortedDays = Object.keys(observationsByDay).sort();
  const observationsByRegime = countBy(list, o => o.marketRegime || 'UNKNOWN');
  const observationsByVolatilityRegime = countBy(list, o => String((o as any).volatilityRegime || 'UNKNOWN'));
  const observationsByTimeBucket = countBy(list, o => o.timeBucket || 'UNKNOWN');
  const observationsByExpiryContext = countBy(list, o => o.expiryClass || 'UNKNOWN');
  const observationsByEventContext = countBy(list, o => String((o as any).eventContext || 'NORMAL'));
  const maxSingleDayContributionPct = +((Math.max(...Object.values(observationsByDay)) / list.length) * 100).toFixed(1);
  const mandate = groupMandate(list);
  const avgWinner = avg(winningPnls);
  const avgLoser = avg(losingPnls);
  const payoffRatio = avgWinner !== null && avgLoser !== null && avgLoser > 0 ? +(avgWinner / avgLoser).toFixed(2) : null;
  const profitFactor = grossLoss > 0 ? +(grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? null : 0;
  const netExpectancyRounded = +netExpectancy.toFixed(2);
  const avgRRounded = +(list.reduce((sum, o) => sum + (o.rMultiple || 0), 0) / list.length).toFixed(2);
  const learningEligibility = evaluateLearningEligibility({
    sampleSize: list.length,
    uniqueTradingDays: sortedDays.length,
    calendarSpanDays: daysBetween(sortedDays[0] || null, sortedDays[sortedDays.length - 1] || null),
    maxSingleDayContributionPct,
    regimes: keysWithCount(observationsByRegime).filter(k => k !== 'UNKNOWN'),
    volatilityRegimes: keysWithCount(observationsByVolatilityRegime).filter(k => k !== 'UNKNOWN'),
    hasOutOfSampleConfirmation: list.some(o => Boolean((o as any).outOfSampleConfirmed)),
    evidenceConfidencePct: avg(list.map(o => n((o as any).evidenceConfidencePct)))
  });
  return {
    key,
    sampleSize: list.length,
    evidenceTier: tier(list.length, learningEligibility),
    learningEligibility,
    hierarchyLevel,
    uniqueTradingDays: sortedDays.length,
    firstObservationDate: sortedDays[0] || null,
    lastObservationDate: sortedDays[sortedDays.length - 1] || null,
    calendarSpanDays: daysBetween(sortedDays[0] || null, sortedDays[sortedDays.length - 1] || null),
    observationsByDay,
    observationsByRegime,
    observationsByVolatilityRegime,
    observationsByTimeBucket,
    observationsByExpiryContext,
    observationsByEventContext,
    maxSingleDayContributionPct,
    unusualSessionTags: detectUnusualSessionTags(list),
    winRatePct: +((wins / list.length) * 100).toFixed(1),
    netExpectancyUSD: netExpectancyRounded,
    expectancyPctOfCapital: capital ? +((netExpectancy / capital) * 100).toFixed(2) : null,
    profitFactor,
    avgR: avgRRounded,
    avgHoldingTimeMinutes: avg(metrics.map(m => m?.holdingTimeMinutes)),
    returnOnCapitalPct: avg(metrics.map(m => m?.returnOnCapitalPct)),
    returnOnCapitalPerHourPct: avg(metrics.map(m => m?.returnOnCapitalPerHourPct)),
    expectancyPerRiskUSD: avg(metrics.map(m => m?.pnlPerRiskUSD)),
    avgMFE_INR: avg(metrics.map(m => m?.MFE_INR)),
    avgMAE_INR: avg(metrics.map(m => m?.MAE_INR)),
    drawdownContributionUSD: +list.filter(o => o.netPnlUSD < 0).reduce((sum, o) => sum + o.netPnlUSD, 0).toFixed(2),
    slippageCostDragUSD: avg(metrics.map(m => m?.realizedSlippageUSD)),
    capitalOccupancyMinutes: avg(metrics.map(m => m?.capitalOccupancyMinutes)),
    mandateAnalysis: buildMandateAnalysis(mandate.mandate, mandate.mandateVersion, netExpectancyRounded, profitFactor, payoffRatio, avgRRounded),
    evidenceSummary: buildEvidenceSummary(list)
  };
}

function buildMandateAnalysis(
  mandate: StrategyMandateMetadata,
  mandateVersion: string,
  netExpectancyUSD: number,
  profitFactor: number | null,
  payoffRatio: number | null,
  avgR: number
): MandateAwareAnalysis {
  const verdict = mandate === 'RESEARCH'
    ? 'RESEARCH_ONLY'
    : mandate === 'LEGACY' || mandate === 'UNKNOWN'
      ? 'LEGACY_OR_UNKNOWN_RESTRICTED'
      : mandate === 'ASYMMETRIC'
        ? (netExpectancyUSD > 0 && avgR > 0 && (payoffRatio === null || payoffRatio > 1) ? 'POSITIVE_RESEARCH' : 'NEGATIVE_OR_WEAK_RESEARCH')
        : (netExpectancyUSD > 0 && (profitFactor === null || profitFactor > 1) ? 'POSITIVE_RESEARCH' : 'NEGATIVE_OR_WEAK_RESEARCH');

  const primaryEvidence = mandate === 'ASYMMETRIC'
    ? [`netExpectancyUSD=${netExpectancyUSD}`, `avgR=${avgR}`, `payoffRatio=${payoffRatio ?? 'NA'}`]
    : mandate === 'COMPOUNDER'
      ? [`netExpectancyUSD=${netExpectancyUSD}`, `profitFactor=${profitFactor ?? 'NA'}`]
      : mandate === 'EXCEPTIONAL'
        ? [`netExpectancyUSD=${netExpectancyUSD}`, 'exceptional-management-not-enabled']
        : [`netExpectancyUSD=${netExpectancyUSD}`, 'not-live-eligible-by-mandate'];

  return {
    strategyMandate: mandate,
    mandateVersion,
    researchRankWithinMandate: null,
    verdict,
    liveEligibleFromMandate: false,
    primaryEvidence
  };
}

function mandateSortValue(group: CapitalEfficiencyGroup): number {
  const mandate = group.mandateAnalysis.strategyMandate;
  if (mandate === 'ASYMMETRIC') return group.netExpectancyUSD + group.avgR * 100 + Math.max(0, group.drawdownContributionUSD);
  if (mandate === 'COMPOUNDER') return group.netExpectancyUSD + (group.profitFactor || 0) * 100 + Math.max(0, group.drawdownContributionUSD);
  if (mandate === 'EXCEPTIONAL') return group.netExpectancyUSD + (group.avgMFE_INR || 0);
  return group.netExpectancyUSD;
}

function rankMandateResearchGroups(groups: CapitalEfficiencyGroup[]): CapitalEfficiencyGroup[] {
  for (const mandate of new Set(groups.map(g => g.mandateAnalysis.strategyMandate))) {
    groups
      .filter(group => group.mandateAnalysis.strategyMandate === mandate)
      .sort((a, b) => mandateSortValue(b) - mandateSortValue(a))
      .forEach((group, index) => {
        group.mandateAnalysis.researchRankWithinMandate = index + 1;
      });
  }
  return groups;
}

function buildMandateRankings(groups: CapitalEfficiencyGroup[]): Record<string, CapitalEfficiencyGroup[]> {
  return groups.reduce<Record<string, CapitalEfficiencyGroup[]>>((acc, group) => {
    const key = group.mandateAnalysis.strategyMandate;
    acc[key] = [...(acc[key] || []), group].sort((a, b) =>
      (a.mandateAnalysis.researchRankWithinMandate || 999) - (b.mandateAnalysis.researchRankWithinMandate || 999)
    );
    return acc;
  }, {});
}

function maxBy<T>(items: T[], selector: (item: T) => number | null): T | null {
  return items.reduce<T | null>((best, item) => {
    const value = selector(item);
    if (value === null) return best;
    return !best || value > Number(selector(best)) ? item : best;
  }, null);
}

function minBy<T>(items: T[], selector: (item: T) => number | null): T | null {
  return items.reduce<T | null>((best, item) => {
    const value = selector(item);
    if (value === null) return best;
    return !best || value < Number(selector(best)) ? item : best;
  }, null);
}
