// src/utils/crossSectionalResearch.ts
// CROSS-SECTIONAL RESEARCH — point-in-time peer ranking of otherwise-eligible
// candidates observed at approximately the same decision moment.
//
// This is a RESEARCH capability, not an execution capability. It answers:
//   "Among candidates available at the same decision time, which are
//    exceptional relative to their peers?"
//
// Hard invariants:
//   - Ranking uses ONLY contemporaneously available, decision-time observations.
//   - Outcomes are attached in a SEPARATE call, after the snapshot is frozen.
//     A future outcome can therefore never influence a rank.
//   - Components are transparent and preserved; the composite is a plain mean
//     of the available normalized components so research can decide whether a
//     component actually adds value (a useless/harmful component must be
//     visible as such).
//   - Missing benchmarks/dimensions are marked unavailable, never fabricated.
//   - Nothing here can change LIVE candidate admission, order ranking, sizing,
//     or Alpaca orders: `mayAlterTrading:false` / `researchOnly:true` are
//     stamped on every output and this module imports no execution code.
//
// Reuses the existing cohort/edge statistics (`bootstrapMeanCI`,
// `calculateWilsonScoreInterval`) and the canonical regime labels.

import { bootstrapMeanCI, type MeanCI } from './tradeEdgeAnalysis.js';
import { calculateWilsonScoreInterval } from './probabilityCalibrator.js';
import type { CrossSectionalOosResult, CrossSectionalOosVerdict } from './crossSectionalOos.js';

// Forward/OOS qualification + priority nudges live in a focused sibling module
// (Gap 2). Re-exported here to preserve the public surface of this module.
export {
  buildCrossSectionalPriority,
  crossSectionalPriorityNudge,
  evaluateCrossSectionalOos,
  CROSS_SECTIONAL_PRIORITY_MAX,
  CROSS_SECTIONAL_OOS_MIN_TRAIN_N,
  CROSS_SECTIONAL_OOS_MIN_TEST_N
} from './crossSectionalOos.js';
export type {
  CrossSectionalOosRow,
  CrossSectionalOosResult,
  CrossSectionalOosVerdict
} from './crossSectionalOos.js';

export const CROSS_SECTIONAL_RESEARCH_VERSION = 'CROSS_SECTIONAL_RESEARCH_V1';

export const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_MIN_WINDOW_SIZE = 3;
/** Minimum ranked samples before an edge verdict may leave INSUFFICIENT_EVIDENCE. */
export const CROSS_SECTIONAL_EDGE_MIN_N = 20;
const TOP_PERCENTILE = 0.9;
const BOTTOM_PERCENTILE = 0.1;

export type CrossSectionalDirection = 'LONG' | 'SHORT' | 'UNKNOWN';
export type CrossSectionalEvidenceClass = 'TRUSTED' | 'COUNTERFACTUAL';
export type CrossSectionalCohort = 'QUALIFIED' | 'TOP_DECILE' | 'BOTTOM_DECILE' | 'MIDDLE' | 'UNRANKED';
export type CrossSectionalComponentKey =
  | 'relativeStrength'
  | 'abnormalVolume'
  | 'qualityScore'
  | 'volatility'
  | 'liquidity'
  | 'beta';

export const CROSS_SECTIONAL_COMPONENT_KEYS: readonly CrossSectionalComponentKey[] = [
  'relativeStrength',
  'abnormalVolume',
  'qualityScore',
  'volatility',
  'liquidity',
  'beta'
];

/**
 * A single candidate as observed at decision time. Every numeric field is
 * optional; an absent field is UNKNOWN and is never guessed. There is
 * deliberately NO field here for a future return or outcome.
 */
export interface CrossSectionalObservation {
  candidateId: string;
  symbol: string;
  side: CrossSectionalDirection;
  capturedAtMs: number;
  strategyVersion?: string;
  category?: string;
  marketRegime?: string;
  sessionBucket?: string;
  /** Absolute decision-time quality score (e.g. confluence score). */
  score?: number;
  /** Relative volume vs its own recent average (abnormal volume). */
  rvol?: number;
  /** Direction-adjusted relative return vs a benchmark, if genuinely available. */
  benchmarkRelativeReturnPct?: number;
  /** 14-period ATR as % of price. */
  atrPct?: number;
  /** Bid/ask spread as % of price (lower is better). */
  spreadPct?: number;
  /** Sensitivity to the broad market, if already computed. */
  beta?: number;
}

