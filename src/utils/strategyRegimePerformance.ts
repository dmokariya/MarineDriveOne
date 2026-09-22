/**
 * src/utils/strategyRegimePerformance.ts
 *
 * Research-only strategy x market-regime performance learning (US / Alpaca).
 *
 * Ported from GoldenGate/GreatWall with USD field names and MarineDrive's
 * 4-way `marketRegime` input mapped onto the canonical 6-way taxonomy.
 *
 * Measures each strategy SEPARATELY by market regime using trusted forward
 * evidence. For every (strategy, regime) combination it reports:
 *   trades, win rate, realised P&L, average winner/loss, expectancy,
 *   profit factor, and drawdown.
 *
 * This module is PURE and READ-ONLY. It never alters learning eligibility,
 * ranking, sizing, risk gates, or execution. It reuses the canonical
 * `isTrustedLearningOutcome` gate so it does not create a parallel trust system.
 */

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { computeEffectiveSampleSize } from './effectiveSampleSize.js';
import { MARKET_REGIME_6WAY_LABELS, type MarketRegime6Way } from './marketRegimeClassifier.js';

export const STRATEGY_REGIME_PERFORMANCE_VERSION = 'STRATEGY_REGIME_PERF_V1_2026_09_22';

const MIN_TRADES_FOR_METRICS = 5;
const MIN_TRADES_FOR_CONFIDENT = 30;

export interface PerformanceMetrics {
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  realizedPnlUSD: number;
  grossProfitUSD: number;
  grossLossUSD: number;
  avgWinnerUSD: number;
  avgLoserUSD: number;
  avgWinnerR: number;
  avgLoserR: number;
  expectancyR: number;
  expectancyUSD: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  maxDrawdownUSD: number;
  hasEnoughData: boolean;
  isConfident: boolean;
}

export interface StrategyRegimeMetrics extends PerformanceMetrics {
  strategyVersion: string;
  regime: MarketRegime6Way;
  effectiveN: number;
}

export interface StrategyRegimeReport {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  totalTrustedCount: number;
  /** Per-strategy overall metrics (all regimes combined). */
  byStrategy: Record<string, PerformanceMetrics & { effectiveN: number }>;
  /** Per-strategy x regime cross product. */
  byStrategyRegime: StrategyRegimeMetrics[];
  /** Per-regime aggregate across all strategies. */
  byRegime: Record<string, PerformanceMetrics & { effectiveN: number }>;
  /** Combinations with a positive expectancy and enough data, best first. */
  bestCombinations: StrategyRegimeMetrics[];
  /** Combinations with a negative expectancy and enough data, worst first. */
  worstCombinations: StrategyRegimeMetrics[];
}

/** Map any MarineDrive/GoldenGate regime label onto the canonical 6-way taxonomy. */
export function toRegime6Way(raw?: string): MarketRegime6Way {
  if (!raw) return 'UNCERTAIN';
  const r = raw.toUpperCase();
  if (r === 'TRENDING_UP' || r === 'BULLISH_TREND' || r === 'BULL_TREND_STRONG' || r === 'BULL_TREND_PULLBACK') return 'TRENDING_UP';
  if (r === 'TRENDING_DOWN' || r === 'BEARISH_TREND' || r === 'BEAR_TREND_STRONG' || r === 'BEAR_TREND_PULLBACK') return 'TRENDING_DOWN';
  if (r === 'RANGE_BOUND' || r === 'CHOPPY_SIDEWAYS' || r === 'RANGE_BOUND_LOW_VOL' || r === 'RANGE_BOUND_HIGH_VOL' || r === 'BREAKOUT_PENDING') return 'RANGE_BOUND';
  if (r === 'HIGH_VOLATILITY' || r === 'HIGH_VOLATILITY_EXPANSION') return 'HIGH_VOLATILITY';
  if (r === 'LOW_VOLATILITY' || r === 'COMPRESSION' || r === 'SQUEEZE_COMPRESSION') return 'LOW_VOLATILITY';
  return 'UNCERTAIN';
}

/**
 * Compute the canonical performance metrics for a set of outcomes.
 * Never throws; an empty list yields zeroed metrics with hasEnoughData=false.
 */
