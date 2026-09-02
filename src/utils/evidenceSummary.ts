/**
 * src/utils/evidenceSummary.ts
 *
 * Canonical, read-only reporting fingerprint for a set of evidence outcomes
 * (GG-FB-01). It computes ONE unified `EvidenceSummaryReport` from the trusted
 * outcomes so that every consumer (capital allocation research, exit-learning
 * research, Shadow-exploration buckets, coverage funnel) reports the SAME
 * reconciliation values (unique days, calendar span, single-day concentration,
 * regime distribution, volatility distribution, total trusted count).
 *
 * IMPORTANT: This is REPORTING ONLY. It deliberately does NOT compute a
 * LearningEligibility decision. Each research module keeps its own eligibility
 * decision inputs unchanged so learning/promotion behavior is byte-identical.
 * Here we unify the *report* (patch-through), not the learning decision.
 */

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { istDateKey } from './istClock.js';

export const EVIDENCE_SUMMARY_VERSION = 'EVIDENCE_SUMMARY_V1_2026_09_01';

export interface EvidenceSummaryReport {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  totalTrustedCount: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  regimeDistribution: Record<string, number>;
  volatilityDistribution: Record<string, number>;
  hasOutOfSampleConfirmation: boolean;
}

function istDayKey(timestampMs: number): string {
  return istDateKey(timestampMs);
}

function countBy(list: EmpiricalTradeOutcome[], selector: (o: EmpiricalTradeOutcome) => string): Record<string, number> {
  return list.reduce<Record<string, number>>((acc, o) => {
    const key = selector(o) || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function daysBetween(firstMs: number, lastMs: number): number {
  const a = new Date(firstMs).toISOString().slice(0, 10);
  const b = new Date(lastMs).toISOString().slice(0, 10);
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
}

export function buildEvidenceSummary(outcomes: readonly EmpiricalTradeOutcome[]): EvidenceSummaryReport {
  const trusted = outcomes.filter(isTrustedLearningOutcome);
  const totalTrustedCount = trusted.length;

  const daySet = new Set<string>();
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const o of trusted) {
    daySet.add(istDayKey(o.timestampMs || 0));
    if (o.timestampMs < minTs) minTs = o.timestampMs;
    if (o.timestampMs > maxTs) maxTs = o.timestampMs;
  }

  const observationsByDay = countBy(trusted, o => istDayKey(o.timestampMs || 0));
  const maxSingleDay = Math.max(0, ...Object.values(observationsByDay));
  const maxSingleDayContributionPct =
    trusted.length > 0 ? +((maxSingleDay / trusted.length) * 100).toFixed(1) : 0;

  const regimeDistribution = countBy(trusted, o => o.marketRegime || 'UNKNOWN');
  const volatilityDistribution = countBy(trusted, o => {
    const v = Number((o as any).volatilityPct);
    if (!Number.isFinite(v)) return 'UNKNOWN';
    if (v >= 1.5) return 'HIGH_VOLATILITY';
    if (v >= 1) return 'MEDIUM_VOLATILITY';
    return 'LOW_VOLATILITY';
  });

  return {
    version: EVIDENCE_SUMMARY_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    totalTrustedCount,
    uniqueTradingDays: daySet.size,
    calendarSpanDays: trusted.length > 0 ? Math.max(1, daysBetween(minTs, maxTs)) : 0,
    maxSingleDayContributionPct,
    regimeDistribution,
    volatilityDistribution,
    hasOutOfSampleConfirmation: trusted.some(o => Boolean((o as any).outOfSampleConfirmed))
  };
}