/** Later outcome, attached AFTER the point-in-time snapshot is frozen. */
export interface CrossSectionalOutcome {
  kind: CrossSectionalEvidenceClass;
  netPnlUSD?: number;
  rMultiple?: number;
  /** Return proxy in % (used for counterfactual "would have" outcomes). */
  pctReturn?: number;
  result?: 'WIN' | 'LOSS' | 'BREAKEVEN' | 'WOULD_HAVE_WON' | 'WOULD_HAVE_LOST' | 'TRACKING' | string;
  mfePct?: number | null;
  maePct?: number | null;
  holdingMins?: number;
  capitalUSD?: number;
  costsUSD?: number;
}

export interface CrossSectionalComponentValue {
  raw: number | null;
  normalized: number | null;
}

export interface CrossSectionalSnapshotEntry {
  candidateId: string;
  symbol: string;
  side: CrossSectionalDirection;
  capturedAtMs: number;
  windowStartMs: number;
  components: Record<CrossSectionalComponentKey, CrossSectionalComponentValue>;
  availableComponents: CrossSectionalComponentKey[];
  composite: number | null;
  percentile: number | null;
  decile: number | null;
  rank: number | null;
  cohort: CrossSectionalCohort;
  strategyVersion?: string;
  category?: string;
  marketRegime?: string;
  sessionBucket?: string;
}

export interface CrossSectionalSnapshot {
  version: string;
  asOfMs: number;
  windowMs: number;
  windowCount: number;
  entries: CrossSectionalSnapshotEntry[];
  ranked: number;
  unranked: number;
  /** Observations dropped because their capturedAtMs was in the future of asOfMs. */
  rejectedFutureInputs: number;
  /** Observation timestamp was not finite and could not be placed in time. */
  rejectedMalformedInputs: number;
  unavailableDimensions: CrossSectionalComponentKey[];
  researchOnly: true;
  mayAlterTrading: false;
  frozen: true;
}

export interface CrossSectionalObservationResult {
  entry: CrossSectionalSnapshotEntry;
  outcome: CrossSectionalOutcome | null;
}

export interface CrossSectionalCohortMetrics {
  cohort: CrossSectionalCohort;
  n: number;
  wins: number;
  winRatePct: number;
  winRateCI: { lowerPct: number; upperPct: number };
  expectancyPct: number;
  expectancyPctCI: MeanCI;
  expectancyUSD: number | null;
  profitFactor: number | null;
  avgR: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
  maxDrawdownPct: number;
  returnOnCapitalPerHourPct: number | null;
  costDragPct: number | null;
  capitalOccupancyUSD: number | null;
  avgHoldingMins: number | null;
  unavailableMetrics: string[];
}

export interface CrossSectionalResearchSection {
  label: string;
  evidenceClass: CrossSectionalEvidenceClass;
  version: string;
  windowCount: number;
  observations: number;
  ranked: number;
  unranked: number;
  groups: CrossSectionalCohortMetrics[];
  edgeVerdict: 'INSUFFICIENT_EVIDENCE' | 'SUPPORTED' | 'NOT_SUPPORTED';
  edgeNote: string;
  researchOnly: true;
  mayAlterTrading: false;
}

export interface CrossSectionalBrainObservation {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  advisoryOnly: true;
  trustedVerdict: CrossSectionalResearchSection['edgeVerdict'] | 'NO_DATA';
  counterfactualVerdict: CrossSectionalResearchSection['edgeVerdict'] | 'NO_DATA';
  /** Genuine forward/OOS verdict. Only SUPPORTED_OOS may influence priority. */
  oosVerdict: CrossSectionalOosVerdict | 'NO_DATA';
  /** True only when OOS-qualified evidence exists; the sole gate for ranking influence. */
  priorityEligible: boolean;
  closedLoopReady: boolean;
  note: string;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      const child = (value as Record<string, unknown>)[key];
      if (child && typeof child === 'object') deepFreeze(child);
    }
  }
  return value;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Direction adjustment for a benchmark-relative return: for a LONG, positive
 * relative strength is favorable; for a SHORT, negative relative strength is
 * favorable (the name is weak relative to its peers). UNKNOWN side is left
 * unadjusted so an unknown direction never manufactures a signal.
 */