export function computePerformanceMetrics(outcomes: readonly EmpiricalTradeOutcome[]): PerformanceMetrics {
  const trades = outcomes.length;
  if (trades === 0) {
    return {
      trades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0,
      realizedPnlUSD: 0, grossProfitUSD: 0, grossLossUSD: 0,
      avgWinnerUSD: 0, avgLoserUSD: 0, avgWinnerR: 0, avgLoserR: 0,
      expectancyR: 0, expectancyUSD: 0, profitFactor: null,
      maxDrawdownR: 0, maxDrawdownUSD: 0, hasEnoughData: false, isConfident: false
    };
  }

  const sorted = [...outcomes].sort((a, b) => Number(a.timestampMs || 0) - Number(b.timestampMs || 0));

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let rSum = 0;
  let pnlSum = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winnerUsdSum = 0;
  let loserUsdSum = 0;
  let winnerRSum = 0;
  let loserRSum = 0;

  let peakR = 0;
  let cumR = 0;
  let maxDdR = 0;
  let peakPnl = 0;
  let cumPnl = 0;
  let maxDdPnl = 0;

  for (const o of sorted) {
    const r = Number(o.rMultiple) || 0;
    const pnl = Number(o.netPnlUSD) || 0;
    rSum += r;
    pnlSum += pnl;

    if (o.result === 'WIN') {
      wins++;
      grossProfit += Math.max(0, pnl);
      winnerUsdSum += pnl;
      winnerRSum += r;
    } else if (o.result === 'LOSS') {
      losses++;
      grossLoss += Math.abs(Math.min(0, pnl));
      loserUsdSum += Math.abs(pnl);
      loserRSum += Math.abs(r);
    } else {
      breakevens++;
    }

    cumR += r;
    if (cumR > peakR) peakR = cumR;
    const ddR = peakR - cumR;
    if (ddR > maxDdR) maxDdR = ddR;

    cumPnl += pnl;
    if (cumPnl > peakPnl) peakPnl = cumPnl;
    const ddPnl = peakPnl - cumPnl;
    if (ddPnl > maxDdPnl) maxDdPnl = ddPnl;
  }

  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : null);

  return {
    trades,
    wins,
    losses,
    breakevens,
    winRatePct: +((wins / trades) * 100).toFixed(1),
    realizedPnlUSD: +pnlSum.toFixed(2),
    grossProfitUSD: +grossProfit.toFixed(2),
    grossLossUSD: +grossLoss.toFixed(2),
    avgWinnerUSD: wins > 0 ? +(winnerUsdSum / wins).toFixed(2) : 0,
    avgLoserUSD: losses > 0 ? +(loserUsdSum / losses).toFixed(2) : 0,
    avgWinnerR: wins > 0 ? +(winnerRSum / wins).toFixed(3) : 0,
    avgLoserR: losses > 0 ? +(loserRSum / losses).toFixed(3) : 0,
    expectancyR: +(rSum / trades).toFixed(3),
    expectancyUSD: +(pnlSum / trades).toFixed(2),
    profitFactor: profitFactor !== null && isFinite(profitFactor) ? +profitFactor.toFixed(2) : (profitFactor === Infinity ? 999 : null),
    maxDrawdownR: +maxDdR.toFixed(2),
    maxDrawdownUSD: +maxDdPnl.toFixed(2),
    hasEnoughData: trades >= MIN_TRADES_FOR_METRICS,
    isConfident: trades >= MIN_TRADES_FOR_CONFIDENT
  };
}

/**
 * Build the full strategy x regime report from trusted outcomes only.
 */
export function computeStrategyRegimeReport(outcomes: readonly EmpiricalTradeOutcome[]): StrategyRegimeReport {
  const trusted = outcomes.filter(isTrustedLearningOutcome);

  const byStrategyMap = new Map<string, EmpiricalTradeOutcome[]>();
  const byRegimeMap = new Map<MarketRegime6Way, EmpiricalTradeOutcome[]>();
  const byComboMap = new Map<string, EmpiricalTradeOutcome[]>();

  for (const o of trusted) {
    const strategy = o.strategyVersion || 'UNKNOWN';
    const regime = toRegime6Way(o.marketRegime);
    if (!byStrategyMap.has(strategy)) byStrategyMap.set(strategy, []);
    byStrategyMap.get(strategy)!.push(o);
    if (!byRegimeMap.has(regime)) byRegimeMap.set(regime, []);
    byRegimeMap.get(regime)!.push(o);
    const key = `${strategy}::${regime}`;
    if (!byComboMap.has(key)) byComboMap.set(key, []);
    byComboMap.get(key)!.push(o);
  }

  const byStrategy: StrategyRegimeReport['byStrategy'] = {};
  for (const [strategy, list] of byStrategyMap) {
    const eff = computeEffectiveSampleSize(list);
    byStrategy[strategy] = { ...computePerformanceMetrics(list), effectiveN: eff.effectiveClusters };
  }

  const byRegime: StrategyRegimeReport['byRegime'] = {};
  for (const [regime, list] of byRegimeMap) {
    const eff = computeEffectiveSampleSize(list);
    byRegime[regime] = { ...computePerformanceMetrics(list), effectiveN: eff.effectiveClusters };
  }

  const byStrategyRegime: StrategyRegimeMetrics[] = [];
  for (const [key, list] of byComboMap) {
    const [strategy, regime] = key.split('::') as [string, MarketRegime6Way];
    const eff = computeEffectiveSampleSize(list);
    byStrategyRegime.push({
      strategyVersion: strategy,
      regime,
      ...computePerformanceMetrics(list),
      effectiveN: eff.effectiveClusters
    });
  }

  const eligible = byStrategyRegime.filter(c => c.hasEnoughData);
  const bestCombinations = eligible
    .filter(c => c.expectancyR > 0)
    .sort((a, b) => b.expectancyR - a.expectancyR)
    .slice(0, 5);
  const worstCombinations = eligible
    .filter(c => c.expectancyR < 0)
    .sort((a, b) => a.expectancyR - b.expectancyR)
    .slice(0, 5);

  return {
    version: STRATEGY_REGIME_PERFORMANCE_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    totalTrustedCount: trusted.length,
    byStrategy,
    byStrategyRegime: byStrategyRegime.sort((a, b) => b.trades - a.trades),
    byRegime,
    bestCombinations,
    worstCombinations
  };
}

/** Human-readable label for a 6-way regime. */
export function regimeLabel6Way(regime: MarketRegime6Way): string {
  return MARKET_REGIME_6WAY_LABELS[regime] || regime;
}

/** All canonical 6-way regimes in display order. */
export const ALL_MARKET_REGIMES_6WAY: MarketRegime6Way[] = [
  'TRENDING_UP',
  'TRENDING_DOWN',
  'RANGE_BOUND',
  'HIGH_VOLATILITY',
  'LOW_VOLATILITY',
  'UNCERTAIN'
];
