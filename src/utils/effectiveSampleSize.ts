/**
 * src/utils/effectiveSampleSize.ts
 *
 * Independence-aware effective sample size (research/reporting ONLY).
 *
 * A raw trade count is NOT the number of independent proofs: 100 trades born from
 * one market move (same underlying, same regime, same time bucket, clustered in
 * close-by timestamps) are correlated evidence. This module clusters trusted
 * outcomes and reports an honest *effective* sample size (number of independent
 * evidence clusters) plus an independence ratio.
 *
 * Honesty invariants:
 *  - This is advisory/reporting only. It NEVER changes a LearningEligibility
 *    decision, execution thresholds, sizing, or risk gates — consumers keep their
 *    own eligibility behavior byte-identical.
 *  - A correlated cluster is never relabeled "independent"; correlated outcomes
 *    simply share ONE effective cluster.
 *  - Clustering bounds are explicit and configurable (never unbounded).
 */

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

export const EFFECTIVE_SAMPLE_SIZE_VERSION = 'EFFECTIVE_SAMPLE_SIZE_V1_2026_09_01';

/** Default correlation window: trades within this many ms of a cluster's latest
 *  timestamp AND sharing the same underlying/regime/time-bucket cluster together. */
export const DEFAULT_CLUSTER_WINDOW_MS = 15 * 60 * 1000;

export interface ClusterKey {
  underlying: string;
  marketRegime: string;
  timeBucket: string;
}

export interface EffectiveSampleSizeResult {
  version: string;
  rawCount: number;
  /** Number of independent evidence clusters (advisory, not a trust decision). */
  effectiveClusters: number;
  /** effectiveClusters / rawCount (0 when rawCount=0). Closer to 1 = more independent. */
  independenceRatioPct: number;
  windowMs: number;
  largestClusterCount: number;
  largestClusterContributionPct: number;
}

function clusterKeyOf(o: EmpiricalTradeOutcome): ClusterKey {
  return {
    underlying: String(o.underlying || o.symbol || 'UNKNOWN').toUpperCase(),
    marketRegime: o.marketRegime || 'UNKNOWN',
    timeBucket: o.timeBucket || 'UNKNOWN'
  };
}

/**
 * Clusters outcomes by (underlying, regime, time-bucket) and a trailing time window,
 * greedily grouping sorted-in-time outcomes into the same cluster when they fall
 * within `windowMs` of that cluster's most recent timestamp.
 */
export function computeEffectiveSampleSize(
  outcomes: readonly EmpiricalTradeOutcome[],
  windowMs: number = DEFAULT_CLUSTER_WINDOW_MS
): EffectiveSampleSizeResult {
  const win = Math.max(1000, Math.min(3600_000, windowMs));
  const rawCount = outcomes.length;
  if (rawCount === 0) {
    return {
      version: EFFECTIVE_SAMPLE_SIZE_VERSION,
      rawCount: 0,
      effectiveClusters: 0,
      independenceRatioPct: 0,
      windowMs: win,
      largestClusterCount: 0,
      largestClusterContributionPct: 0
    };
  }

  const byKey = new Map<string, number[]>(); // key -> sorted timestamps
  for (const o of outcomes) {
    const k = clusterKeyOf(o);
    const key = `${k.underlying}|${k.marketRegime}|${k.timeBucket}`;
    const ts = Math.max(0, Number(o.timestampMs) || 0);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(ts);
  }

  let effectiveClusters = 0;
  let largestClusterCount = 0;
  for (const times of byKey.values()) {
    times.sort((a, b) => a - b);
    // Greedy single-link within-window clustering over sorted timestamps.
    let clusterCount = 1;
    let clusterSize = 1;
    let lastTs = times[0];
    for (let i = 1; i < times.length; i++) {
      if (times[i] - lastTs <= win) {
        clusterSize++;
        lastTs = times[i];
      } else {
        clusterCount++;
        clusterSize = 1;
        lastTs = times[i];
      }
      if (clusterSize > largestClusterCount) largestClusterCount = clusterSize;
    }
    effectiveClusters += clusterCount;
  }

  const independenceRatioPct = rawCount > 0 ? +((effectiveClusters / rawCount) * 100).toFixed(1) : 0;

  return {
    version: EFFECTIVE_SAMPLE_SIZE_VERSION,
    rawCount,
    effectiveClusters,
    independenceRatioPct,
    windowMs: win,
    largestClusterCount,
    largestClusterContributionPct: rawCount > 0 ? +((largestClusterCount / rawCount) * 100).toFixed(1) : 0
  };
}