export function directionalRelativeStrength(relativeReturnPct: number | undefined, side: CrossSectionalDirection): number | null {
  if (!isFiniteNumber(relativeReturnPct)) return null;
  if (side === 'SHORT') return -relativeReturnPct;
  return relativeReturnPct;
}

function rawComponentValue(obs: CrossSectionalObservation, key: CrossSectionalComponentKey): number | null {
  switch (key) {
    case 'relativeStrength':
      return directionalRelativeStrength(obs.benchmarkRelativeReturnPct, obs.side);
    case 'abnormalVolume':
      return isFiniteNumber(obs.rvol) ? obs.rvol : null;
    case 'qualityScore':
      return isFiniteNumber(obs.score) ? obs.score : null;
    case 'volatility':
      return isFiniteNumber(obs.atrPct) ? obs.atrPct : null;
    case 'liquidity':
      return isFiniteNumber(obs.spreadPct) ? obs.spreadPct : null;
    case 'beta':
      return isFiniteNumber(obs.beta) ? obs.beta : null;
    default:
      return null;
  }
}

/** Lower spread = better liquidity, so the normalized liquidity score is inverted. */
function orientNormalized(key: CrossSectionalComponentKey, normalized: number): number {
  return key === 'liquidity' ? 1 - normalized : normalized;
}

function round4(v: number): number {
  return +v.toFixed(4);
}

/**
 * Percentile-normalize values to [0,1] using the AVERAGE rank (fractional rank)
 * of each value over ALL peers, not the index among unique values. The previous
 * unique-index form collapsed ties onto the extremes: if 9 peers shared a value
 * and 1 differed, the 9 tied peers all received 0 (or 1) and were mislabeled
 * TOP/BOTTOM_DECILE, distorting the rank and the persisted OOS population.
 * Financial inputs tie often (default rvol, identical spreads), so ties must
 * share a mid-rank. A single distinct value maps to the neutral 0.5.
 */
function percentileNormalize(values: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  const n = values.length;
  if (n === 0) return out;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sortedUnique = [...counts.keys()].sort((a, b) => a - b);
  if (sortedUnique.length === 1) {
    out.set(sortedUnique[0], 0.5);
    return out;
  }
  let countLess = 0;
  for (const v of sortedUnique) {
    const tied = counts.get(v) as number;
    const averageIndex = countLess + (tied - 1) / 2;
    out.set(v, averageIndex / (n - 1));
    countLess += tied;
  }
  return out;
}

/**
 * Build a frozen point-in-time cross-sectional snapshot. Observations are
 * grouped into decision windows; each component is percentile-normalized within
 * its window and the composite is the mean of the available normalized
 * components. No outcome ever enters this function.
 */
