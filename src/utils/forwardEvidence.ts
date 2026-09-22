// src/utils/forwardEvidence.ts
// GGMD-045: forward-looking, regime-conditioned probability research.
//
// Turns accumulated verified Shadow outcomes into research-only signal:
//   - trend alignment (were wins aligned with the prevailing regime trend?)
//   - execution-quality evidence (slippage / spread aggregates from real fills)
//   - strategy deterioration (is recent expectancy degrading vs older history?)
//
// This module is research-only and read-only: it consumes already-recorded
// trusted outcomes and never alters trading, execution, ranking, risk gates, or
// learning eligibility. Every threshold here is for research display only and
// must never loosen a live risk gate or promote a strategy. Insufficient data
// is reported explicitly, never fabricated.

import { isTrustedLearningOutcome } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

const MIN_SAMPLE_FOR_TREND = 10;
const MIN_SAMPLE_FOR_EXECUTION = 5;
const MIN_SAMPLE_FOR_DETERIORATION = 10;

export type TrendAlignment = 'ALIGNED' | 'COUNTER_TREND' | 'NEUTRAL' | 'UNKNOWN';

export interface TrendAlignmentRow {
  alignment: TrendAlignment;
  n: number;
  wins: number;
  winRatePct: number;
  avgR: number;
  netPnlUSD: number;
  hasEnoughData: boolean;
}

export interface ExecutionQualityEvidence {
  avgSlippagePct: number | null;
  medianSlippagePct: number | null;
  avgSpreadPct: number | null;
  medianSpreadPct: number | null;
  sampledN: number;
  hasEnoughData: boolean;
}

export interface StrategyDeterioration {
  strategyVersion: string;
  olderN: number;
  recentN: number;
  olderExpectancy: number | null;
  recentExpectancy: number | null;
  /** Positive delta means recent is better than older. */
  expectancyDelta: number | null;
  deteriorated: boolean;
  hasEnoughData: boolean;
}

export interface ForwardEvidenceReport {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  trustedN: number;
  trendAlignment: TrendAlignmentRow[];
  executionQuality: ExecutionQualityEvidence;
  strategyDeterioration: StrategyDeterioration[];
}

export const FORWARD_EVIDENCE_VERSION = 'FORWARD_EVIDENCE_V1_2026_09_17';

/** Classify a trusted outcome as trend-aligned vs counter-trend vs neutral. */
export function classifyTrendAlignment(outcome: EmpiricalTradeOutcome): TrendAlignment {
  const regime = outcome.marketRegime;
  if (!regime || regime === 'UNKNOWN') return 'UNKNOWN';
  if (regime === 'CHOPPY_SIDEWAYS' || regime === 'HIGH_VOLATILITY') return 'NEUTRAL';

  const direction = outcome.evidenceProof?.direction;
  const side = outcome.positionSide;
  const isLong = direction === 'BUY' || side === 'LONG';
  const isShort = direction === 'SELL' || side === 'SHORT';

  if (regime === 'BULLISH_TREND') {
    if (isLong) return 'ALIGNED';
    if (isShort) return 'COUNTER_TREND';
  }
  if (regime === 'BEARISH_TREND') {
    if (isShort) return 'ALIGNED';
    if (isLong) return 'COUNTER_TREND';
  }
  return 'UNKNOWN';
}

