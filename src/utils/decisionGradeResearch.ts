// src/utils/decisionGradeResearch.ts
// DECISION-GRADE RESEARCH (read-only): one scoreboard that ranks
// strategy x exit-policy x regime by ROLLING out-of-sample expectancy, after
// real costs, with an honesty-aware effective sample size and a PASS/FAIL bar.
//
// Purpose: replace ad-hoc tuning with a single reproducible basis-of-decision.
// A configuration PASSES only when it is positive in-sample AND positive in
// EVERY evaluable out-of-sample window, on a minimum effective sample.
//
// RESEARCH ONLY. Never feeds calibration, ranking, execution, or evidence.
// Lookahead-safe: a decision at bar i uses only bars <= i; the outcome uses only
// later bars.

import { evaluateAllStrategies, getStrategyMaxHoldingMins } from './strategyRegistry.js';
import { evaluateCandleIndicators } from './technicalIndicators.js';
import { calculateTransactionCosts } from './riskGate.js';
import { HIST_EXIT_POLICIES, type ExitPolicyName } from './historicalExitPolicyStudy.js';
import { computeEffectiveSampleSize } from './effectiveSampleSize.js';
import type { CandleData } from '../types.js';

export type DecisionRegime = 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY';

export interface DecisionSample {
  strategyVersion: string;
  symbol: string;
  regime: DecisionRegime;
  timeBucket: string;
  direction: 'BUY' | 'SELL';
  /** Entry price (bar close). */
  entry: number;
  /** Initial risk per share = |entry - strategy stop|. */
  risk: number;
  maxHoldBars: number;
  /** Bars AFTER entry, used to evaluate any exit policy (lookahead-safe). */
  forward: CandleData[];
  timestampMs: number;
}

