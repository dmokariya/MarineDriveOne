// src/utils/evidenceWalkForward.ts
// READ-ONLY walk-forward / out-of-sample check over trusted Shadow evidence.
//
// Guards against fooling ourselves: a strategy that looks good in-sample but
// fails out-of-sample is NOT a survivor. Splits the sample by TIME (train then
// unseen test), computes expectancy R in each, and reports which strategies held
// up. PURE + deterministic. Never changes trading or eligibility.

export interface WalkForwardRow {
  strategyVersion: string;
  timestampMs: number;
  rMultiple: number;
  netPnlUSD: number;
}

export interface WalkForwardSplit {
  trainN: number;
  testN: number;
  trainEndMs: number;
  trainStartMs: number;
  testStartMs: number;
}

export interface StrategyWalkForward {
  strategyVersion: string;
  trainN: number;
  testN: number;
  trainExpectancyR: number;
  testExpectancyR: number;
  trainExpectancyUSD: number;
  testExpectancyUSD: number;
  heldUp: boolean;
  verdict: 'SURVIVOR' | 'OVERFIT' | 'INSUFFICIENT';
}

export interface WalkForwardReport {
  split: WalkForwardSplit;
  minTrainN: number;
  minTestN: number;
  strategies: StrategyWalkForward[];
  survivors: string[];
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

export interface TimeSplit<T> {
  train: T[];
  test: T[];
  /** Timestamp of the first test row (the out-of-sample boundary), or 0 when empty. */
  testStartMs: number;
}

/**
 * Canonical read-only train/test split by TIME (train is strictly earlier than
 * test). Shared walk-forward discipline for any evidence-based OOS check so
 * every module splits identically. Never mutates the input.
 */
export function splitByTime<T>(
  rows: readonly T[],
  opts: { trainFraction?: number; timeOf: (row: T) => number }
): TimeSplit<T> {
  const trainFraction = Math.min(0.9, Math.max(0.5, opts.trainFraction ?? 0.7));
  const sorted = [...rows].sort((a, b) => opts.timeOf(a) - opts.timeOf(b));
  const cut = Math.floor(sorted.length * trainFraction);
  const test = sorted.slice(cut);
  return {
    train: sorted.slice(0, cut),
    test,
    testStartMs: test.length > 0 ? opts.timeOf(test[0]) : 0
  };
}

export function evaluateWalkForward(
  rows: readonly WalkForwardRow[],
  opts: { trainFraction?: number; minTrainN?: number; minTestN?: number } = {}
): WalkForwardReport {
  const trainFraction = Math.min(0.9, Math.max(0.5, opts.trainFraction ?? 0.7));
  const minTrainN = Math.max(1, opts.minTrainN ?? 10);
  const minTestN = Math.max(1, opts.minTestN ?? 5);
  const sorted = [...rows].sort((a, b) => a.timestampMs - b.timestampMs);
  const cut = Math.floor(sorted.length * trainFraction);
  const train = sorted.slice(0, cut);
  const test = sorted.slice(cut);

  const groups = new Map<string, { train: WalkForwardRow[]; test: WalkForwardRow[] }>();
  for (const r of train) {
    const g = groups.get(r.strategyVersion) ?? { train: [], test: [] };
    g.train.push(r);
    groups.set(r.strategyVersion, g);
  }
  for (const r of test) {
    const g = groups.get(r.strategyVersion) ?? { train: [], test: [] };
    g.test.push(r);
    groups.set(r.strategyVersion, g);
  }

  const strategies: StrategyWalkForward[] = [];
  for (const [strategyVersion, g] of groups) {
    const trainExpectancyR = +mean(g.train.map((r) => r.rMultiple)).toFixed(4);
    const testExpectancyR = +mean(g.test.map((r) => r.rMultiple)).toFixed(4);
    const trainExpectancyUSD = +mean(g.train.map((r) => r.netPnlUSD)).toFixed(4);
    const testExpectancyUSD = +mean(g.test.map((r) => r.netPnlUSD)).toFixed(4);
    let verdict: StrategyWalkForward['verdict'] = 'INSUFFICIENT';
    if (g.train.length >= minTrainN && g.test.length >= minTestN) {
      verdict = trainExpectancyR > 0 && testExpectancyR > 0 ? 'SURVIVOR' : 'OVERFIT';
    }
    strategies.push({
      strategyVersion,
      trainN: g.train.length,
      testN: g.test.length,
      trainExpectancyR,
      testExpectancyR,
      trainExpectancyUSD,
      testExpectancyUSD,
      heldUp: verdict === 'SURVIVOR',
      verdict
    });
  }
  strategies.sort((a, b) => b.testExpectancyR - a.testExpectancyR);

  return {
    split: {
      trainN: train.length,
      testN: test.length,
      trainStartMs: sorted[0]?.timestampMs ?? 0,
      trainEndMs: train[train.length - 1]?.timestampMs ?? 0,
      testStartMs: test[0]?.timestampMs ?? 0
    },
    minTrainN,
    minTestN,
    strategies,
    survivors: strategies.filter((s) => s.heldUp).map((s) => s.strategyVersion)
  };
}
