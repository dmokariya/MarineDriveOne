// src/utils/historicalStrategyScreener.ts
// READ-ONLY research: screen the registered strategies over historical bars to
// prioritise which ones deserve Shadow exploration. This is a FILTER, not proof:
// historical simulation cannot reproduce live fills/costs and must never feed
// calibration or ranking.
//
// Lookahead-safe: a strategy at bar i sees only bars up to i; the trade outcome
// uses only later bars. Uses each strategy's own stop/target/time-stop.

import { evaluateAllStrategies, getStrategyMaxHoldingMins } from './strategyRegistry.js';
import { evaluateCandleIndicators } from './technicalIndicators.js';
import { splitByTime } from './evidenceWalkForward.js';
import { calculateTransactionCosts } from './riskGate.js';
import type { CandleData } from '../types.js';

export interface StrategyScreenRow {
  strategyVersion: string;
  n: number;
  winRatePct: number;
  expectancyR: number;
  totalR: number;
}

export interface StrategyScreenResult {
  symbol: string;
  bars: number;
  strategies: StrategyScreenRow[];
}

export interface ScreenerOptions {
  step?: number;
  minWarmupBars?: number;
  maxHoldBarsCap?: number;
  barsPerMinute?: number;
  /**
   * Apply the repo's real US transaction-cost schedule to the simulated R so
   * "which strategies are good" is answered AFTER costs, not before. DEFAULT ON.
   * Sizing is normalised (Quantity) because the screener is signal-level; R is
   * scale-invariant for proportional + per-share fees.
   */
  applyCosts?: boolean;
  costSegment?: 'EQUITY_INTRADAY' | 'OPTION';
  exchange?: string;
  quantity?: number;
}

function rvolAt(bars: readonly CandleData[], i: number): number {
  const lookback = 20;
  if (i < lookback) return 1.5;
  let sum = 0;
  for (let k = i - lookback; k < i; k++) sum += bars[k].volume || 0;
  const avg = sum / lookback;
  if (!(avg > 0)) return 1.5;
  return Math.max(0, Math.min(5, (bars[i].volume || 0) / avg));
}

/** Gross R outcome + exit price for one strategy trade, honoring its own stop/target/horizon. */
function simulateTrade(
  future: readonly CandleData[],
  direction: 'BUY' | 'SELL',
  entry: number,
  stop: number,
  target: number,
  maxHoldBars: number
): { r: number; exitPrice: number } | null {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return null;
  const n = Math.min(future.length, maxHoldBars);
  for (let j = 0; j < n; j++) {
    const b = future[j];
    const stopHit = direction === 'BUY' ? b.low <= stop : b.high >= stop;
    if (stopHit) return { r: -1, exitPrice: stop };
    const targetHit = direction === 'BUY' ? b.high >= target : b.low <= target;
    if (targetHit) return { r: +Math.abs(target - entry) / risk, exitPrice: target };
  }
  const last = future[n - 1] ?? future[future.length - 1];
  if (!last) return null;
  const move = direction === 'BUY' ? last.close - entry : entry - last.close;
  return { r: move / risk, exitPrice: last.close };
}

export interface HistoricalSample {
  strategyVersion: string;
  r: number;
  /** Raw entry-bar timestamp (ms) — the point-in-time the trade decision was made. */
  timestampMs: number;
}

/**
 * Shared lookahead-safe evaluation: at step `i` a strategy sees bars ≤ i and the
 * outcome uses only later bars. Returns one sample per qualified, simulatable
 * signal. Never mutates the bars. Exported so a caller can run several screens
 * (in-sample, single-split, rolling) over ONE expensive pass.
 */