export interface DecisionOptions {
  step?: number;
  minWarmupBars?: number;
  maxHoldBarsCap?: number;
  barsPerMinute?: number;
  quantity?: number;
  costSegment?: 'EQUITY_INTRADAY' | 'OPTION';
  exchange?: string;
  applyCosts?: boolean;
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

export function classifyDecisionRegime(
  ema9: number | undefined,
  ema21: number | undefined,
  atrPct: number
): DecisionRegime {
  if (atrPct >= 2.5) return 'HIGH_VOLATILITY';
  if (ema9 !== undefined && ema21 !== undefined) {
    if (ema9 > ema21) return 'BULLISH_TREND';
    if (ema9 < ema21) return 'BEARISH_TREND';
  }
  return 'CHOPPY_SIDEWAYS';
}

/** Lookahead-safe collection of per-strategy samples retaining entry/risk/path/regime. */
export function collectDecisionSamples(
  bars: readonly CandleData[],
  symbol: string,
  opts: DecisionOptions = {}
): DecisionSample[] {
  const step = Math.max(1, opts.step ?? 5);
  const warmup = Math.max(25, opts.minWarmupBars ?? 30);
  const cap = Math.max(2, opts.maxHoldBarsCap ?? 60);
  const barsPerMinute = opts.barsPerMinute && opts.barsPerMinute > 0 ? opts.barsPerMinute : 1 / 5;
  const out: DecisionSample[] = [];

  for (let i = warmup; i < bars.length - 2; i += step) {
    const hist = bars.slice(0, i + 1) as CandleData[];
    const ind = evaluateCandleIndicators(hist);
    if (ind.status !== 'VALID') continue;
    const ltp = bars[i].close;
    if (!(ltp > 0)) continue;
    const atrPct = ind.atr14 && ltp > 0 ? (ind.atr14 / ltp) * 100 : 0;
    const regime = classifyDecisionRegime(ind.ema9, ind.ema21, atrPct);
    const rvol = rvolAt(bars, i);
    for (const ev of evaluateAllStrategies(hist, ltp, rvol, false)) {
      if (!ev.signal.isQualified) continue;
      const stop = Number(ev.signal.stopLossPrice) || 0;
      const risk = Math.abs(ltp - stop);
      if (!(risk > 0)) continue;
      const holdMins = getStrategyMaxHoldingMins(ev.version);
      const maxHoldBars = Math.min(cap, Math.max(2, Math.round(holdMins * barsPerMinute)));
      const forward = bars.slice(i + 1, i + 1 + maxHoldBars) as CandleData[];
      if (forward.length < 1) continue;
      out.push({
        strategyVersion: ev.version,
        symbol: symbol.toUpperCase(),
        regime,
        timeBucket: 'SESSION',
        direction: ev.signal.direction,
        entry: ltp,
        risk,
        maxHoldBars,
        forward,
        timestampMs: bars[i].timestamp
      });
    }
  }
  return out;
}

export interface PolicyOutcome { grossR: number; exitPrice: number; }

/** Simulate one exit policy over a sample's forward path (matches the exit study). */
export function rForPolicy(s: DecisionSample, policy: ExitPolicyName): PolicyOutcome {
  const isBuy = s.direction === 'BUY';
  const risk = s.risk;
  const stopPrice = isBuy ? s.entry - risk : s.entry + risk;
  const trailMult = 3;
  let extreme = s.entry;
  let trailStop = stopPrice;
  const n = Math.min(s.forward.length, s.maxHoldBars);
  for (let j = 0; j < n; j++) {
    const b = s.forward[j];
    const hitStop = isBuy ? b.low <= stopPrice : b.high >= stopPrice;
    if (hitStop) return { grossR: -1, exitPrice: stopPrice };
    if (policy === 'FIXED_1R') {
      const tgt = isBuy ? s.entry + risk : s.entry - risk;
      if (isBuy ? b.high >= tgt : b.low <= tgt) return { grossR: 1, exitPrice: tgt };
    } else if (policy === 'FIXED_2R') {
      const tgt = isBuy ? s.entry + 2 * risk : s.entry - 2 * risk;
      if (isBuy ? b.high >= tgt : b.low <= tgt) return { grossR: 2, exitPrice: tgt };
    } else if (policy === 'TRAILING_ATR') {
      if (isBuy) {
        if (b.high > extreme) { extreme = b.high; trailStop = Math.max(trailStop, extreme - trailMult * risk); }
        if (b.low <= trailStop) return { grossR: (trailStop - s.entry) / risk, exitPrice: trailStop };
      } else {
        if (b.low < extreme) { extreme = b.low; trailStop = Math.min(trailStop, extreme + trailMult * risk); }
        if (b.high >= trailStop) return { grossR: (s.entry - trailStop) / risk, exitPrice: trailStop };
      }
    }
    // TIME_STOP: hold (no target).
  }
  const last = s.forward[n - 1] ?? s.forward[s.forward.length - 1];
  const price = last ? last.close : s.entry;
  return { grossR: isBuy ? (price - s.entry) / risk : (s.entry - price) / risk, exitPrice: price };
}

/** Gross R minus real round-trip cost expressed in R. */
export function netROfPolicy(s: DecisionSample, policy: ExitPolicyName, opts: DecisionOptions = {}): number {
  const { grossR, exitPrice } = rForPolicy(s, policy);
  if (opts.applyCosts === false) return grossR;
  const qty = opts.quantity && opts.quantity > 0 ? opts.quantity : 100;
  const riskUSD = s.risk * qty;
  if (!(riskUSD > 0)) return grossR;
  const costUSD = calculateTransactionCosts(s.entry, exitPrice, qty, opts.costSegment ?? 'EQUITY_INTRADAY', opts.exchange ?? 'IEX').totalCostUSD;
  return grossR - costUSD / riskUSD;
}

export const DECISION_ACCEPTANCE = {
  minEffectiveN: 40,
  minTestExpectancyR: 0.02,
  trainFraction: 0.4,
  folds: 3,
  minWindowEffectiveN: 4
};

export type DecisionVerdict = 'PASS' | 'OVERFIT' | 'NO_EDGE' | 'INSUFFICIENT';

export interface DecisionRow {
  strategyVersion: string;
  policy: ExitPolicyName;
  n: number;
  effectiveN: number;
  trainExpectancyR: number;
  testExpectancyR: number;
  evaluableWindows: number;
  positiveWindows: number;
  windowTestExpectancyR: number[];
  verdict: DecisionVerdict;
}

export interface RegimePolicyRow {
  regime: DecisionRegime;
  policy: ExitPolicyName;
  n: number;
  effectiveN: number;
  expectancyR: number;
}

export interface DecisionGradeReport {
  version: 'DECISION_RESEARCH_V1';
  researchOnly: true;
  mayAlterTrading: false;
  generatedAtMs: number;
  symbols: string[];
  acceptance: typeof DECISION_ACCEPTANCE;
  rows: DecisionRow[];
  winners: Array<Pick<DecisionRow, 'strategyVersion' | 'policy' | 'effectiveN' | 'testExpectancyR' | 'positiveWindows' | 'evaluableWindows'>>;
  regimePolicy: RegimePolicyRow[];
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function effectiveN(rows: readonly DecisionSample[]): number {
  const objs = rows.map((r) => ({
    symbol: r.symbol, underlying: r.symbol, marketRegime: r.regime, timeBucket: r.timeBucket, timestampMs: r.timestampMs
  }));
  return computeEffectiveSampleSize(objs as never).effectiveClusters;
}

/**
 * Rolling out-of-sample evaluation of every strategy x exit-policy pair, pooled
 * across symbols. Verdict PASS requires: positive train, positive test, positive
 * in EVERY evaluable window, and effectiveN >= acceptance.minEffectiveN.
 */
export function evaluateDecisionGrid(
  samples: readonly DecisionSample[],
  symbols: readonly string[],
  opts: DecisionOptions & { acceptance?: Partial<typeof DECISION_ACCEPTANCE> } = {}
): DecisionGradeReport {
  const acc = { ...DECISION_ACCEPTANCE, ...(opts.acceptance ?? {}) };
  const trainFraction = Math.min(0.9, Math.max(0.2, acc.trainFraction));
  const folds = Math.max(2, Math.min(6, Math.floor(acc.folds)));

  const rows: DecisionRow[] = [];
  const regimeAgg = new Map<string, { n: number; totalR: number; rows: DecisionSample[] }>();

  const groupKey = new Set<string>();
  for (const s of samples) for (const p of HIST_EXIT_POLICIES) groupKey.add(`${s.strategyVersion}\u0000${p}`);

  // Precompute net R per sample per policy once.
  const netByPolicy = new Map<ExitPolicyName, Map<DecisionSample, number>>();
  for (const p of HIST_EXIT_POLICIES) {
    const m = new Map<DecisionSample, number>();
    for (const s of samples) m.set(s, netROfPolicy(s, p, opts));
    netByPolicy.set(p, m);
  }

  for (const key of groupKey) {
    const [strategyVersion, policyStr] = key.split('\u0000') as [string, ExitPolicyName];
    const policy = policyStr;
    const items = samples
      .filter((s) => s.strategyVersion === strategyVersion)
      .map((s) => ({ ts: s.timestampMs, r: netByPolicy.get(policy)!.get(s) as number }))
      .sort((a, b) => a.ts - b.ts);
    if (items.length === 0) continue;

    const groupSamples = samples.filter((s) => s.strategyVersion === strategyVersion);
    const trainEnd = Math.max(1, Math.floor(items.length * trainFraction));
    const train = items.slice(0, trainEnd);
    const testAll = items.slice(trainEnd);
    const perFold = Math.max(1, Math.ceil(testAll.length / folds));
    const foldBuckets: Array<typeof items> = [];
    for (let f = 0; f < folds; f++) {
      const b = testAll.slice(f * perFold, (f + 1) * perFold);
      if (b.length > 0) foldBuckets.push(b);
    }

    const trainE = +mean(train.map((x) => x.r)).toFixed(4);
    const windowE = foldBuckets.map((b) => +mean(b.map((x) => x.r)).toFixed(4));
    const testRs = testAll.map((x) => x.r);
    const testE = +mean(testRs).toFixed(4);
    let evaluable = 0;
    let positive = 0;
    for (const b of foldBuckets) {
      if (b.length >= acc.minWindowEffectiveN) {
        evaluable += 1;
        if (mean(b.map((x) => x.r)) > 0) positive += 1;
      }
    }
    const effN = effectiveN(groupSamples);

    let verdict: DecisionVerdict = 'INSUFFICIENT';
    if (items.length >= acc.minEffectiveN && evaluable >= 1 && effN >= acc.minEffectiveN) {
      if (trainE <= 0) verdict = 'NO_EDGE';
      else if (testE >= acc.minTestExpectancyR && positive === evaluable) verdict = 'PASS';
      else verdict = 'OVERFIT';
    }

    rows.push({
      strategyVersion, policy,
      n: items.length, effectiveN: effN,
      trainExpectancyR: trainE, testExpectancyR: testE,
      evaluableWindows: evaluable, positiveWindows: positive,
      windowTestExpectancyR: windowE, verdict
    });
  }

  // Regime x policy expectancy (pooled across strategies).
  for (const s of samples) {
    for (const p of HIST_EXIT_POLICIES) {
      const k = `${s.regime}\u0000${p}`;
      const a = regimeAgg.get(k) ?? { n: 0, totalR: 0, rows: [] };
      a.n += 1;
      a.totalR += netByPolicy.get(p)!.get(s) as number;
      a.rows.push(s);
      regimeAgg.set(k, a);
    }
  }
  const regimePolicy: RegimePolicyRow[] = [...regimeAgg.entries()].map(([k, a]) => {
    const [regime, policy] = k.split('\u0000') as [DecisionRegime, ExitPolicyName];
    return {
      regime, policy, n: a.n,
      effectiveN: effectiveN(a.rows),
      expectancyR: a.n ? +(a.totalR / a.n).toFixed(4) : 0
    };
  });

  rows.sort((a, b) => b.testExpectancyR - a.testExpectancyR);
  const winners = rows
    .filter((r) => r.verdict === 'PASS')
    .map((r) => ({ strategyVersion: r.strategyVersion, policy: r.policy, effectiveN: r.effectiveN, testExpectancyR: r.testExpectancyR, positiveWindows: r.positiveWindows, evaluableWindows: r.evaluableWindows }));

  return {
    version: 'DECISION_RESEARCH_V1',
    researchOnly: true,
    mayAlterTrading: false,
    generatedAtMs: Date.now(),
    symbols: [...symbols],
    acceptance: acc,
    rows,
    winners,
    regimePolicy
  };
}
