// src/utils/crossSectionalOos.ts
// MD-XSECT-RESEARCH-01 (Gap 2): forward/out-of-sample qualification of the
// cross-sectional candidate rank, plus the bounded priority nudge it gates.
//
// The in-sample CI separation in `evaluateCrossSectionalCohorts` is evidence,
// NOT proof. Only a genuine time-split OOS confirmation may influence candidate
// priority. This module reuses the shared walk-forward split discipline
// (`evidenceWalkForward.splitByTime`) and is pure/deterministic. It never
// eliminates a candidate and never reaches LIVE ranking.

import { splitByTime } from './evidenceWalkForward.js';
import type { CrossSectionalCohort, CrossSectionalSnapshot } from './crossSectionalResearch.js';

export type CrossSectionalOosVerdict = 'INSUFFICIENT' | 'WEAK' | 'SUPPORTED_OOS' | 'NOT_SUPPORTED';

/** Conservative, deliberately not lowered to manufacture a positive verdict. */
export const CROSS_SECTIONAL_OOS_MIN_TRAIN_N = 20;
export const CROSS_SECTIONAL_OOS_MIN_TEST_N = 20;

export interface CrossSectionalOosRow {
  capturedAtMs: number;
  cohort: CrossSectionalCohort;
  /** After-cost expectancy proxy for the candidate (realized R). */
  metric: number;
}

export interface CrossSectionalOosResult {
  verdict: CrossSectionalOosVerdict;
  minTrainN: number;
  minTestN: number;
  trainN: number;
  testN: number;
  trainTopN: number;
  trainBottomN: number;
  testTopN: number;
  testBottomN: number;
  trainTopExpectancyR: number | null;
  trainBottomExpectancyR: number | null;
  testTopExpectancyR: number | null;
  testBottomExpectancyR: number | null;
  note: string;
  researchOnly: true;
  mayAlterTrading: false;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function cohortExpectancy(rows: readonly CrossSectionalOosRow[]): number | null {
  const values = rows.map((r) => r.metric).filter((v) => Number.isFinite(v));
  if (values.length === 0) return null;
  return +mean(values).toFixed(4);
}

/**
 * Time-split OOS qualification of the cross-sectional rank. `SUPPORTED_OOS`
 * requires BOTH an in-sample (train) top>bottom separation AND a test-split
 * confirmation with a positive top-decile expectancy; anything less is WEAK or
 * INSUFFICIENT, and a test-split reversal is NOT_SUPPORTED (deteriorating).
 */
export function evaluateCrossSectionalOos(
  rows: readonly CrossSectionalOosRow[],
  opts: { trainFraction?: number } = {}
): CrossSectionalOosResult {
  const split = splitByTime(rows, { trainFraction: opts.trainFraction, timeOf: (r) => r.capturedAtMs });
  const top = (list: readonly CrossSectionalOosRow[]) => list.filter((r) => r.cohort === 'TOP_DECILE');
  const bottom = (list: readonly CrossSectionalOosRow[]) => list.filter((r) => r.cohort === 'BOTTOM_DECILE');

  const trainTop = top(split.train);
  const trainBottom = bottom(split.train);
  const testTop = top(split.test);
  const testBottom = bottom(split.test);

  const trainTopExp = cohortExpectancy(trainTop);
  const trainBottomExp = cohortExpectancy(trainBottom);
  const testTopExp = cohortExpectancy(testTop);
  const testBottomExp = cohortExpectancy(testBottom);

  const trainOk = trainTop.length >= CROSS_SECTIONAL_OOS_MIN_TRAIN_N && trainBottom.length >= CROSS_SECTIONAL_OOS_MIN_TRAIN_N;
  const testOk = testTop.length >= CROSS_SECTIONAL_OOS_MIN_TEST_N && testBottom.length >= CROSS_SECTIONAL_OOS_MIN_TEST_N;
  const trainSeparated = trainTopExp !== null && trainBottomExp !== null && trainTopExp > trainBottomExp;

  let verdict: CrossSectionalOosVerdict;
  let note: string;
  if (testOk) {
    if (testTopExp !== null && testBottomExp !== null && testTopExp <= testBottomExp) {
      verdict = 'NOT_SUPPORTED';
      note = `OOS top-decile R (${testTopExp}) does not beat bottom-decile R (${testBottomExp}); preference removed.`;
    } else if (trainOk && trainSeparated && testTopExp !== null && testTopExp > 0) {
      verdict = 'SUPPORTED_OOS';
      note = `OOS confirmed: top-decile R ${testTopExp} > bottom ${testBottomExp} on the held-out split and top expectancy > 0. Advisory priority allowed.`;
    } else {
      verdict = 'WEAK';
      note = `OOS split present but not jointly confirmed (trainSeparated=${trainSeparated}, testTopR=${testTopExp ?? 'n/a'}). No priority change.`;
    }
  } else if (trainOk && trainSeparated) {
    verdict = 'WEAK';
    note = `In-sample separation only; OOS test sample insufficient (top=${testTop.length}, bottom=${testBottom.length}; require ${CROSS_SECTIONAL_OOS_MIN_TEST_N}). No priority change.`;
  } else {
    verdict = 'INSUFFICIENT';
    note = `Insufficient evidence (train top=${trainTop.length}, bottom=${trainBottom.length}, test top=${testTop.length}, bottom=${testBottom.length}). No priority change.`;
  }

  return {
    verdict,
    minTrainN: CROSS_SECTIONAL_OOS_MIN_TRAIN_N,
    minTestN: CROSS_SECTIONAL_OOS_MIN_TEST_N,
    trainN: split.train.length,
    testN: split.test.length,
    trainTopN: trainTop.length,
    trainBottomN: trainBottom.length,
    testTopN: testTop.length,
    testBottomN: testBottom.length,
    trainTopExpectancyR: trainTopExp,
    trainBottomExpectancyR: trainBottomExp,
    testTopExpectancyR: testTopExp,
    testBottomExpectancyR: testBottomExp,
    note,
    researchOnly: true,
    mayAlterTrading: false
  };
}

/** Bounded priority nudge from a percentile (0..1), centered at 0. */
export const CROSS_SECTIONAL_PRIORITY_MAX = 3;
export function crossSectionalPriorityNudge(percentile: number | null | undefined): number {
  if (percentile === null || percentile === undefined || !Number.isFinite(percentile)) return 0;
  const raw = Math.round((percentile - 0.5) * 2 * CROSS_SECTIONAL_PRIORITY_MAX);
  return Math.max(-CROSS_SECTIONAL_PRIORITY_MAX, Math.min(CROSS_SECTIONAL_PRIORITY_MAX, raw));
}

/**
 * Per-symbol bounded priority nudges for the CURRENT decision cycle. Returns an
 * empty map unless the verdict is `SUPPORTED_OOS`, so in-sample/insufficient/
 * deteriorating evidence can never change ranking. It only reorders candidates
 * that already passed every normal gate; it cannot rescue an invalid candidate.
 */
export function buildCrossSectionalPriority(
  snapshot: CrossSectionalSnapshot,
  verdict: CrossSectionalOosVerdict
): Map<string, number> {
  const map = new Map<string, number>();
  if (verdict !== 'SUPPORTED_OOS') return map;
  for (const entry of snapshot.entries) {
    const nudge = crossSectionalPriorityNudge(entry.percentile);
    if (nudge !== 0 && !map.has(entry.symbol)) map.set(entry.symbol, nudge);
  }
  return map;
}