export function collectHistoricalSamples(
  bars: readonly CandleData[],
  opts: ScreenerOptions = {}
): HistoricalSample[] {
  const step = Math.max(1, opts.step ?? 5);
  const warmup = Math.max(25, opts.minWarmupBars ?? 30);
  const cap = Math.max(2, opts.maxHoldBarsCap ?? 60);
  const barsPerMinute = opts.barsPerMinute && opts.barsPerMinute > 0 ? opts.barsPerMinute : 1 / 5;
  const out: HistoricalSample[] = [];

  for (let i = warmup; i < bars.length - 2; i += step) {
    const hist = bars.slice(0, i + 1) as CandleData[];
    const ind = evaluateCandleIndicators(hist);
    if (ind.status !== 'VALID') continue;
    const ltp = bars[i].close;
    const rvol = rvolAt(bars, i);
    for (const ev of evaluateAllStrategies(hist, ltp, rvol, false)) {
      if (!ev.signal.isQualified) continue;
      const stop = Number(ev.signal.stopLossPrice) || 0;
      const target = Number(ev.signal.targetPrice) || 0;
      if (!(stop > 0) || !(target > 0)) continue;
      const holdMins = getStrategyMaxHoldingMins(ev.version);
      const maxHoldBars = Math.min(cap, Math.max(2, Math.round(holdMins * barsPerMinute)));
      const future = bars.slice(i + 1, i + 1 + maxHoldBars);
      const sim = simulateTrade(future, ev.signal.direction, ltp, stop, target, maxHoldBars);
      if (sim === null) continue;
      let netR = sim.r;
      if (opts.applyCosts !== false) {
        const qty = opts.quantity && opts.quantity > 0 ? opts.quantity : 100;
        const riskUSD = Math.abs(ltp - stop) * qty;
        const costUSD = calculateTransactionCosts(ltp, sim.exitPrice, qty, opts.costSegment ?? 'EQUITY_INTRADAY', opts.exchange ?? 'IEX').totalCostUSD;
        if (riskUSD > 0) netR = sim.r - costUSD / riskUSD;
      }
      out.push({ strategyVersion: ev.version, r: netR, timestampMs: bars[i].timestamp });
    }
  }
  return out;
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

export function screenStrategiesHistorically(
  symbol: string,
  bars: readonly CandleData[],
  opts: ScreenerOptions = {},
  precomputedSamples?: readonly HistoricalSample[]
): StrategyScreenResult {
  const samples = precomputedSamples ?? collectHistoricalSamples(bars, opts);
  const acc = new Map<string, number[]>();
  for (const s of samples) {
    const list = acc.get(s.strategyVersion) ?? [];
    list.push(s.r);
    acc.set(s.strategyVersion, list);
  }

  const strategies: StrategyScreenRow[] = [...acc.entries()].map(([strategyVersion, rs]) => {
    const total = rs.reduce((a, b) => a + b, 0);
    return {
      strategyVersion,
      n: rs.length,
      winRatePct: rs.length ? +((100 * rs.filter((v) => v > 0).length) / rs.length).toFixed(1) : 0,
      expectancyR: rs.length ? +(total / rs.length).toFixed(4) : 0,
      totalR: +total.toFixed(3)
    };
  }).sort((a, b) => b.expectancyR - a.expectancyR);

  return { symbol, bars: bars.length, strategies };
}

export interface StrategyWalkForwardRow {
  strategyVersion: string;
  trainN: number;
  testN: number;
  trainExpectancyR: number;
  testExpectancyR: number;
  trainWinRatePct: number;
  testWinRatePct: number;
  /** true only when the test (unseen) split also has positive expectancy. */
  heldUp: boolean;
  /**
   * SURVIVOR  = positive in-sample AND positive out-of-sample (held up).
   * OVERFIT   = positive in-sample but FAILED out-of-sample.
   * NO_EDGE   = not even positive in-sample (no usable historical edge).
   * INSUFFICIENT = too few samples in a split to judge.
   */
  verdict: 'SURVIVOR' | 'OVERFIT' | 'NO_EDGE' | 'INSUFFICIENT';
}

export interface StrategyWalkForwardResult {
  symbol: string;
  bars: number;
  trainFraction: number;
  minTrainN: number;
  minTestN: number;
  trainSamples: number;
  testSamples: number;
  /** Last train timestamp / first test timestamp (ms) — proves the split is ordered. */
  trainEndMs: number;
  testStartMs: number;
  strategies: StrategyWalkForwardRow[];
  survivors: string[];
}

export interface WalkForwardOptions extends ScreenerOptions {
  trainFraction?: number;
  minTrainN?: number;
  minTestN?: number;
}

/**
 * Real-data walk-forward: split the historical bars by TIME into an in-sample
 * (train) and an unseen out-of-sample (test) window, then report each strategy's
 * expectancy on BOTH. A strategy that only looks good in-sample is marked
 * OVERFIT. Research filter only — it never feeds calibration, ranking, or
 * execution (historical simulation cannot reproduce live fills/costs).
 */
export function screenStrategiesWalkForward(
  symbol: string,
  bars: readonly CandleData[],
  opts: WalkForwardOptions = {},
  precomputedSamples?: readonly HistoricalSample[]
): StrategyWalkForwardResult {
  const trainFraction = Math.min(0.9, Math.max(0.5, opts.trainFraction ?? 0.7));
  const minTrainN = Math.max(1, opts.minTrainN ?? 10);
  const minTestN = Math.max(1, opts.minTestN ?? 5);
  const samples = precomputedSamples ?? collectHistoricalSamples(bars, opts);
  const split = splitByTime(samples, { trainFraction, timeOf: (s) => s.timestampMs });

  const group = (list: readonly HistoricalSample[]) => {
    const m = new Map<string, number[]>();
    for (const s of list) {
      const arr = m.get(s.strategyVersion) ?? [];
      arr.push(s.r);
      m.set(s.strategyVersion, arr);
    }
    return m;
  };
  const trainMap = group(split.train);
  const testMap = group(split.test);
  const versions = new Set([...trainMap.keys(), ...testMap.keys()]);

  const strategies: StrategyWalkForwardRow[] = [...versions].map((strategyVersion) => {
    const train = trainMap.get(strategyVersion) ?? [];
    const test = testMap.get(strategyVersion) ?? [];
    const trainExpectancyR = +mean(train).toFixed(4);
    const testExpectancyR = +mean(test).toFixed(4);
    let verdict: StrategyWalkForwardRow['verdict'] = 'INSUFFICIENT';
    if (train.length >= minTrainN && test.length >= minTestN) {
      if (trainExpectancyR > 0 && testExpectancyR > 0) verdict = 'SURVIVOR';
      else if (trainExpectancyR > 0) verdict = 'OVERFIT';
      else verdict = 'NO_EDGE';
    }
    return {
      strategyVersion,
      trainN: train.length,
      testN: test.length,
      trainExpectancyR,
      testExpectancyR,
      trainWinRatePct: train.length ? +((100 * train.filter((v) => v > 0).length) / train.length).toFixed(1) : 0,
      testWinRatePct: test.length ? +((100 * test.filter((v) => v > 0).length) / test.length).toFixed(1) : 0,
      heldUp: verdict === 'SURVIVOR',
      verdict
    };
  }).sort((a, b) => b.testExpectancyR - a.testExpectancyR);

  return {
    symbol,
    bars: bars.length,
    trainFraction,
    minTrainN,
    minTestN,
    trainSamples: split.train.length,
    testSamples: split.test.length,
    trainEndMs: split.train.length ? split.train[split.train.length - 1].timestampMs : 0,
    testStartMs: split.test.length ? split.test[0].timestampMs : 0,
    strategies,
    survivors: strategies.filter((s) => s.heldUp).map((s) => s.strategyVersion)
  };
}

export interface StrategyRollingWalkForwardRow {
  strategyVersion: string;
  trainN: number;
  trainExpectancyR: number;
  testN: number;
  testExpectancyR: number;
  /** Test windows with enough samples to judge. */
  evaluableWindows: number;
  positiveWindows: number;
  windowTestExpectancyR: number[];
  heldUp: boolean;
  verdict: 'SURVIVOR' | 'OVERFIT' | 'NO_EDGE' | 'INSUFFICIENT';
}

export interface StrategyRollingWalkForwardResult {
  symbol: string;
  bars: number;
  folds: number;
  initialTrainFraction: number;
  minTrainN: number;
  minTestN: number;
  minWindowTestN: number;
  strategies: StrategyRollingWalkForwardRow[];
  survivors: string[];
}

/**
 * Multi-window (rolling) walk-forward: one initial in-sample train block, then
 * several sequential unseen out-of-sample windows. A strategy survives only when
 * it is positive in-sample AND positive in EVERY evaluable test window. This is a
 * stricter robustness check than the single split. Research filter only.
 */
export function screenStrategiesWalkForwardRolling(
  symbol: string,
  bars: readonly CandleData[],
  opts: WalkForwardOptions & { folds?: number } = {},
  precomputedSamples?: readonly HistoricalSample[]
): StrategyRollingWalkForwardResult {
  const initialTrainFraction = Math.min(0.8, Math.max(0.2, opts.trainFraction ?? 0.4));
  const folds = Math.max(2, Math.min(6, Math.floor(opts.folds ?? 3)));
  const minTrainN = Math.max(1, opts.minTrainN ?? 10);
  const minTestN = Math.max(1, opts.minTestN ?? 5);
  const minWindowTestN = Math.max(1, opts.minTestN ?? 3);

  const sorted = [...(precomputedSamples ?? collectHistoricalSamples(bars, opts))].sort((a, b) => a.timestampMs - b.timestampMs);
  const trainEnd = Math.max(1, Math.floor(sorted.length * initialTrainFraction));
  const train = sorted.slice(0, trainEnd);
  const testAll = sorted.slice(trainEnd);
  const perFold = Math.max(1, Math.ceil(testAll.length / folds));
  const foldBuckets: HistoricalSample[][] = [];
  for (let f = 0; f < folds; f++) {
    const bucket = testAll.slice(f * perFold, (f + 1) * perFold);
    if (bucket.length > 0) foldBuckets.push(bucket);
  }

  const byStrategy = (list: readonly HistoricalSample[]) => {
    const m = new Map<string, number[]>();
    for (const s of list) {
      const arr = m.get(s.strategyVersion) ?? [];
      arr.push(s.r);
      m.set(s.strategyVersion, arr);
    }
    return m;
  };
  const trainMap = byStrategy(train);
  const foldMaps = foldBuckets.map((b) => byStrategy(b));
  const versions = new Set<string>([...trainMap.keys(), ...foldMaps.flatMap((m) => [...m.keys()])]);

  const strategies: StrategyRollingWalkForwardRow[] = [...versions].map((strategyVersion) => {
    const trainRs = trainMap.get(strategyVersion) ?? [];
    const trainExpectancyR = +mean(trainRs).toFixed(4);
    const windowTestExpectancyR: number[] = [];
    let testN = 0;
    let testTotal = 0;
    let evaluableWindows = 0;
    let positiveWindows = 0;
    for (const m of foldMaps) {
      const rs = m.get(strategyVersion) ?? [];
      windowTestExpectancyR.push(rs.length ? +mean(rs).toFixed(4) : 0);
      testN += rs.length;
      testTotal += rs.reduce((a, b) => a + b, 0);
      if (rs.length >= minWindowTestN) {
        evaluableWindows += 1;
        if (mean(rs) > 0) positiveWindows += 1;
      }
    }
    const testExpectancyR = testN ? +(testTotal / testN).toFixed(4) : 0;

    let verdict: StrategyRollingWalkForwardRow['verdict'] = 'INSUFFICIENT';
    if (trainRs.length >= minTrainN && testN >= minTestN) {
      if (trainExpectancyR <= 0) verdict = 'NO_EDGE';
      else if (testExpectancyR > 0 && evaluableWindows >= 1 && positiveWindows === evaluableWindows) verdict = 'SURVIVOR';
      else verdict = 'OVERFIT';
    }
    return {
      strategyVersion,
      trainN: trainRs.length,
      trainExpectancyR,
      testN,
      testExpectancyR,
      evaluableWindows,
      positiveWindows,
      windowTestExpectancyR,
      heldUp: verdict === 'SURVIVOR',
      verdict
    };
  }).sort((a, b) => b.testExpectancyR - a.testExpectancyR);

  return {
    symbol,
    bars: bars.length,
    folds: foldBuckets.length,
    initialTrainFraction,
    minTrainN,
    minTestN,
    minWindowTestN,
    strategies,
    survivors: strategies.filter((s) => s.heldUp).map((s) => s.strategyVersion)
  };
}
