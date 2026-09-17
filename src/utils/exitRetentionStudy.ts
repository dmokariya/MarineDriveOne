// src/utils/exitRetentionStudy.ts
// Exit Retention Study — RESEARCH/COUNTERFACTUAL ONLY.
// Measures how much profit is captured vs surrendered, reusing the existing
// empirical journal (profitGivebackLearning) and MFE/MAE metrics.
// Never changes execution, ranking, sizing, targets, stops or trailing logic.
// US/Alpaca-adapted: ET time buckets, USD, no Zerodha.

import type { QuantTradeRecord } from './quantMemory.js';
import { etMinutesOfDay } from './etClock.js';

const timeBucketOf = (ms: number): 'OPENING_ORB' | 'MIDDAY_CONSOLIDATION' | 'AFTERNOON_TREND' => {
  const m = etMinutesOfDay(ms || Date.now());
  if (m < 10 * 60 + 15) return 'OPENING_ORB';
  if (m < 13 * 60 + 30) return 'MIDDAY_CONSOLIDATION';
  return 'AFTERNOON_TREND';
};

export interface ExitRetentionWatermark {
  pct: number;
  reachedAtMs: number;
  elapsedSeconds?: number | null;
  priceAtTouch?: number | null;
  unrealizedPnlINR?: number | null;
  mfePctAtTouch?: number | null;
  mfeINRAtTouch?: number | null;
}

export const EXIT_RETENTION_THRESHOLDS = [3, 5, 8, 10, 15, 20] as const;

const finite = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const round = (v: number | null, d = 2): number | null => v === null ? null : +v.toFixed(d);
const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const roundToSec = (ms: number | null) => ms === null ? null : Math.round(ms / 1000);

/** Tick-tracked retention state maintained while a position is OPEN.
 *  Pure helper: wire into the per-tick metrics write-back (no exit logic). */
export function applyPositionExitTracking(
  prev: {
    mfe?: number;
    mae?: number;
    openedAtMs?: number;
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    quantity: number;
    targetPrice?: number;
    profitThresholdWatermarks?: ExitRetentionWatermark[];
    timeToMFESeconds?: number | null;
    timeToMAESeconds?: number | null;
    timeToTargetSeconds?: number | null;
  },
  metrics: { mfe?: number; mae?: number; mfePct?: number; maePct?: number; currentPrice?: number; unrealizedPnL?: number },
  nowMs: number
): {
  profitThresholdWatermarks?: ExitRetentionWatermark[];
  timeToMFESeconds?: number | null;
  timeToMAESeconds?: number | null;
  timeToTargetSeconds?: number | null;
} {
  const openedMs = finite(prev.openedAtMs);
  const elapsedSec = openedMs !== null && nowMs >= openedMs ? Math.max(0, Math.floor((nowMs - openedMs) / 1000)) : null;
  const result: {
    profitThresholdWatermarks?: ExitRetentionWatermark[];
    timeToMFESeconds?: number | null;
    timeToMAESeconds?: number | null;
    timeToTargetSeconds?: number | null;
  } = {};

  const mfePct = finite(metrics.mfePct);
  const existing = prev.profitThresholdWatermarks ?? [];
  const reached = new Set(existing.map((w) => w.pct));
  const watermarks: ExitRetentionWatermark[] = [...existing];
  if (mfePct !== null) {
    for (const threshold of EXIT_RETENTION_THRESHOLDS) {
      if (!reached.has(threshold) && mfePct >= threshold) {
        watermarks.push({
          pct: threshold,
          reachedAtMs: nowMs,
          elapsedSeconds: elapsedSec,
          priceAtTouch: finite(metrics.currentPrice),
          unrealizedPnlINR: finite(metrics.unrealizedPnL),
          mfePctAtTouch: mfePct,
          mfeINRAtTouch: finite(metrics.mfe)
        });
        reached.add(threshold);
      }
    }
  }
  if (watermarks.length !== existing.length) {
    watermarks.sort((a, b) => a.pct - b.pct);
    result.profitThresholdWatermarks = watermarks;
  }

  const mfe = finite(metrics.mfe);
  const mae = finite(metrics.mae);
  const prevMfe = finite(prev.mfe) ?? 0;
  const prevMae = finite(prev.mae) ?? 0;
  result.timeToMFESeconds = (mfe !== null && mfe > prevMfe && elapsedSec !== null) ? elapsedSec : (prev.timeToMFESeconds ?? null);
  result.timeToMAESeconds = (mae !== null && mae < prevMae && elapsedSec !== null) ? elapsedSec : (prev.timeToMAESeconds ?? null);

  const hadTarget = prev.timeToTargetSeconds !== null && prev.timeToTargetSeconds !== undefined;
  result.timeToTargetSeconds = hadTarget ? prev.timeToTargetSeconds : resolveTimeToTargetSeconds(prev, mfe, elapsedSec);
  return result;
}

