// src/utils/strategies/smartMoney.ts
// Smart-money / microstructure strategy family:
//   - ANCHORED_VWAP_V1   : volume-weighted average price anchored to a swing/session
//   - VOLUME_PROFILE_V1  : volume-at-price value area (OHLCV-approximated)
//   - LIQUIDITY_SWEEP_V1 : stop-run of a prior swing then reclaim (sweep reversal)
//   - ORDER_FLOW_IMBALANCE_V1 : Level-2 book imbalance (needs live depth; fails closed)
//
// DATA HONESTY:
//   Anchored VWAP, liquidity sweep and volume profile are computed from 5m OHLCV
//   candles only. Volume profile is an approximation (each bar's volume is spread
//   across the price range it traded) because tick/volume-at-price data is not
//   stored. Order flow uses the real top-of-book Level-2 depth when supplied and
//   refuses to emit a signal when it is missing/thin/one-sided — it never
//   substitutes a fabricated proxy for genuine depth.

import { CandleData } from '../../types';
import { evaluateCandleIndicators } from '../technicalIndicators';
import { etDateKey } from '../etClock';
import { calculateDepthImbalance } from '../quant/orderFlowDepth';
import type { DefinedStrategyRule, StrategyMarketContext, StrategySignalResult } from '../strategyTypes';

// ─── Pure helpers (exported for testing) ─────────────────────────────────────

/** Index of the first candle of the last ET session present in the series. */
export function sessionOpenIndex(candles: CandleData[]): number {
  if (candles.length === 0) return 0;
  const key = etDateKey(candles[candles.length - 1].timestamp);
  for (let i = candles.length - 1; i >= 0; i--) {
    if (etDateKey(candles[i].timestamp) !== key) return i + 1;
  }
  return 0;
}

/**
 * VWAP accumulated from `anchorIndex` to the end of the series, using the
 * typical price (H+L+C)/3 with each bar's volume. Undefined when out of range.
 */
export function anchoredVWAP(candles: CandleData[], anchorIndex: number): number | undefined {
  if (anchorIndex < 0 || anchorIndex >= candles.length) return undefined;
  let tpv = 0;
  let vol = 0;
  for (let i = anchorIndex; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const v = Math.max(1, c.volume || 1);
    tpv += tp * v;
    vol += v;
  }
  return vol > 0 ? +(tpv / vol).toFixed(2) : undefined;
}

/**
 * Confirmed pivot indices. A pivot high at i is strictly the highest high in
 * [i-left, i+right]; the last `right` bars are excluded because they are not yet
 * confirmed. Equal neighbouring extremes are not pivots.
 */
export function findPivotIndices(
  candles: CandleData[],
  kind: 'high' | 'low',
  left = 2,
  right = 2
): number[] {
  const out: number[] = [];
  for (let i = left; i < candles.length - right; i++) {
    let isPivot = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      const breaks = kind === 'high'
        ? candles[j].high > candles[i].high
        : candles[j].low < candles[i].low;
      if (breaks) { isPivot = false; break; }
    }
    if (isPivot) out.push(i);
  }
  return out;
}

export interface VolumeProfileResult {
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
}

/**
 * OHLCV-approximated volume profile. Each bar's volume is spread evenly across
 * the price bins its [low, high] range covers; the value area is the smallest
 * contiguous bin set around the POC containing >= 70% of total volume.
 */
