// src/utils/tradeEdgeAnalysis.ts
// READ-ONLY edge measurement over trusted Shadow/Paper outcomes (Phases 1 & 3).
//
// Answers, without touching execution:
//   1. What is the point estimate of edge (USD + R) and its uncertainty (bootstrap CI)?
//   2. Is profit concentrated in a few trades? (alpha vs luck)
//   3. Is there directional excursion asymmetry (entry skill) or just beta?
//   4. Where does the edge live by regime / direction / instrument / strategy?
//
// Everything here is pure and deterministic (seeded bootstrap). It NEVER changes
// trading, ranking, eligibility, or persistence.

import { calculateWilsonScoreInterval } from './probabilityCalibrator.js';

export interface EdgeOutcome {
  id: string;
  symbol: string;
  strategyVersion: string;
  instrumentType: string;
  direction: 'LONG' | 'SHORT';
  marketRegime: string;
  netPnlUSD: number;
  grossPnlUSD: number;
  costsUSD: number;
  rMultiple: number;
  mfePct: number | null;
  maePct: number | null;
  timestampMs: number;
}

export interface EdgeStats {
  n: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  winRateCI: { lowerPct: number; upperPct: number };
  netPnlUSD: number;
  grossPnlUSD: number;
  costsUSD: number;
  avgNetUSD: number;
  avgR: number;
  profitFactor: number | null;
  nearBreakevenPct: number;
}

export interface MeanCI {
  mean: number;
  low: number;
  high: number;
  iters: number;
}

export interface ConcentrationReport {
  top1SharePct: number;
  top3SharePct: number;
  hhi: number;
  netFromBestTradeUSD: number;
  netPnlUSD: number;
}

export interface ExcursionAsymmetry {
  observed: number;
  avgMfePct: number | null;
  avgMaePct: number | null;
  avgAbsMaePct: number | null;
  /** MFE / |MAE|. >1 suggests the position direction was right more often than not. */
  ratio: number | null;
  verdict: 'DIRECTIONAL_TILT' | 'SYMMETRIC' | 'INSUFFICIENT';
}