function resolveTimeToTargetSeconds(
  prev: { direction: 'BUY' | 'SELL'; entryPrice: number; quantity: number; targetPrice?: number },
  mfeINR: number | null,
  elapsedSec: number | null
): number | null {
  if (mfeINR === null || elapsedSec === null) return null;
  const target = finite(prev.targetPrice);
  const entry = finite(prev.entryPrice);
  if (target === null || entry === null || target === entry || !finite(prev.quantity)) return null;
  const distanceINR = prev.direction === 'BUY'
    ? (target > entry ? (target - entry) * prev.quantity : 0)
    : (target < entry ? (entry - target) * prev.quantity : 0);
  return distanceINR > 0 && mfeINR >= distanceINR ? elapsedSec : null;
}

// ---------------------------------------------------------------------------
// Completion metrics ("captured vs surrendered") — research-only.
// ---------------------------------------------------------------------------

export type ExitReasonClass = 'TARGET' | 'STOP' | 'STALE_OR_TIME' | 'OTHER';

export function classifyExitReasonClass(reason?: string | null): ExitReasonClass {
  const r = String(reason || '').toUpperCase();
  if (r.includes('TARGET')) return 'TARGET';
  if (r.includes('TIME') || r.includes('STALE') || r.includes('EOD') || r.includes('HORIZON')) return 'STALE_OR_TIME';
  if (r.includes('STOP')) return 'STOP';
  return 'OTHER';
}

export interface ExitRetentionTradeMetrics {
  mfePct: number | null;
  mfeINR: number | null;
  maePct: number | null;
  maeINR: number | null;
  realizedPct: number | null;
  realizedINR: number | null;
  peakUnrealizedINR: number | null;
  givebackPct: number | null;
  profitCaptureRatioPct: number | null;
  holdingTimeMins: number | null;
  timeToMFESeconds: number | null;
  timeMfeToExitSeconds: number | null;
  exitReason: string;
  exitReasonClass: ExitReasonClass;
}

export function computeProfitCaptureRatioPct(mfeINR: number | null, realizedINR: number | null): number | null {
  if (mfeINR === null || mfeINR <= 0 || realizedINR === null) return null;
  return round((realizedINR / mfeINR) * 100);
}

export function computeExitRetentionTradeMetrics(input: {
  mfePct?: number | null;
  mfeINR?: number | null;
  maePct?: number | null;
  maeINR?: number | null;
  realizedPct?: number | null;
  realizedINR?: number | null;
  holdingTimeMins?: number | null;
  timeToMFESeconds?: number | null;
  exitReason?: string | null;
}): ExitRetentionTradeMetrics {
  const mfePct = finite(input.mfePct);
  const mfeINR = finite(input.mfeINR);
  const maePct = finite(input.maePct);
  const maeINR = finite(input.maeINR);
  const realizedPct = finite(input.realizedPct);
  const realizedINR = finite(input.realizedINR);
  const holdingMins = finite(input.holdingTimeMins);
  const timeToMfe = finite(input.timeToMFESeconds);
  return {
    mfePct, mfeINR, maePct, maeINR, realizedPct, realizedINR,
    peakUnrealizedINR: mfeINR,
    givebackPct: mfePct !== null && realizedPct !== null ? round(Math.max(0, mfePct - realizedPct)) : null,
    profitCaptureRatioPct: computeProfitCaptureRatioPct(mfeINR, realizedINR),
    holdingTimeMins: holdingMins,
    timeToMFESeconds: timeToMfe,
    timeMfeToExitSeconds: holdingMins !== null && timeToMfe !== null ? Math.max(0, Math.round(holdingMins * 60 - timeToMfe)) : null,
    exitReason: input.exitReason || 'UNKNOWN',
    exitReasonClass: classifyExitReasonClass(input.exitReason)
  };
}