export function computeVolumeProfile(candles: CandleData[], bins = 24): VolumeProfileResult | undefined {
  if (!candles || candles.length < 5) return undefined;
  let lo = Infinity;
  let hi = -Infinity;
  let total = 0;
  for (const c of candles) {
    lo = Math.min(lo, c.low);
    hi = Math.max(hi, c.high);
    total += Math.max(0, c.volume || 0);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo || total <= 0) return undefined;

  const binSize = (hi - lo) / bins;
  const hist = new Array<number>(bins).fill(0);
  for (const c of candles) {
    const v = Math.max(0, c.volume || 0);
    if (v === 0) continue;
    const bLow = Math.min(bins - 1, Math.max(0, Math.floor((c.low - lo) / binSize)));
    const bHigh = Math.min(bins - 1, Math.max(0, Math.floor((c.high - lo) / binSize)));
    const span = bHigh - bLow + 1;
    for (let b = bLow; b <= bHigh; b++) hist[b] += v / span;
  }

  let pocBin = 0;
  for (let b = 1; b < bins; b++) if (hist[b] > hist[pocBin]) pocBin = b;

  const target = total * 0.7;
  let captured = hist[pocBin];
  let lower = pocBin;
  let upper = pocBin;
  while (captured < target && (lower > 0 || upper < bins - 1)) {
    const nextLower = lower > 0 ? hist[lower - 1] : -1;
    const nextUpper = upper < bins - 1 ? hist[upper + 1] : -1;
    if (nextUpper >= nextLower) { upper++; captured += Math.max(0, nextUpper); }
    else { lower--; captured += Math.max(0, nextLower); }
  }

  return {
    poc: +(lo + (pocBin + 0.5) * binSize).toFixed(2),
    vah: +(lo + (upper + 1) * binSize).toFixed(2),
    val: +(lo + lower * binSize).toFixed(2),
    totalVolume: total
  };
}

function averageVolume(candles: CandleData[], period = 20): number {
  const n = candles.length;
  const slice = candles.slice(Math.max(0, n - 1 - period), n - 1);
  if (slice.length === 0) return 0;
  return slice.reduce((a, c) => a + (c.volume || 0), 0) / slice.length;
}

function reject(rationale: string, invalidationReason?: string): StrategySignalResult {
  return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale, invalidationReason };
}

// ─── Strategies ──────────────────────────────────────────────────────────────

