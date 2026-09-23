// src/utils/marineDriveBrainDiagnostics.ts
// MD-BRAIN-01 diagnostics: four operator questions from existing US/Alpaca evidence.
// Display-only. Never alters lifecycle, allocation, LIVE, or risk.
// Q4 uses already-attached Shadow counterfactuals only (no lookahead).

import { computeProfitCaptureRatioPct } from './exitRetentionStudy.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

export const BRAIN_DIAGNOSTICS_VERSION = 'MD_BRAIN_DIAG_V1';
export const BRAIN_MIN_MEANINGFUL_MFE_PCT = 0.3;
export const BRAIN_MIN_CAPTURE_PCT = 50;
export const BRAIN_MIN_CONDITION_N = 5;
export const BRAIN_MIN_FILTER_LABELED = 20;
const MAX_CONDITION_ROWS = 20;

export type BrainDiagVerdict = 'INSUFFICIENT' | 'YES' | 'NO' | 'MIXED';

export interface BrainEntryQuality {
  observed: number;
  unknownMfe: number;
  neverFavorable: number;
  hadFavorable: number;
  verdict: BrainDiagVerdict;
  answer: string;
}

export interface BrainExitGiveback {
  observed: number;
  unknownMfe: number;
  giveback: number;
  captured: number;
  verdict: BrainDiagVerdict;
  answer: string;
}

export interface BrainConditionRow {
  key: string;
  strategyVersion: string;
  regime: string;
  direction: string;
  volatility: string;
  cost: string;
  n: number;
  wins: number;
  netPnlUSD: number;
  expectancyUSD: number;
}

export interface BrainConditionSlice {
  observed: number;
  cohorts: number;
  worst: BrainConditionRow[];
  verdict: BrainDiagVerdict;
  answer: string;
}

/** A selection decision with an optional counterfactual label. No source wired yet. */
export interface BrainFilterDecision {
  outcome: 'ACCEPTED' | 'REJECTED';
  counterfactualNetPnlUSD: number | null;
}

export interface BrainFilterEffect {
  total: number;
  labeled: number;
  accepted: number;
  rejected: number;
  acceptedExpectancyUSD: number | null;
  rejectedExpectancyUSD: number | null;
  missedWinnerRatePct: number;
  falseAcceptanceRatePct: number;
  verdict: BrainDiagVerdict;
  answer: string;
}

export interface BrainDiagnostics {
  version: string;
  mayAlterTrading: false;
  entries: BrainEntryQuality;
  exits: BrainExitGiveback;
  conditions: BrainConditionSlice;
  filter: BrainFilterEffect;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown, fallback = 'UNKNOWN'): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return s || fallback;
}