export function buildCrossSectionalSnapshot(
  observations: readonly CrossSectionalObservation[],
  opts: { windowMs?: number; asOfMs?: number; minWindowSize?: number } = {}
): CrossSectionalSnapshot {
  const windowMs = isFiniteNumber(opts.windowMs) && opts.windowMs > 0 ? opts.windowMs : DEFAULT_WINDOW_MS;
  const asOfMs = isFiniteNumber(opts.asOfMs) ? opts.asOfMs : Date.now();
  const minWindowSize = isFiniteNumber(opts.minWindowSize) && opts.minWindowSize > 0 ? Math.floor(opts.minWindowSize) : DEFAULT_MIN_WINDOW_SIZE;

  let rejectedFutureInputs = 0;
  let rejectedMalformedInputs = 0;
  const byWindow = new Map<number, CrossSectionalObservation[]>();

  for (const obs of observations || []) {
    if (!obs || !isFiniteNumber(obs.capturedAtMs)) {
      rejectedMalformedInputs += 1;
      continue;
    }
    // NO-LOOKAHEAD: an observation timestamped after the as-of instant is future
    // data and is refused, not silently ranked on present peers.
    if (obs.capturedAtMs > asOfMs) {
      rejectedFutureInputs += 1;
      continue;
    }
    const windowStartMs = Math.floor(obs.capturedAtMs / windowMs) * windowMs;
    const list = byWindow.get(windowStartMs);
    if (list) list.push(obs);
    else byWindow.set(windowStartMs, [obs]);
  }

  const entries: CrossSectionalSnapshotEntry[] = [];
  const dimensionSeen = new Set<CrossSectionalComponentKey>();

  for (const windowStartMs of [...byWindow.keys()].sort((a, b) => a - b)) {
    const windowObs = byWindow.get(windowStartMs) as CrossSectionalObservation[];
    const largeEnough = windowObs.length >= minWindowSize;

    // Normalize each component across the window (contemporaneous peers only).
    const normalizedByKey = new Map<CrossSectionalComponentKey, Map<number, number>>();
    for (const key of CROSS_SECTIONAL_COMPONENT_KEYS) {
      const raws = windowObs
        .map((o) => rawComponentValue(o, key))
        .filter((v): v is number => v !== null);
      if (raws.length > 0) dimensionSeen.add(key);
      normalizedByKey.set(key, percentileNormalize(raws));
    }

    const windowEntries: CrossSectionalSnapshotEntry[] = windowObs.map((obs) => {
      const components = {} as Record<CrossSectionalComponentKey, CrossSectionalComponentValue>;
      const availableComponents: CrossSectionalComponentKey[] = [];
      const normalizedValues: number[] = [];
      for (const key of CROSS_SECTIONAL_COMPONENT_KEYS) {
        const raw = rawComponentValue(obs, key);
        let normalized: number | null = null;
        if (raw !== null && largeEnough) {
          const lookup = normalizedByKey.get(key) as Map<number, number>;
          const hit = lookup.get(raw);
          if (hit !== undefined) {
            normalized = round4(orientNormalized(key, hit));
            normalizedValues.push(normalized);
            availableComponents.push(key);
          }
        }
        components[key] = { raw, normalized };
      }
      const composite = normalizedValues.length > 0
        ? round4(normalizedValues.reduce((a, b) => a + b, 0) / normalizedValues.length)
        : null;
      return {
        candidateId: obs.candidateId,
        symbol: obs.symbol,
        side: obs.side,
        capturedAtMs: obs.capturedAtMs,
        windowStartMs,
        components,
        availableComponents,
        composite,
        percentile: null,
        decile: null,
        rank: null,
        cohort: composite === null ? 'UNRANKED' : 'MIDDLE',
        strategyVersion: obs.strategyVersion,
        category: obs.category,
        marketRegime: obs.marketRegime,
        sessionBucket: obs.sessionBucket
      };
    });

    // Deterministic rank: score desc, then symbol asc, then candidateId asc.
    const rankable = windowEntries
      .filter((e) => e.composite !== null)
      .sort((a, b) => (b.composite as number) - (a.composite as number) || a.symbol.localeCompare(b.symbol) || a.candidateId.localeCompare(b.candidateId));
    const m = rankable.length;
    rankable.forEach((entry, index) => {
      entry.rank = index + 1;
      const percentile = m > 1 ? (m - (index + 1)) / (m - 1) : 1;
      entry.percentile = round4(percentile);
      entry.decile = Math.min(10, Math.max(1, Math.ceil(percentile * 10) || 1));
      entry.cohort = percentile >= TOP_PERCENTILE ? 'TOP_DECILE' : percentile <= BOTTOM_PERCENTILE ? 'BOTTOM_DECILE' : 'MIDDLE';
    });
    entries.push(...windowEntries);
  }

  const ranked = entries.filter((e) => e.rank !== null).length;
  const snapshot: CrossSectionalSnapshot = {
    version: CROSS_SECTIONAL_RESEARCH_VERSION,
    asOfMs,
    windowMs,
    windowCount: byWindow.size,
    entries,
    ranked,
    unranked: entries.length - ranked,
    rejectedFutureInputs,
    rejectedMalformedInputs,
    unavailableDimensions: CROSS_SECTIONAL_COMPONENT_KEYS.filter((k) => !dimensionSeen.has(k)),
    researchOnly: true,
    mayAlterTrading: false,
    frozen: true
  };
  return deepFreeze(snapshot);
}