// ---------------------------------------------------------------------------
// Report: per-threshold analysis ("Once a trade first reaches +X%, what happens?")
// ---------------------------------------------------------------------------

export interface ExitThresholdStats {
  pct: number;
  reached: number;
  withWatermark: number;
  profitablePct: number | null;
  losingPct: number | null;
  targetHitPct: number | null;
  stopLossPct: number | null;
  staleOrTimeExitPct: number | null;
  avgMfePct: number | null;
  avgFinalReturnPct: number | null;
  medianFinalReturnPct: number | null;
  avgSubsequentMfePct: number | null;
  avgProfitSurrenderedPct: number | null;
  avgProfitCaptureRatioPct: number | null;
  medianProfitCaptureRatioPct: number | null;
  medianTimeToThresholdSec: number | null;
  medianThresholdToMfeSec: number | null;
  medianThresholdToExitSec: number | null;
  exitReasons: Array<{ reason: string; count: number }>;
}

export function buildExitThresholdStats(records: QuantTradeRecord[]): ExitThresholdStats[] {
  return EXIT_RETENTION_THRESHOLDS.map((pct) => {
    const reachedRecords = records.filter((r) => {
      const reachedWatermark = (r.profitThresholdWatermarks ?? []).some((w) => w.pct === pct);
      const peak = finite(r.profitGivebackLearning?.peakProfitPct);
      return reachedWatermark || (peak !== null && peak >= pct);
    });
    const total = reachedRecords.length;
    const profitable = reachedRecords.filter((r) => r.realizedPnL > 0).length;
    const losing = reachedRecords.filter((r) => r.realizedPnL < 0).length;
    const withWatermark = reachedRecords.filter((r) => (r.profitThresholdWatermarks ?? []).some((w) => w.pct === pct)).length;

    const finalReturns = reachedRecords.map((r) => finite(r.realizedPnLPct)).filter((v) => v !== null) as number[];
    const mfeValues = reachedRecords.map((r) => finite(r.profitGivebackLearning?.peakProfitPct)).filter((v) => v !== null) as number[];
    const subsequentMfe: number[] = [];
    const surrendered: number[] = [];
    const captureRatios: number[] = [];
    let targetHits = 0, stopHits = 0, staleOrTime = 0;
    for (const r of reachedRecords) {
      const peak = finite(r.profitGivebackLearning?.peakProfitPct);
      if (peak !== null && peak >= pct) subsequentMfe.push(Math.max(0, peak - pct));
      const gb = finite(r.profitGivebackLearning?.givebackPct);
      if (gb !== null) surrendered.push(Math.max(0, gb));
      const exitPct = finite(r.realizedPnLPct);
      if (peak !== null && peak > 0 && exitPct !== null) captureRatios.push((exitPct / peak) * 100);
      const reasonClass = classifyExitReasonClass(r.exitReason);
      if (reasonClass === 'TARGET') targetHits++;
      else if (reasonClass === 'STOP') stopHits++;
      else if (reasonClass === 'STALE_OR_TIME') staleOrTime++;
    }

    const toThresholdDeltas: number[] = [];
    const toMfeDeltas: number[] = [];
    const toExitDeltas: number[] = [];
    for (const r of reachedRecords) {
      const watermark = (r.profitThresholdWatermarks ?? []).find((w) => w.pct === pct);
      if (!watermark) continue;
      const opened = finite(r.predictionCapturedAtMs);
      const tMfeSec = finite(r.timeToMFESeconds);
      if (opened !== null) toThresholdDeltas.push(Math.max(0, watermark.reachedAtMs - opened));
      if (opened !== null && tMfeSec !== null) {
        toMfeDeltas.push(Math.max(0, opened + tMfeSec * 1000 - watermark.reachedAtMs));
      }
      const closed = finite(r.closedAtMs);
      if (closed !== null) toExitDeltas.push(Math.max(0, closed - watermark.reachedAtMs));
    }

    const reasonMap = new Map<string, number>();
    for (const r of reachedRecords) {
      const key = r.exitReason || 'UNKNOWN';
      reasonMap.set(key, (reasonMap.get(key) ?? 0) + 1);
    }
    const pctOf = (n: number) => total ? round((n / total) * 100) : null;

    return {
      pct,
      reached: total,
      withWatermark,
      profitablePct: pctOf(profitable),
      losingPct: pctOf(losing),
      targetHitPct: pctOf(targetHits),
      stopLossPct: pctOf(stopHits),
      staleOrTimeExitPct: pctOf(staleOrTime),
      avgMfePct: round(mean(mfeValues)),
      avgFinalReturnPct: round(mean(finalReturns)),
      medianFinalReturnPct: round(median(finalReturns)),
      avgSubsequentMfePct: round(mean(subsequentMfe)),
      avgProfitSurrenderedPct: round(mean(surrendered)),
      avgProfitCaptureRatioPct: round(mean(captureRatios)),
      medianProfitCaptureRatioPct: round(median(captureRatios)),
      medianTimeToThresholdSec: roundToSec(median(toThresholdDeltas)),
      medianThresholdToMfeSec: roundToSec(median(toMfeDeltas)),
      medianThresholdToExitSec: roundToSec(median(toExitDeltas)),
      exitReasons: [...reasonMap.entries()].map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count).slice(0, 6)
    };
  });
}