function cpm(record: Record<string, unknown>): Record<string, unknown> {
  const value = record.capitalProductivityMetrics;
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function mfePctOf(record: Record<string, unknown>): number | null {
  return num(cpm(record).MFE_PCT);
}

function mfeUsdOf(record: Record<string, unknown>): number | null {
  return num(cpm(record).MFE_INR);
}

function directionOf(record: Record<string, unknown>): string {
  const proof = record.evidenceProof as Record<string, unknown> | undefined;
  const raw = str(proof?.direction || record.positionSide || record.direction || '', '');
  const upper = raw.toUpperCase();
  if (upper === 'BUY' || upper === 'LONG') return 'LONG';
  if (upper === 'SELL' || upper === 'SHORT') return 'SHORT';
  return 'UNKNOWN';
}

function realizedPct(record: Record<string, unknown>): number | null {
  const entry = num(record.entryPrice);
  const exit = num(record.exitPrice);
  if (entry === null || exit === null || !(entry > 0)) return null;
  return directionOf(record) === 'SHORT' ? ((entry - exit) / entry) * 100 : ((exit - entry) / entry) * 100;
}

function volBucket(record: Record<string, unknown>): string {
  const v = num(record.volatilityPct);
  if (v === null) return 'UNKNOWN';
  if (v >= 1.5) return 'HIGH';
  if (v <= 0.4) return 'LOW';
  return 'MID';
}

function costBucket(record: Record<string, unknown>): string {
  const fees = num(record.costsUSD) ?? 0;
  const gross = num(record.grossPnlUSD);
  if (!Number.isFinite(fees)) return 'UNKNOWN';
  if (gross === null) return fees > 0 ? 'HIGH' : 'NORMAL';
  if (Math.abs(gross) > 0 && fees >= Math.abs(gross)) return 'HIGH';
  return 'NORMAL';
}

function entryQuality(rows: Record<string, unknown>[]): BrainEntryQuality {
  let unknownMfe = 0;
  let neverFavorable = 0;
  let hadFavorable = 0;
  for (const r of rows) {
    const mfe = mfePctOf(r);
    if (mfe === null) unknownMfe += 1;
    else if (mfe <= 0) neverFavorable += 1;
    else hadFavorable += 1;
  }
  const observed = neverFavorable + hadFavorable;
  let verdict: BrainDiagVerdict = 'INSUFFICIENT';
  let answer = `INSUFFICIENT — ${unknownMfe} closes lack MFE; cannot judge entries.`;
  if (observed > 0) {
    const deadShare = neverFavorable / observed;
    verdict = deadShare >= 0.6 ? 'YES' : deadShare <= 0.2 ? 'NO' : 'MIXED';
    answer = verdict === 'YES'
      ? `YES — ${neverFavorable}/${observed} entries never moved favorably (MFE≤0).`
      : verdict === 'NO'
        ? `NO — ${hadFavorable}/${observed} entries saw favorable MFE.`
        : `MIXED — ${neverFavorable}/${observed} never favorable, ${hadFavorable} did.`;
  }
  return { observed, unknownMfe, neverFavorable, hadFavorable, verdict, answer };
}

function exitGiveback(rows: Record<string, unknown>[]): BrainExitGiveback {
  let unknownMfe = 0;
  let giveback = 0;
  let captured = 0;
  for (const r of rows) {
    const mfe = mfePctOf(r);
    if (mfe === null) {
      unknownMfe += 1;
      continue;
    }
    if (mfe < BRAIN_MIN_MEANINGFUL_MFE_PCT) continue;
    const net = num(r.netPnlUSD) ?? 0;
    const realized = realizedPct(r);
    const capture = computeProfitCaptureRatioPct(mfeUsdOf(r), num(r.netPnlUSD));
    const ruined = net <= 0 || (capture !== null && capture < BRAIN_MIN_CAPTURE_PCT) || (capture === null && realized !== null && realized < 0);
    if (ruined) giveback += 1;
    else captured += 1;
  }
  const observed = giveback + captured;
  let verdict: BrainDiagVerdict = 'INSUFFICIENT';
  let answer = 'INSUFFICIENT — not enough trades with meaningful MFE to judge exits.';
  if (observed > 0) {
    const share = giveback / observed;
    verdict = share >= 0.6 ? 'YES' : share <= 0.2 ? 'NO' : 'MIXED';
    answer = verdict === 'YES'
      ? `YES — ${giveback}/${observed} trades with MFE≥${BRAIN_MIN_MEANINGFUL_MFE_PCT}% gave it back.`
      : verdict === 'NO'
        ? `NO — ${captured}/${observed} kept most of the MFE.`
        : `MIXED — ${giveback}/${observed} givebacks vs ${captured} captured.`;
  }
  return { observed, unknownMfe, giveback, captured, verdict, answer };
}

function conditions(rows: Record<string, unknown>[]): BrainConditionSlice {
  const buckets = new Map<string, BrainConditionRow>();
  for (const r of rows) {
    const strategyVersion = str(r.strategyVersion);
    const regime = str(r.marketRegime);
    const direction = directionOf(r);
    const volatility = volBucket(r);
    const cost = costBucket(r);
    const key = `${strategyVersion}|${regime}|${direction}|${volatility}|${cost}`;
    const net = num(r.netPnlUSD) ?? 0;
    const row = buckets.get(key) ?? {
      key, strategyVersion, regime, direction, volatility, cost, n: 0, wins: 0, netPnlUSD: 0, expectancyUSD: 0
    };
    row.n += 1;
    if (net > 0) row.wins += 1;
    row.netPnlUSD += net;
    buckets.set(key, row);
  }
  const mature = [...buckets.values()]
    .filter((c) => c.n >= BRAIN_MIN_CONDITION_N)
    .map((c) => ({ ...c, netPnlUSD: +c.netPnlUSD.toFixed(4), expectancyUSD: +(c.netPnlUSD / c.n).toFixed(4) }))
    .sort((a, b) => a.expectancyUSD - b.expectancyUSD || b.n - a.n)
    .slice(0, MAX_CONDITION_ROWS);
  const worstNeg = mature.filter((c) => c.expectancyUSD < 0);
  let verdict: BrainDiagVerdict = 'INSUFFICIENT';
  let answer = `INSUFFICIENT — no strategy×regime×direction×vol×cost cohort has N≥${BRAIN_MIN_CONDITION_N}.`;
  if (mature.length > 0) {
    verdict = worstNeg.length > 0 ? 'YES' : 'NO';
    answer = verdict === 'YES'
      ? `YES — ${worstNeg.length} cohort(s) lose after costs (worst ${worstNeg[0].key} E=$${worstNeg[0].expectancyUSD}).`
      : `NO — ${mature.length} mature cohort(s) are non-negative after costs.`;
  }
  return { observed: rows.length, cohorts: mature.length, worst: mature, verdict, answer };
}

function filterEffect(decisions: readonly BrainFilterDecision[]): BrainFilterEffect {
  const list = decisions || [];
  let labeled = 0;
  let accepted = 0;
  let rejected = 0;
  let acceptedLabeled = 0;
  let rejectedLabeled = 0;
  let acceptedNet = 0;
  let rejectedNet = 0;
  let rejectedWinners = 0;
  let acceptedLosers = 0;
  for (const d of list) {
    if (d.outcome === 'ACCEPTED') {
      accepted += 1;
      if (d.counterfactualNetPnlUSD !== null) {
        labeled += 1;
        acceptedLabeled += 1;
        acceptedNet += d.counterfactualNetPnlUSD;
        if (d.counterfactualNetPnlUSD <= 0) acceptedLosers += 1;
      }
    } else {
      rejected += 1;
      if (d.counterfactualNetPnlUSD !== null) {
        labeled += 1;
        rejectedLabeled += 1;
        rejectedNet += d.counterfactualNetPnlUSD;
        if (d.counterfactualNetPnlUSD > 0) rejectedWinners += 1;
      }
    }
  }
  const pct = (n: number, d: number) => (d > 0 ? +((n / d) * 100).toFixed(1) : 0);
  // Expectancy is computed over LABELED samples only. A one-sided set (e.g. only
  // rejected counterfactuals available) yields null on the other side, so the
  // verdict stays INSUFFICIENT rather than falsely claiming the filter helped.
  const acceptedExpectancyUSD = acceptedLabeled > 0 ? +(acceptedNet / acceptedLabeled).toFixed(4) : null;
  const rejectedExpectancyUSD = rejectedLabeled > 0 ? +(rejectedNet / rejectedLabeled).toFixed(4) : null;
  let verdict: BrainDiagVerdict = 'INSUFFICIENT';
  let answer = `INSUFFICIENT — ${labeled} labeled counterfactuals < ${BRAIN_MIN_FILTER_LABELED}.`;
  if (labeled >= BRAIN_MIN_FILTER_LABELED && acceptedExpectancyUSD !== null && rejectedExpectancyUSD !== null) {
    if (acceptedExpectancyUSD > rejectedExpectancyUSD) {
      verdict = 'YES';
      answer = `YES — accepted E=$${acceptedExpectancyUSD} > rejected Shadow E=$${rejectedExpectancyUSD} (labeled ${labeled}).`;
    } else if (acceptedExpectancyUSD < rejectedExpectancyUSD) {
      verdict = 'NO';
      answer = `NO — accepted E=$${acceptedExpectancyUSD} < rejected Shadow E=$${rejectedExpectancyUSD}; filter did not improve the set.`;
    } else {
      verdict = 'MIXED';
      answer = `MIXED — accepted and rejected expectancy both $${acceptedExpectancyUSD}.`;
    }
  }
  return {
    total: list.length,
    labeled,
    accepted,
    rejected,
    acceptedExpectancyUSD,
    rejectedExpectancyUSD,
    missedWinnerRatePct: pct(rejectedWinners, rejectedLabeled),
    falseAcceptanceRatePct: pct(acceptedLosers, acceptedLabeled),
    verdict,
    answer
  };
}

export function computeBrainDiagnostics(
  records: readonly unknown[],
  decisions: readonly BrainFilterDecision[] = []
): BrainDiagnostics {
  const rows = trustedRows(records);
  return {
    version: BRAIN_DIAGNOSTICS_VERSION,
    mayAlterTrading: false,
    entries: entryQuality(rows),
    exits: exitGiveback(rows),
    conditions: conditions(rows),
    filter: filterEffect(decisions)
  };
}

function trustedRows(records: readonly unknown[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const item of records || []) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (!isTrustedLearningOutcome(item as EmpiricalTradeOutcome)) continue;
    rows.push(r);
  }
  return rows;
}