/**
 * Attach later outcomes to a frozen snapshot. Kept separate from ranking on
 * purpose: a snapshot's ranks cannot be recomputed here, only decorated.
 */
export function attachCrossSectionalOutcomes(
  snapshot: CrossSectionalSnapshot,
  outcomesByCandidateId: Readonly<Record<string, CrossSectionalOutcome | undefined>>
): CrossSectionalObservationResult[] {
  return snapshot.entries.map((entry) => ({
    entry,
    outcome: outcomesByCandidateId[entry.candidateId] ?? null
  }));
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function drawdownPct(rows: readonly { entry: CrossSectionalSnapshotEntry; pct: number }[]): number {
  const ordered = [...rows].sort((a, b) => a.entry.capturedAtMs - b.entry.capturedAtMs);
  let equity = 1;
  let peak = 1;
  let maxDd = 0;
  for (const row of ordered) {
    equity *= 1 + row.pct / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? (peak - equity) / peak : 0;
    if (dd > maxDd) maxDd = dd;
  }
  return +(maxDd * 100).toFixed(4);
}

interface MetricRow {
  entry: CrossSectionalSnapshotEntry;
  outcome: CrossSectionalOutcome;
  pct: number;
  netUsd: number | null;
  isWin: boolean;
  r: number | null;
}

function toMetricRow(result: CrossSectionalObservationResult): MetricRow | null {
  const o = result.outcome;
  if (!o) return null;
  const win = o.result === 'WIN' || o.result === 'WOULD_HAVE_WON';
  const loss = o.result === 'LOSS' || o.result === 'WOULD_HAVE_LOST';
  const isWin = win || (!loss && isFiniteNumber(o.netPnlUSD) && o.netPnlUSD > 0) || (!loss && isFiniteNumber(o.pctReturn) && o.pctReturn > 0);
  const pct = isFiniteNumber(o.pctReturn)
    ? o.pctReturn
    : isFiniteNumber(o.netPnlUSD) && isFiniteNumber(o.capitalUSD) && o.capitalUSD > 0
      ? +((o.netPnlUSD / o.capitalUSD) * 100).toFixed(4)
      : isFiniteNumber(o.netPnlUSD)
        ? o.netPnlUSD
        : 0;
  return {
    entry: result.entry,
    outcome: o,
    pct,
    netUsd: isFiniteNumber(o.netPnlUSD) ? o.netPnlUSD : null,
    isWin,
    r: isFiniteNumber(o.rMultiple) ? o.rMultiple : null
  };
}

function computeCohortMetrics(cohort: CrossSectionalCohort, rows: readonly MetricRow[]): CrossSectionalCohortMetrics {
  const unavailableMetrics: string[] = [];
  const pcts = rows.map((r) => r.pct);
  const wins = rows.filter((r) => r.isWin).length;
  const ci = calculateWilsonScoreInterval(wins, rows.length);
  const usd = rows.map((r) => r.netUsd).filter((v): v is number => v !== null);
  const rs = rows.map((r) => r.r).filter((v): v is number => v !== null);
  const mfe = rows.map((r) => r.outcome.mfePct).filter((v): v is number => isFiniteNumber(v));
  const mae = rows.map((r) => r.outcome.maePct).filter((v): v is number => isFiniteNumber(v));
  const hold = rows.map((r) => r.outcome.holdingMins).filter((v): v is number => isFiniteNumber(v));
  const capital = rows.map((r) => r.outcome.capitalUSD).filter((v): v is number => isFiniteNumber(v));
  const costs = rows.map((r) => r.outcome.costsUSD).filter((v): v is number => isFiniteNumber(v));

  const expectancyUSD = usd.length > 0 ? +mean(usd).toFixed(4) : null;
  if (expectancyUSD === null) unavailableMetrics.push('expectancyUSD');
  const primary = usd.length > 0 ? usd : pcts;
  const grossWin = primary.filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(primary.filter((v) => v < 0).reduce((a, b) => a + b, 0));
  const profitFactor = grossLoss > 0 ? +(grossWin / grossLoss).toFixed(4) : null;
  if (profitFactor === null) unavailableMetrics.push('profitFactor');
  const avgR = rs.length > 0 ? +mean(rs).toFixed(4) : null;
  if (avgR === null) unavailableMetrics.push('avgR');
  const avgMfePct = mfe.length > 0 ? +mean(mfe).toFixed(4) : null;
  if (avgMfePct === null) unavailableMetrics.push('avgMfePct');
  const avgMaePct = mae.length > 0 ? +mean(mae).toFixed(4) : null;
  if (avgMaePct === null) unavailableMetrics.push('avgMaePct');
  const avgHoldingMins = hold.length > 0 ? +mean(hold).toFixed(2) : null;
  if (avgHoldingMins === null) unavailableMetrics.push('avgHoldingMins');
  const capitalOccupancyUSD = capital.length > 0 ? +mean(capital).toFixed(2) : null;
  if (capitalOccupancyUSD === null) unavailableMetrics.push('capitalOccupancyUSD');
  const totalCosts = costs.reduce((a, b) => a + b, 0);
  const totalGrossAbs = usd.reduce((a, b) => a + Math.abs(b), 0);
  const costDragPct = totalCosts > 0 && totalGrossAbs > 0 ? +((totalCosts / totalGrossAbs) * 100).toFixed(4) : null;
  if (costDragPct === null) unavailableMetrics.push('costDragPct');
  const expectancyPct = +mean(pcts).toFixed(4);
  const returnOnCapitalPerHourPct =
    avgHoldingMins && avgHoldingMins > 0 ? +(expectancyPct / (avgHoldingMins / 60)).toFixed(4) : null;
  if (returnOnCapitalPerHourPct === null) unavailableMetrics.push('returnOnCapitalPerHourPct');

  return {
    cohort,
    n: rows.length,
    wins,
    winRatePct: rows.length ? +((100 * wins) / rows.length).toFixed(2) : 0,
    winRateCI: { lowerPct: +ci.lowerPct.toFixed(2), upperPct: +ci.upperPct.toFixed(2) },
    expectancyPct,
    expectancyPctCI: bootstrapMeanCI(pcts, { seed: 9161 }),
    expectancyUSD,
    profitFactor,
    avgR,
    avgMfePct,
    avgMaePct,
    maxDrawdownPct: drawdownPct(rows.map((r) => ({ entry: r.entry, pct: r.pct }))),
    returnOnCapitalPerHourPct,
    costDragPct,
    capitalOccupancyUSD,
    avgHoldingMins,
    unavailableMetrics
  };
}

function emptyMetrics(cohort: CrossSectionalCohort): CrossSectionalCohortMetrics {
  return computeCohortMetrics(cohort, []);
}

function verdictFor(top: CrossSectionalCohortMetrics, bottom: CrossSectionalCohortMetrics, ranked: number): {
  verdict: CrossSectionalResearchSection['edgeVerdict'];
  note: string;
} {
  if (ranked < CROSS_SECTIONAL_EDGE_MIN_N || top.n < CROSS_SECTIONAL_EDGE_MIN_N || bottom.n < CROSS_SECTIONAL_EDGE_MIN_N) {
    return {
      verdict: 'INSUFFICIENT_EVIDENCE',
      note: `Insufficient ranked samples (ranked=${ranked}, topN=${top.n}, bottomN=${bottom.n}; require ${CROSS_SECTIONAL_EDGE_MIN_N} each). Research only.`
    };
  }
  if (top.expectancyPctCI.low > bottom.expectancyPctCI.high) {
    return {
      verdict: 'SUPPORTED',
      note: `Top-decile expectancy (${top.expectancyPct}% [${top.expectancyPctCI.low},${top.expectancyPctCI.high}]) exceeds bottom-decile (${bottom.expectancyPct}% [${bottom.expectancyPctCI.low},${bottom.expectancyPctCI.high}]). In-sample signal only; requires out-of-sample confirmation before any LIVE use.`
    };
  }
  if (top.expectancyPctCI.high < bottom.expectancyPctCI.low) {
    return {
      verdict: 'NOT_SUPPORTED',
      note: `Top-decile underperforms bottom-decile (top ${top.expectancyPct}% vs bottom ${bottom.expectancyPct}%). The ranking component set does not add edge here.`
    };
  }
  return {
    verdict: 'INSUFFICIENT_EVIDENCE',
    note: 'Top- and bottom-decile confidence intervals overlap; rank effectiveness is not demonstrated.'
  };
}

/**
 * Evaluate rank effectiveness for one evidence class. TRUSTED and
 * COUNTERFACTUAL populations must be evaluated separately so counterfactual
 * "would have" data can never be read as provider evidence.
 */
export function evaluateCrossSectionalCohorts(input: {
  label: string;
  evidenceClass: CrossSectionalEvidenceClass;
  snapshot: CrossSectionalSnapshot;
  results: readonly CrossSectionalObservationResult[];
}): CrossSectionalResearchSection {
  const metricRows = input.results.map(toMetricRow).filter((r): r is MetricRow => r !== null);
  const byCohort = (cohort: CrossSectionalCohort) =>
    cohort === 'QUALIFIED' ? metricRows : metricRows.filter((r) => r.entry.cohort === cohort);

  const qualified = computeCohortMetrics('QUALIFIED', byCohort('QUALIFIED'));
  const top = computeCohortMetrics('TOP_DECILE', byCohort('TOP_DECILE'));
  const bottom = computeCohortMetrics('BOTTOM_DECILE', byCohort('BOTTOM_DECILE'));
  const middle = computeCohortMetrics('MIDDLE', byCohort('MIDDLE'));
  const unranked = computeCohortMetrics('UNRANKED', byCohort('UNRANKED'));

  const { verdict, note } = verdictFor(top, bottom, input.snapshot.ranked);
  return {
    label: input.label,
    evidenceClass: input.evidenceClass,
    version: CROSS_SECTIONAL_RESEARCH_VERSION,
    windowCount: input.snapshot.windowCount,
    observations: input.snapshot.entries.length,
    ranked: input.snapshot.ranked,
    unranked: input.snapshot.unranked,
    groups: [qualified, top, bottom, middle, unranked],
    edgeVerdict: verdict,
    edgeNote: note,
    researchOnly: true,
    mayAlterTrading: false
  };
}

/**
 * Immutable decision-time cross-sectional result persisted WITH the trusted
 * outcome (Gap 1). It records exactly what MarineDrive knew and ranked at the
 * decision instant; a legacy outcome without it stays UNRANKED/UNKNOWN and is
 * never backfilled from later market data.
 */
export interface CrossSectionalPersistedContext {
  version: string;
  candidateId: string;
  symbol: string;
  capturedAtMs: number;
  windowStartMs: number;
  /** Contemporaneous eligible peers ranked in the same decision window. */
  peerCount: number;
  composite: number | null;
  rank: number | null;
  percentile: number | null;
  decile: number | null;
  cohort: CrossSectionalCohort;
  components: Record<CrossSectionalComponentKey, CrossSectionalComponentValue>;
  availableComponents: CrossSectionalComponentKey[];
  /** Dimensions that were genuinely absent at decision time (never guessed). */
  missingDimensions: CrossSectionalComponentKey[];
  side: CrossSectionalDirection;
  marketRegime?: string;
  sessionBucket?: string;
  strategyVersion?: string;
  category?: string;
}

/** Freeze one snapshot entry into the durable context persisted with the outcome. */
export function buildCrossSectionalPersistedContext(
  entry: CrossSectionalSnapshotEntry,
  snapshot: CrossSectionalSnapshot
): CrossSectionalPersistedContext {
  const peerCount = snapshot.entries.filter((e) => e.windowStartMs === entry.windowStartMs).length;
  const missingDimensions = CROSS_SECTIONAL_COMPONENT_KEYS.filter((k) => entry.components[k].raw === null);
  return deepFreeze({
    version: CROSS_SECTIONAL_RESEARCH_VERSION,
    candidateId: entry.candidateId,
    symbol: entry.symbol,
    capturedAtMs: entry.capturedAtMs,
    windowStartMs: entry.windowStartMs,
    peerCount,
    composite: entry.composite,
    rank: entry.rank,
    percentile: entry.percentile,
    decile: entry.decile,
    cohort: entry.cohort,
    components: entry.components,
    availableComponents: entry.availableComponents,
    missingDimensions,
    side: entry.side,
    marketRegime: entry.marketRegime,
    sessionBucket: entry.sessionBucket,
    strategyVersion: entry.strategyVersion,
    category: entry.category
  });
}

function contextToEntry(context: CrossSectionalPersistedContext): CrossSectionalSnapshotEntry {
  return {
    candidateId: context.candidateId,
    symbol: context.symbol,
    side: context.side,
    capturedAtMs: context.capturedAtMs,
    windowStartMs: context.windowStartMs,
    components: context.components,
    availableComponents: context.availableComponents,
    composite: context.composite,
    percentile: context.percentile,
    decile: context.decile,
    rank: context.rank,
    cohort: context.cohort,
    strategyVersion: context.strategyVersion,
    category: context.category,
    marketRegime: context.marketRegime,
    sessionBucket: context.sessionBucket
  };
}

/**
 * Evaluate cohort metrics from PERSISTED decision-time contexts (Gap 1). Rank
 * and cohort come from what was frozen at decision time; the outcome is the
 * value that was unknown then. No reranking against later peers occurs.
 */
export function evaluatePersistedCrossSectional(input: {
  label: string;
  evidenceClass: CrossSectionalEvidenceClass;
  rows: readonly { context: CrossSectionalPersistedContext; outcome: CrossSectionalOutcome }[];
}): CrossSectionalResearchSection {
  const entries = input.rows.map((r) => contextToEntry(r.context));
  const results: CrossSectionalObservationResult[] = input.rows.map((r, i) => ({ entry: entries[i], outcome: r.outcome }));
  const ranked = entries.filter((e) => e.rank !== null).length;
  const snapshot: CrossSectionalSnapshot = {
    version: CROSS_SECTIONAL_RESEARCH_VERSION,
    asOfMs: 0,
    windowMs: DEFAULT_WINDOW_MS,
    windowCount: new Set(entries.map((e) => e.windowStartMs)).size,
    entries,
    ranked,
    unranked: entries.length - ranked,
    rejectedFutureInputs: 0,
    rejectedMalformedInputs: 0,
    unavailableDimensions: [],
    researchOnly: true,
    mayAlterTrading: false,
    frozen: true
  };
  return evaluateCrossSectionalCohorts({
    label: input.label,
    evidenceClass: input.evidenceClass,
    snapshot,
    results
  });
}

/** A tiny read-only summary the Brain can surface without acting on it. */
export function buildCrossSectionalBrainObservation(input: {
  trusted?: CrossSectionalResearchSection | null;
  counterfactual?: CrossSectionalResearchSection | null;
  oos?: CrossSectionalOosResult | null;
}): CrossSectionalBrainObservation {
  const trusted = input.trusted ?? null;
  const counterfactual = input.counterfactual ?? null;
  const oos = input.oos ?? null;
  const trustedHasData = !!trusted && trusted.ranked > 0;
  const cfHasData = !!counterfactual && counterfactual.ranked > 0;
  const priorityEligible = oos?.verdict === 'SUPPORTED_OOS';
  return {
    version: CROSS_SECTIONAL_RESEARCH_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    advisoryOnly: true,
    trustedVerdict: trusted ? trusted.edgeVerdict : 'NO_DATA',
    counterfactualVerdict: counterfactual ? counterfactual.edgeVerdict : 'NO_DATA',
    oosVerdict: oos ? oos.verdict : 'NO_DATA',
    priorityEligible,
    closedLoopReady: trustedHasData && cfHasData && priorityEligible,
    note: priorityEligible
      ? 'OOS-qualified cross-sectional evidence may reorder otherwise-qualified candidates (bounded, SHADOW-only). It cannot create or rescue a trade.'
      : trustedHasData
        ? `Ranking observed on trusted outcomes but OOS verdict is ${oos ? oos.verdict : 'NO_DATA'}; candidate order is unchanged.`
        : 'No decision-time cross-sectional contexts are persisted on trusted outcomes yet; ranking remains advisory and cannot demonstrate edge. Counterfactual (rejected-candidate) research may still be available.'
  };
}

export function emptyCohortMetrics(cohort: CrossSectionalCohort): CrossSectionalCohortMetrics {
  return emptyMetrics(cohort);
}
