// src/utils/cohortEdgeGate.ts
// READ-ONLY, evidence-gated SHADOW cohort penalty (recommendation #2).
//
// The measured evidence shows some instrument x direction x regime cohorts are
// confidently negative (e.g. EQUITY L/SHORT, SHORT overall). This module turns
// that measurement into a SMALL, BOUNDED, SHADOW-ONLY ranking penalty that only
// activates when the cohort's expectancy R 95% CI upper bound is clearly below 0
// AND there is an adequate sample. It NEVER blocks a candidate, never affects
// LIVE, and never changes strategy math or eligibility thresholds.

import { bootstrapMeanCI, type MeanCI } from './tradeEdgeAnalysis.js';

export interface CohortEdgeRow {
  instrumentType: string;
  direction: string;
  marketRegime: string;
  rMultiple: number;
  /**
   * Optional option type (CE/PE). When present on OPTION rows the gate is keyed
   * per option side, so long calls and long puts are measured separately. Without
   * it the legacy OPTION-level cohort remains the fallback.
   */
  optionType?: string;
}

export const COHORT_GATE_MIN_N = 20;
export const COHORT_GATE_PENALTY = -3;
export const COHORT_GATE_FLOOR = -5;

export interface CohortEdgeGate {
  key: string;
  n: number;
  expectancyR: number;
  ci: MeanCI;
  verdict: 'NEGATIVE' | 'NEUTRAL' | 'INSUFFICIENT';
}

export function cohortEdgeKey(instrumentType: string, direction: string, regime: string, optionType?: string): string {
  const norm = (v: string, fallback = 'UNKNOWN') => String(v || fallback).toUpperCase().trim() || fallback;
  const inst = norm(instrumentType);
  const opt = norm(optionType || 'NA', 'NA');
  const instrumentKey = inst === 'OPTION' && (opt === 'CE' || opt === 'PE') ? `OPTION:${opt}` : inst;
  return `${instrumentKey}|${norm(direction)}|${norm(regime)}`;
}

/** Key derived from a live signal's fields (instrument/direction/regime). */
export function signalCohortEdgeKey(
  instrumentType: string,
  direction: 'BUY' | 'SELL',
  regime?: string,
  optionType?: string
): string {
  return cohortEdgeKey(instrumentType, direction === 'SELL' ? 'SHORT' : 'LONG', regime || 'UNKNOWN', optionType);
}

export function evaluateCohortGates(rows: readonly CohortEdgeRow[]): CohortEdgeGate[] {
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const key = cohortEdgeKey(r.instrumentType, r.direction, r.marketRegime, r.optionType);
    const list = groups.get(key) ?? [];
    list.push(Number(r.rMultiple) || 0);
    groups.set(key, list);
  }
  const out: CohortEdgeGate[] = [];
  for (const [key, rs] of groups) {
    if (rs.length < COHORT_GATE_MIN_N) {
      out.push({ key, n: rs.length, expectancyR: 0, ci: { mean: 0, low: 0, high: 0, iters: 0 }, verdict: 'INSUFFICIENT' });
      continue;
    }
    const ci = bootstrapMeanCI(rs, { seed: 9091 });
    const verdict: CohortEdgeGate['verdict'] = ci.high < 0 ? 'NEGATIVE' : 'NEUTRAL';
    out.push({ key, n: rs.length, expectancyR: ci.mean, ci, verdict });
  }
  return out.sort((a, b) => a.expectancyR - b.expectancyR);
}

/**
 * Map of cohortKey -> bounded negative GS penalty for confidently-negative
 * cohorts. Empty when nothing is confidently negative (broad exploration intact).
 */
export function computeCohortEdgeGates(rows: readonly CohortEdgeRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of evaluateCohortGates(rows)) {
    if (g.verdict === 'NEGATIVE') {
      out.set(g.key, Math.max(COHORT_GATE_FLOOR, COHORT_GATE_PENALTY));
    }
  }
  return out;
}