export interface CohortRow {
  key: string;
  n: number;
  netPnlUSD: number;
  winRatePct: number;
  expectancyUSD: number;
  expectancyR: number;
  expectancyCI: MeanCI | null;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Deterministic PRNG so bootstrap CIs are reproducible across runs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile bootstrap CI for a sample mean. Deterministic given `seed`. */
export function bootstrapMeanCI(
  values: readonly number[],
  opts: { iters?: number; seed?: number; alpha?: number } = {}
): MeanCI {
  const iters = Math.max(1, Math.floor(opts.iters ?? 2000));
  const alpha = Math.min(0.5, Math.max(0.001, opts.alpha ?? 0.05));
  if (values.length === 0) return { mean: 0, low: 0, high: 0, iters: 0 };
  const m = mean(values);
  const rnd = mulberry32(opts.seed ?? 1234567);
  const means: number[] = new Array(iters);
  for (let i = 0; i < iters; i++) {
    let sum = 0;
    for (let j = 0; j < values.length; j++) sum += values[Math.floor(rnd() * values.length)];
    means[i] = sum / values.length;
  }
  means.sort((a, b) => a - b);
  const loIdx = Math.max(0, Math.min(iters - 1, Math.floor((alpha / 2) * iters)));
  const hiIdx = Math.max(0, Math.min(iters - 1, Math.ceil((1 - alpha / 2) * iters) - 1));
  return { mean: +m.toFixed(4), low: +means[loIdx].toFixed(4), high: +means[hiIdx].toFixed(4), iters };
}

export function summarizeEdge(records: readonly EdgeOutcome[]): EdgeStats {
  const n = records.length;
  const nets = records.map((r) => num(r.netPnlUSD));
  const rs = records.map((r) => num(r.rMultiple));
  const wins = nets.filter((v) => v > 0).length;
  const losses = nets.filter((v) => v < 0).length;
  const breakevens = n - wins - losses;
  const grossWins = nets.filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const grossLosses = Math.abs(nets.filter((v) => v < 0).reduce((a, b) => a + b, 0));
  const nearBreakeven = nets.filter((v) => Math.abs(v) <= 10).length;
  const ci = calculateWilsonScoreInterval(wins, n);
  return {
    n,
    wins,
    losses,
    breakevens,
    winRatePct: n ? +((100 * wins) / n).toFixed(1) : 0,
    winRateCI: { lowerPct: +ci.lowerPct.toFixed(1), upperPct: +ci.upperPct.toFixed(1) },
    netPnlUSD: +nets.reduce((a, b) => a + b, 0).toFixed(2),
    grossPnlUSD: +records.reduce((a, r) => a + num(r.grossPnlUSD), 0).toFixed(2),
    costsUSD: +records.reduce((a, r) => a + num(r.costsUSD), 0).toFixed(2),
    avgNetUSD: +mean(nets).toFixed(4),
    avgR: +mean(rs).toFixed(4),
    profitFactor: grossLosses > 0 ? +(grossWins / grossLosses).toFixed(3) : null,
    nearBreakevenPct: n ? +((100 * nearBreakeven) / n).toFixed(1) : 0
  };
}

export function concentration(records: readonly EdgeOutcome[]): ConcentrationReport {
  const nets = records.map((r) => num(r.netPnlUSD));
  const total = nets.reduce((a, b) => a + b, 0);
  const sorted = [...nets].sort((a, b) => b - a);
  const top1 = sorted[0] ?? 0;
  const top3 = sorted.slice(0, 3).reduce((a, b) => a + b, 0);
  const positive = nets.filter((v) => v > 0);
  const positiveSum = positive.reduce((a, b) => a + b, 0);
  const hhi = positiveSum > 0
    ? +positive.reduce((a, v) => a + (v / positiveSum) ** 2, 0).toFixed(4)
    : 0;
  const share = (v: number) => (total !== 0 ? +((100 * v) / total).toFixed(1) : 0);
  return { top1SharePct: share(top1), top3SharePct: share(top3), hhi, netFromBestTradeUSD: +top1.toFixed(2), netPnlUSD: +total.toFixed(2) };
}

/**
 * MFE/|MAE| asymmetry. MFE and MAE are direction-relative excursions, so a
 * directionless (random) entry over a symmetric path has E[MFE] ≈ E[|MAE|].
 * A ratio well above 1 is consistent with directional skill — but it is ALSO
 * what a trend/beta regime produces, so read it together with `byRegime`.
 */
export function directionalExcursionAsymmetry(records: readonly EdgeOutcome[]): ExcursionAsymmetry {
  const mfe: number[] = [];
  const maeAbs: number[] = [];
  for (const r of records) {
    if (r.mfePct === null || r.maePct === null) continue;
    mfe.push(num(r.mfePct));
    maeAbs.push(Math.abs(num(r.maePct)));
  }
  const observed = mfe.length;
  if (observed < 10) {
    return { observed, avgMfePct: null, avgMaePct: null, avgAbsMaePct: null, ratio: null, verdict: 'INSUFFICIENT' };
  }
  const avgMfe = mean(mfe);
  const avgMae = mean(records.filter((r) => r.maePct !== null).map((r) => num(r.maePct)));
  const avgAbsMae = mean(maeAbs);
  const ratio = avgAbsMae > 0 ? +(avgMfe / avgAbsMae).toFixed(3) : null;
  const verdict = ratio === null ? 'INSUFFICIENT' : ratio >= 1.15 ? 'DIRECTIONAL_TILT' : 'SYMMETRIC';
  return {
    observed,
    avgMfePct: +avgMfe.toFixed(2),
    avgMaePct: +avgMae.toFixed(2),
    avgAbsMaePct: +avgAbsMae.toFixed(2),
    ratio,
    verdict
  };
}

export function cohortReport(
  records: readonly EdgeOutcome[],
  keyFn: (r: EdgeOutcome) => string,
  seed = 4242
): CohortRow[] {
  const groups = new Map<string, EdgeOutcome[]>();
  for (const r of records) {
    const k = keyFn(r) || 'UNKNOWN';
    const list = groups.get(k) ?? [];
    list.push(r);
    groups.set(k, list);
  }
  const out: CohortRow[] = [];
  for (const [key, list] of groups) {
    const nets = list.map((r) => num(r.netPnlUSD));
    const wins = nets.filter((v) => v > 0).length;
    const ci = nets.length >= 5 ? bootstrapMeanCI(nets, { seed: seed + key.length }) : null;
    out.push({
      key,
      n: list.length,
      netPnlUSD: +nets.reduce((a, b) => a + b, 0).toFixed(2),
      winRatePct: list.length ? +((100 * wins) / list.length).toFixed(1) : 0,
      expectancyUSD: +mean(nets).toFixed(4),
      expectancyR: +mean(list.map((r) => num(r.rMultiple))).toFixed(4),
      expectancyCI: ci
    });
  }
  return out.sort((a, b) => a.expectancyUSD - b.expectancyUSD);
}

export function byRegime(records: readonly EdgeOutcome[]): CohortRow[] {
  return cohortReport(records, (r) => r.marketRegime || 'UNKNOWN');
}
export function byDirection(records: readonly EdgeOutcome[]): CohortRow[] {
  return cohortReport(records, (r) => r.direction);
}
export function byInstrument(records: readonly EdgeOutcome[]): CohortRow[] {
  return cohortReport(records, (r) => r.instrumentType || 'UNKNOWN');
}
export function byStrategy(records: readonly EdgeOutcome[]): CohortRow[] {
  return cohortReport(records, (r) => r.strategyVersion || 'UNKNOWN');
}