export function buildExitRetentionHeadline(rows: ExitThresholdStats[]): {
  reachedFiveCount: number;
  afterFiveProfitablePct: number | null;
  afterFiveFlippedLossPct: number | null;
  avgGivebackPct: number | null;
  avgSubsequentMfePct: number | null;
  medianToExitSec: number | null;
  narrative: string;
} {
  const five = rows.find((r) => r.pct === 5);
  if (!five || five.reached === 0) {
    return {
      reachedFiveCount: 0, afterFiveProfitablePct: null, afterFiveFlippedLossPct: null,
      avgGivebackPct: null, avgSubsequentMfePct: null, medianToExitSec: null,
      narrative: 'No closed trades have yet reached +5% unrealized in the studied window.'
    };
  }
  const narrative =
    `Of ${five.reached} trades that first reached +5%, ${five.profitablePct ?? 0}% closed profitable, ` +
    `${five.losingPct ?? 0}% gave the entire gain back to a loss. ` +
    `On average, subsequent MFE beyond +5% was ${five.avgSubsequentMfePct ?? 0}%, ` +
    `but ${five.avgProfitSurrenderedPct ?? 0}% was surrendered back before exit, ` +
    `median ${Math.round((five.medianThresholdToExitSec ?? 0) / 60)} min from first touch of +5% to exit.`;
  return {
    reachedFiveCount: five.reached,
    afterFiveProfitablePct: five.profitablePct,
    afterFiveFlippedLossPct: five.losingPct,
    avgGivebackPct: five.avgProfitSurrenderedPct,
    avgSubsequentMfePct: five.avgSubsequentMfePct,
    medianToExitSec: five.medianThresholdToExitSec,
    narrative
  };
}

export interface ExitRetentionSummary {
  tradesAnalyzed: number;
  avgMfePct: number | null;
  avgRealizedPct: number | null;
  avgProfitGivebackPct: number | null;
  avgProfitCaptureRatioPct: number | null;
}

/** Headline retention averages over ACTUAL closed records (never counterfactual). */
export function buildExitRetentionSummary(records: QuantTradeRecord[]): ExitRetentionSummary {
  const analyzed = records.filter((r) =>
    finite(r.profitGivebackLearning?.peakProfitPct) !== null || finite(r.realizedPnLPct) !== null);
  const mfe: number[] = [];
  const realized: number[] = [];
  const giveback: number[] = [];
  const capture: number[] = [];
  for (const r of analyzed) {
    const peak = finite(r.profitGivebackLearning?.peakProfitPct);
    const exitPct = finite(r.realizedPnLPct);
    const gb = finite(r.profitGivebackLearning?.givebackPct);
    if (peak !== null) mfe.push(peak);
    if (exitPct !== null) realized.push(exitPct);
    if (gb !== null) giveback.push(gb);
    if (peak !== null && peak > 0 && exitPct !== null) capture.push((exitPct / peak) * 100);
  }
  return {
    tradesAnalyzed: analyzed.length,
    avgMfePct: round(mean(mfe)),
    avgRealizedPct: round(mean(realized)),
    avgProfitGivebackPct: round(mean(giveback)),
    avgProfitCaptureRatioPct: round(mean(capture))
  };
}

// Re-export the ET time-bucket helper so the UI can label segments consistently.
export { timeBucketOf };