export const smartMoneyStrategies: Record<string, DefinedStrategyRule> = {
  ANCHORED_VWAP_V1: {
    version: 'ANCHORED_VWAP_V1',
    name: 'Anchored VWAP Reclaim',
    description: 'Trend continuation after price reclaims a VWAP anchored to the most recent swing low (long) or swing high (short).',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'AVWAP anchored at the most recent confirmed swing low (long) / swing high (short)',
      'One of the last 4 bars pulled back to within 0.6% of the anchored VWAP',
      'Price holds/reclaims the AVWAP in the trend direction (EMA9 vs EMA21 aligned)'
    ],
    stopLossRule: '0.6 ATR beyond the anchored VWAP',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Candle close through the anchored VWAP against the position',
    timeStopRule: 'Exit after 40 minutes if the move has not extended',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 30) {
        return reject('Missing candle data for anchored VWAP', 'Insufficient candle history');
      }
      const lowPivots = findPivotIndices(candles, 'low');
      const highPivots = findPivotIndices(candles, 'high');
      const longAnchor = lowPivots.length > 0 ? lowPivots[lowPivots.length - 1] : sessionOpenIndex(candles);
      const shortAnchor = highPivots.length > 0 ? highPivots[highPivots.length - 1] : sessionOpenIndex(candles);
      const avwapLong = anchoredVWAP(candles, longAnchor);
      const avwapShort = anchoredVWAP(candles, shortAnchor);
      if (avwapLong === undefined || avwapShort === undefined) {
        return reject('Unable to compute anchored VWAP');
      }
      const last = candles[candles.length - 1];
      const touchedSupport = candles.slice(-4).some((c) => Math.abs(c.low - avwapLong) / avwapLong <= 0.006);
      const touchedResistance = candles.slice(-4).some((c) => Math.abs(c.high - avwapShort) / avwapShort <= 0.006);
      const bull = currentLtp > avwapLong && touchedSupport && (ind.ema9 || 0) > (ind.ema21 || 0) && currentLtp > last.open;
      const bear = currentLtp < avwapShort && touchedResistance && (ind.ema9 || 0) < (ind.ema21 || 0) && currentLtp < last.open;
      if (!bull && !bear) {
        return reject(`No anchored-VWAP reclaim (AVWAP long $${avwapLong}, short $${avwapShort}).`, 'Price not reclaiming the anchored VWAP');
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const anchorVwap = bull ? avwapLong : avwapShort;
      const risk = ind.atr14 * 0.6;
      const stopLossPrice = +(bull ? anchorVwap - risk : anchorVwap + risk).toFixed(2);
      const targetPrice = +(bull ? currentLtp + risk * 2.0 : currentLtp - risk * 2.0).toFixed(2);
      let modelScore = 74;
      if (Math.abs(currentLtp - anchorVwap) / anchorVwap > 0.002) modelScore += 6;
      if (ind.adx14 && ind.adx14 >= 22) modelScore += 6;
      return {
        isQualified: modelScore >= 74,
        direction,
        modelScore: Math.min(93, modelScore),
        stopLossPrice,
        targetPrice,
        rationale: `Anchored VWAP ${bull ? 'reclaim above' : 'rejection below'} support/resistance at $${anchorVwap} (ATR $${ind.atr14}).`
      };
    }
  },

  VOLUME_PROFILE_V1: {
    version: 'VOLUME_PROFILE_V1',
    name: 'Volume Profile Value-Area Breakout',
    description: 'Breakout with acceptance outside the 70% value area (above VAH / below VAL) confirmed by above-average volume.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: [
      'Close accepts beyond the value-area high (long) or low (short)',
      'Current volume >= 1.2x the 20-bar average',
      'Volume-at-price profile built from the recent 60 bars (OHLCV approximation)'
    ],
    stopLossRule: '0.9 ATR beyond entry (inside the value area)',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Close back inside the value area',
    timeStopRule: 'Exit after 35 minutes if the breakout stalls',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 30) {
        return reject('Missing candle data for volume profile', 'Insufficient candle history');
      }
      const profile = computeVolumeProfile(candles.slice(-60));
      if (!profile) return reject('Unable to compute volume profile');
      const last = candles[candles.length - 1];
      const avgVol = averageVolume(candles, 20);
      const volConfirms = avgVol > 0 && (last.volume || 0) >= avgVol * 1.2;
      const bull = last.close > profile.vah && currentLtp > profile.vah;
      const bear = last.close < profile.val && currentLtp < profile.val;
      if ((!bull && !bear) || !volConfirms) {
        return reject(`Price inside/at value area [${profile.val}–${profile.vah}] POC $${profile.poc} (vol ${(last.volume || 0)} vs avg ${avgVol.toFixed(0)}).`, 'No value-area breakout with volume');
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const risk = ind.atr14 * 0.9;
      const stopLossPrice = +(bull ? currentLtp - risk : currentLtp + risk).toFixed(2);
      const targetPrice = +(bull ? currentLtp + risk * 2.0 : currentLtp - risk * 2.0).toFixed(2);
      return {
        isQualified: true,
        direction,
        modelScore: bull ? 76 : 74,
        stopLossPrice,
        targetPrice,
        rationale: `Value-area ${bull ? 'breakout above VAH' : 'breakdown below VAL'} $${bull ? profile.vah : profile.val} (POC $${profile.poc}) on ${(last.volume / Math.max(1, avgVol)).toFixed(1)}x volume.`
      };
    }
  },

  LIQUIDITY_SWEEP_V1: {
    version: 'LIQUIDITY_SWEEP_V1',
    name: 'Liquidity Sweep Reversal',
    description: 'Reversal after a prior swing high/low is swept (stop-run) and price closes back inside, signalling absorption.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'A recent bar wicks through a confirmed prior swing low (long) / swing high (short)',
      'The bar closes back inside the swept level (rejection wick > body)',
      'Price holds beyond the reclaimed level at entry'
    ],
    stopLossRule: '0.3 ATR beyond the sweep extreme',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Close beyond the swept extreme',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 30) {
        return reject('Missing candle data for liquidity sweep', 'Insufficient candle history');
      }
      // Confirmed pivots only (exclude the last 3 bars, which are the sweep candidates).
      const lowPivots = findPivotIndices(candles.slice(0, -3), 'low').map((i) => i);
      const highPivots = findPivotIndices(candles.slice(0, -3), 'high').map((i) => i);
      if (lowPivots.length === 0 && highPivots.length === 0) {
        return reject('No confirmed swing levels to sweep');
      }
      const swingLow = lowPivots.length > 0 ? candles[lowPivots[lowPivots.length - 1]].low : undefined;
      const swingHigh = highPivots.length > 0 ? candles[highPivots[highPivots.length - 1]].high : undefined;
      const recent = candles.slice(-3);
      let bullSweepLow: number | undefined;
      let bearSweepHigh: number | undefined;
      for (const c of recent) {
        const body = Math.max(0.0001, Math.abs(c.close - c.open));
        const lowerWick = Math.min(c.open, c.close) - c.low;
        const upperWick = c.high - Math.max(c.open, c.close);
        if (swingLow !== undefined && c.low < swingLow && c.close > swingLow && lowerWick > body * 1.2) {
          bullSweepLow = c.low;
        }
        if (swingHigh !== undefined && c.high > swingHigh && c.close < swingHigh && upperWick > body * 1.2) {
          bearSweepHigh = c.high;
        }
      }
      const bull = bullSweepLow !== undefined && swingLow !== undefined && currentLtp > swingLow;
      const bear = bearSweepHigh !== undefined && swingHigh !== undefined && currentLtp < swingHigh;
      if (!bull && !bear) {
        return reject('No liquidity sweep + reclaim in the last 3 bars.', 'Sweep level not reclaimed');
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const extreme = bull ? (bullSweepLow as number) : (bearSweepHigh as number);
      const risk = ind.atr14 * 0.6 + Math.abs(currentLtp - extreme) * 0.5;
      const stopLossPrice = +(bull ? extreme - ind.atr14 * 0.3 : extreme + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(bull ? currentLtp + risk * 2.0 : currentLtp - risk * 2.0).toFixed(2);
      return {
        isQualified: true,
        direction,
        modelScore: 75,
        stopLossPrice,
        targetPrice,
        rationale: `Liquidity sweep of ${bull ? 'swing low' : 'swing high'} $${extreme} then reclaim; absorption reversal.`
      };
    }
  },

  ORDER_FLOW_IMBALANCE_V1: {
    version: 'ORDER_FLOW_IMBALANCE_V1',
    name: 'Order-Flow Depth Imbalance',
    description: 'Continuation on genuine Level-2 book imbalance aligned with momentum and VWAP; fails closed without trustworthy depth.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: [
      'Top-5 depth imbalance >= +0.25 (long) or <= -0.25 (short)',
      'Depth quality is sufficient (not missing/one-sided/thin)',
      'Candle close and price agree with VWAP/momentum direction'
    ],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Depth imbalance flips or price closes against the entry',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp, _rvol, _isOption, context?: StrategyMarketContext) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 26) {
        return reject('Missing candle data for order flow', 'Insufficient candle history');
      }
      const depth = context?.depth;
      const flow = calculateDepthImbalance(depth, currentLtp);
      if (flow.depthQuality === 'MISSING' || flow.depthQuality === 'ONE_SIDED' || flow.depthQuality === 'THIN') {
        return reject(`Order flow requires trustworthy Level-2 depth (quality: ${flow.depthQuality}).`, 'Depth unavailable or unreliable');
      }
      const last = candles[candles.length - 1];
      const prev = candles[candles.length - 2];
      const aboveVwap = ind.trueVWAP !== undefined ? currentLtp >= ind.trueVWAP : true;
      const belowVwap = ind.trueVWAP !== undefined ? currentLtp <= ind.trueVWAP : true;
      const bull = flow.imbalanceNormalized >= 0.25 && last.close > prev.close && aboveVwap;
      const bear = flow.imbalanceNormalized <= -0.25 && last.close < prev.close && belowVwap;
      if (!bull && !bear) {
        return reject(`Depth ${flow.imbalanceNormalized >= 0 ? '+' : ''}${flow.imbalanceNormalized} (${flow.flowBias}) does not align with price/VWAP.`, 'Flow and price disagree');
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const risk = ind.atr14 * 0.8;
      const stopLossPrice = +(bull ? currentLtp - risk : currentLtp + risk).toFixed(2);
      const targetPrice = +(bull ? currentLtp + risk * 2.0 : currentLtp - risk * 2.0).toFixed(2);
      let modelScore = 74;
      if (Math.abs(flow.imbalanceNormalized) >= 0.35) modelScore += 8;
      if (flow.institutionalAbsorption) modelScore += 5;
      return {
        isQualified: modelScore >= 74,
        direction,
        modelScore: Math.min(94, modelScore),
        stopLossPrice,
        targetPrice,
        rationale: `Order-flow ${flow.flowBias} (imbalance ${flow.imbalanceNormalized >= 0 ? '+' : ''}${flow.imbalanceNormalized}) with ${bull ? 'bullish' : 'bearish'} price/VWAP alignment.`
      };
    }
  }
};