export function computeTrendAlignment(trusted: readonly EmpiricalTradeOutcome[]): TrendAlignmentRow[] {
  const order: TrendAlignment[] = ['ALIGNED', 'COUNTER_TREND', 'NEUTRAL', 'UNKNOWN'];
  const buckets = new Map<TrendAlignment, EmpiricalTradeOutcome[]>();
  for (const o of trusted) {
    const key = classifyTrendAlignment(o);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(o);
  }

  const rows: TrendAlignmentRow[] = [];
  for (const key of order) {
    const outcomes = buckets.get(key) || [];
    if (outcomes.length === 0) continue;
    const n = outcomes.length;
    const wins = outcomes.filter((o) => o.result === 'WIN').length;
    const rSum = outcomes.reduce((s, o) => s + (Number(o.rMultiple) || 0), 0);
    const pnl = outcomes.reduce((s, o) => s + (Number(o.netPnlUSD) || 0), 0);
    rows.push({
      alignment: key,
      n,
      wins,
      winRatePct: +((wins / n) * 100).toFixed(1),
      avgR: +(rSum / n).toFixed(3),
      netPnlUSD: +pnl.toFixed(2),
      hasEnoughData: n >= MIN_SAMPLE_FOR_TREND
    });
  }
  return rows;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function computeExecutionQualityEvidence(trusted: readonly EmpiricalTradeOutcome[]): ExecutionQualityEvidence {
  const slippagePcts: number[] = [];
  const spreadPcts: number[] = [];

  for (const o of trusted) {
    const proof = o.evidenceProof;
    if (!proof) continue;
    const entryBid = Number(proof.bidPriceAtEntry);
    const entryAsk = Number(proof.askPriceAtEntry);
    if (entryBid > 0 && entryAsk > 0) {
      const mid = (entryBid + entryAsk) / 2;
      if (mid > 0) {
        const spreadPct = ((entryAsk - entryBid) / mid) * 100;
        if (spreadPct >= 0) spreadPcts.push(spreadPct);
        const execSide = proof.direction === 'BUY' ? entryAsk : entryBid;
        const slippagePct = Math.abs(execSide - mid) / mid * 100;
        slippagePcts.push(slippagePct);
      }
    }
  }

  const avg = (v: number[]) => (v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3) : null);
  const med = (v: number[]) => (v.length ? +(median(v)!).toFixed(3) : null);

  const sampledN = slippagePcts.length;
  return {
    avgSlippagePct: avg(slippagePcts),
    medianSlippagePct: med(slippagePcts),
    avgSpreadPct: avg(spreadPcts),
    medianSpreadPct: med(spreadPcts),
    sampledN,
    hasEnoughData: sampledN >= MIN_SAMPLE_FOR_EXECUTION
  };
}

export function computeStrategyDeterioration(trusted: readonly EmpiricalTradeOutcome[]): StrategyDeterioration[] {
  const byStrategy = new Map<string, EmpiricalTradeOutcome[]>();
  for (const o of trusted) {
    const key = o.strategyVersion || 'UNKNOWN';
    if (!byStrategy.has(key)) byStrategy.set(key, []);
    byStrategy.get(key)!.push(o);
  }

  const result: StrategyDeterioration[] = [];
  for (const [strategy, outcomes] of byStrategy) {
    if (outcomes.length < MIN_SAMPLE_FOR_DETERIORATION) continue;
    const sorted = [...outcomes].sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));
    const half = Math.floor(sorted.length / 2);
    const older = sorted.slice(0, half);
    const recent = sorted.slice(half);

    const expectancy = (list: EmpiricalTradeOutcome[]) =>
      list.length ? list.reduce((s, o) => s + (Number(o.rMultiple) || 0), 0) / list.length : null;

    const olderExp = expectancy(older);
    const recentExp = expectancy(recent);
    const delta = olderExp !== null && recentExp !== null ? recentExp - olderExp : null;
    result.push({
      strategyVersion: strategy,
      olderN: older.length,
      recentN: recent.length,
      olderExpectancy: olderExp !== null ? +olderExp.toFixed(3) : null,
      recentExpectancy: recentExp !== null ? +recentExp.toFixed(3) : null,
      expectancyDelta: delta !== null ? +delta.toFixed(3) : null,
      deteriorated: delta !== null && delta < -0.5,
      hasEnoughData: older.length >= MIN_SAMPLE_FOR_DETERIORATION / 2 && recent.length >= MIN_SAMPLE_FOR_DETERIORATION / 2
    });
  }
  return result.sort((a, b) => (b.recentN + b.olderN) - (a.recentN + a.olderN));
}

export function buildForwardEvidenceReport(outcomes: readonly EmpiricalTradeOutcome[]): ForwardEvidenceReport {
  const trusted = outcomes.filter(isTrustedLearningOutcome);
  return {
    version: FORWARD_EVIDENCE_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    trustedN: trusted.length,
    trendAlignment: computeTrendAlignment(trusted),
    executionQuality: computeExecutionQualityEvidence(trusted),
    strategyDeterioration: computeStrategyDeterioration(trusted)
  };
}
