// src/utils/marineDriveLitePolicy.ts
// MD-LITE-01: thin, removable LITE decision policy alongside FULL (US/Alpaca).
//
// Ported from GreatWall GW-LITE-01 into the MarineDrive US context. LITE_V1
// differs from FULL only in the strategy universe and the ABSENCE of the optional
// preference/scoring layers. It reuses the exact same engine, market data, fees,
// stops/targets, and safety gates as FULL. FULL is never modified.
//
// Everything here is PURE (no I/O, no state, deterministic) so it is trivially
// testable and removable. Version is frozen: LITE_V1 rules must never change; a
// material change becomes LITE_V2.

export const LITE_POLICY_VERSION = 'LITE_V1';
export const FULL_POLICY_VERSION = 'FULL_V1';
export type DecisionPolicy = 'FULL_V1' | 'LITE_V1';

/**
 * The deliberately small LITE universe: five existing, genuinely wired families
 * (trend, breakout, oscillator reversion, volume breakout, pullback) — one per
 * MarineDrive strategy group. Do not add strategies here without bumping to
 * LITE_V2.
 */
export const LITE_STRATEGY_VERSIONS: readonly string[] = [
  'EMA_CROSS_MOMENTUM_V1', // trend
  'ORB_BREAKOUT_V1', // breakout
  'RSI_DIVERGENCE_V1', // oscillator reversion
  'VOLUME_SPIKE_BREAKOUT_V1', // volume breakout
  'VWAP_PULLBACK_V1' // pullback / level
];

export function isLiteStrategy(strategyVersion: string | null | undefined): boolean {
  return typeof strategyVersion === 'string' && (LITE_STRATEGY_VERSIONS as readonly string[]).includes(strategyVersion);
}

/** Keep only LITE-universe candidates. Never invents, scores, or rejects by research. */
export function selectLiteCandidates<T extends { strategyVersion?: string }>(candidates: readonly T[]): T[] {
  return (candidates || []).filter((c) => isLiteStrategy(c?.strategyVersion));
}

export interface PolicyMetrics {
  candidates: number;
  accepted: number;
  trades: number;
  wins: number;
  grossPnlUSD: number;
  costsUSD: number;
  netPnlUSD: number;
  netExpectancyUSD: number | null;
  profitFactor: number | null;
  maxDrawdownUSD: number;
}

export function emptyPolicyMetrics(): PolicyMetrics {
  return {
    candidates: 0,
    accepted: 0,
    trades: 0,
    wins: 0,
    grossPnlUSD: 0,
    costsUSD: 0,
    netPnlUSD: 0,
    netExpectancyUSD: null,
    profitFactor: null,
    maxDrawdownUSD: 0
  };
}

/** One closed outcome reduced to what a policy comparison needs. */
export interface PolicyClosedOutcome {
  strategyVersion: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  grossPnlUSD: number;
  netPnlUSD: number;
  closedAtMs: number;
}

function round(n: number): number {
  return +(Number.isFinite(n) ? n : 0).toFixed(4);
}

/**
 * Recompute the full policy metrics from a bounded list of closed outcomes.
 * Costs = gross - net (all modeled friction), so it can never be "invented" and
 * never diverges from the engine's own net.
 */
export function policyMetricsFromClosed(closed: readonly PolicyClosedOutcome[]): PolicyMetrics {
  const rows = [...(closed || [])].sort((a, b) => a.closedAtMs - b.closedAtMs);
  const metrics = emptyPolicyMetrics();
  metrics.trades = rows.length;
  let grossProfit = 0;
  let grossLoss = 0;
  let cum = 0;
  let peak = 0;
  let maxDd = 0;
  for (const r of rows) {
    const gross = Number.isFinite(r.grossPnlUSD) ? r.grossPnlUSD : 0;
    const net = Number.isFinite(r.netPnlUSD) ? r.netPnlUSD : 0;
    metrics.grossPnlUSD += gross;
    metrics.costsUSD += gross - net;
    metrics.netPnlUSD += net;
    if (net > 0) {
      metrics.wins += 1;
      grossProfit += net;
    } else if (net < 0) {
      grossLoss += Math.abs(net);
    }
    cum += net;
    if (cum > peak) peak = cum;
    const dd = peak - cum;
    if (dd > maxDd) maxDd = dd;
  }
  metrics.netExpectancyUSD = metrics.trades > 0 ? round(metrics.netPnlUSD / metrics.trades) : null;
  metrics.profitFactor = grossLoss > 0 ? round(grossProfit / grossLoss) : (grossProfit > 0 ? null : null);
  metrics.maxDrawdownUSD = round(maxDd);
  metrics.grossPnlUSD = round(metrics.grossPnlUSD);
  metrics.costsUSD = round(metrics.costsUSD);
  metrics.netPnlUSD = round(metrics.netPnlUSD);
  return metrics;
}

export interface PolicyCompareBuckets {
  bothTraded: number;
  fullOnly: number;
  liteOnly: number;
  bothRejected: number;
}

export function emptyCompareBuckets(): PolicyCompareBuckets {
  return { bothTraded: 0, fullOnly: 0, liteOnly: 0, bothRejected: 0 };
}

function thesisKey(strategyVersion: string, symbol: string, direction: string): string {
  return `${strategyVersion}|${symbol}|${direction.toUpperCase()}`;
}

/**
 * Classify one candidate thesis by which policy opened it this cycle. Pure and
 * deterministic; the caller supplies the opened-thesis sets so no book can observe
 * the other's private state.
 */
export function classifyPolicyOverlap(
  thesis: string,
  fullOpened: ReadonlySet<string>,
  liteOpened: ReadonlySet<string>
): keyof PolicyCompareBuckets {
  const f = fullOpened.has(thesis);
  const l = liteOpened.has(thesis);
  if (f && l) return 'bothTraded';
  if (f) return 'fullOnly';
  if (l) return 'liteOnly';
  return 'bothRejected';
}

export function candidateThesisKey(c: { strategyVersion?: string; symbol?: string; direction?: string }): string {
  return thesisKey(String(c?.strategyVersion ?? ''), String(c?.symbol ?? ''), String(c?.direction ?? ''));
}