/**
 * Bounded SHADOW-only ranking delta derived from Q3 (bad-condition cohorts).
 * For each strategy with at least one mature (N≥BRAIN_MIN_CONDITION_N)
 * negative-expectancy cohort, emits a fixed small GS penalty. It is only ever
 * applied in SHADOW mode as a tie-break nudge — never blocks a candidate
 * (coverage ordering still dominates) and never affects LIVE ranking.
 */
export const BRAIN_CONDITION_COHORT_RANK_DELTA = -4;
export const BRAIN_ENTRY_QUALITY_RANK_DELTA = -2;
export const BRAIN_EXIT_GIVEBACK_RANK_DELTA = -2;
export const BRAIN_RANK_DELTA_FLOOR = -5;
export const BRAIN_MIN_RANK_N = 5;

export function brainCohortRankDeltas(records: readonly unknown[]): ReadonlyMap<string, number> {
  const slice = conditions(trustedRows(records));
  const out = new Map<string, number>();
  for (const c of slice.worst) {
    if (c.expectancyUSD < 0) out.set(c.strategyVersion, BRAIN_CONDITION_COHORT_RANK_DELTA);
  }
  return out;
}

/**
 * Combined bounded SHADOW-only rank penalty from Q1 (dead entries), Q2 (MFE
 * giveback) and Q3 (bad-condition cohorts), keyed by strategyVersion and
 * clamped to [BRAIN_RANK_DELTA_FLOOR, 0]. Same contract as the Q3-only delta:
 * tie-break only, coverage ordering still dominates, never affects LIVE.
 */
