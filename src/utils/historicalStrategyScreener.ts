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

/** R outcome for one strategy trade, honoring the strategy's own stop/target/horizon. */
function simulateTrade(
  future: readonly CandleData[],
  direction: 'BUY' | 'SELL',
  entry: number,
  stop: number,
  target: number,
  maxHoldBars: number
): number | null {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return null;
  const n = Math.min(future.length, maxHoldBars);
  for (let j = 0; j < n; j++) {
    const b = future[j];
    const stopHit = direction === 'BUY' ? b.low <= stop : b.high >= stop;
    if (stopHit) return -1;
    const targetHit = direction === 'BUY' ? b.high >= target : b.low <= target;
    if (targetHit) return +Math.abs(target - entry) / risk;
  }
  const last = future[n - 1] ?? future[future.length - 1];
  if (!last) return null;
  const move = direction === 'BUY' ? last.close - entry : entry - last.close;
  return move / risk;
}

export function screenStrategiesHistorically(
  symbol: string,
  bars: readonly CandleData[],
  opts: ScreenerOptions = {}
): StrategyScreenResult {
  const step = Math.max(1, opts.step ?? 5);
  const warmup = Math.max(25, opts.minWarmupBars ?? 30);
  const cap = Math.max(2, opts.maxHoldBarsCap ?? 60);
  const barsPerMinute = opts.barsPerMinute && opts.barsPerMinute > 0 ? opts.barsPerMinute : 1 / 5;
  const acc = new Map<string, number[]>();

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
      const r = simulateTrade(future, ev.signal.direction, ltp, stop, target, maxHoldBars);
      if (r === null) continue;
      const list = acc.get(ev.version) ?? [];
      list.push(r);
      acc.set(ev.version, list);
    }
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