export function brainRankDeltas(records: readonly unknown[]): ReadonlyMap<string, number> {
  const byStrategy = new Map<string, Record<string, unknown>[]>();
  for (const r of trustedRows(records)) {
    const version = str(r.strategyVersion);
    if (!version || version === 'UNKNOWN') continue;
    const list = byStrategy.get(version) ?? [];
    list.push(r);
    byStrategy.set(version, list);
  }
  const cohort = brainCohortRankDeltas(records);
  const out = new Map<string, number>();
  for (const [version, list] of byStrategy) {
    let delta = 0;
    const eq = entryQuality(list);
    if (eq.observed >= BRAIN_MIN_RANK_N && eq.neverFavorable / eq.observed >= 0.6) delta += BRAIN_ENTRY_QUALITY_RANK_DELTA;
    const eg = exitGiveback(list);
    if (eg.observed >= BRAIN_MIN_RANK_N && eg.giveback / eg.observed >= 0.6) delta += BRAIN_EXIT_GIVEBACK_RANK_DELTA;
    if (cohort.has(version)) delta += BRAIN_CONDITION_COHORT_RANK_DELTA;
    if (delta < 0) out.set(version, Math.max(BRAIN_RANK_DELTA_FLOOR, delta));
  }
  return out;
}

/**
 * Q4 gate: when the filter is confidently NOT improving (accepted E < rejected
 * Shadow E over ≥BRAIN_MIN_FILTER_LABELED labeled decisions), damp the Brain's
 * own rank nudges to 0.5x rather than amplifying a filter that is selecting
 * worse than what it rejects. INSUFFICIENT/MIXED/YES leave nudges undamped.
 */
export function brainFilterDamping(decisions: readonly BrainFilterDecision[]): number {
  return filterEffect(decisions).verdict === 'NO' ? 0.5 : 1;
}
