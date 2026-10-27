// src/utils/quant/multiTimeframeConfluence.ts
// Multi-Timeframe (MTF) Trend & Momentum Confluence Engine
// Aggregates 1-minute tactical candles and constructs 5-minute / 15-minute synthetic/authoritative views.
// Evaluates trend alignment across 1m, 5m, and 15m timeframes to filter false counter-trend signals.

import { CandleData } from '../../types';
import { calculateEMA, calculateRSI, calculateTrueVWAP } from '../technicalIndicators';

// Cached formatter: `toLocaleTimeString` rebuilds an ICU formatter on every call.
// Resampling runs for each candidate each cycle, so rebuilding it there blocks
// the server event loop and makes /api/health and the UI sluggish.
const bucketTimeFormatter = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' });
function bucketTimeLabel(ms: number): string {
  return bucketTimeFormatter.format(new Date(ms));
}

export interface TimeframeTrend {
  timeframe: '1m' | '5m' | '15m';
  trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  ema9?: number;
  ema21?: number;
  rsi14?: number;
  vwap?: number;
  close: number;
  momentumScore: number; // 0-100
}

export interface MultiTimeframeAlignment {
  isAligned: boolean; // True if tactical 1m and higher timeframes agree
  overallDirection: 'BULLISH' | 'BEARISH' | 'CONFLICTED' | 'NEUTRAL';
  alignmentScore: number; // 0 to 100
  timeframes: {
    tf1m: TimeframeTrend;
    tf5m?: TimeframeTrend;
    tf15m?: TimeframeTrend;
  };
  scoreAdjustment: number; // -12 to +10 for confluence scoring
  counterTrendWarning: boolean;
  rationale: string;
}

/**
 * Resamples 1-minute candle bars into higher timeframe bars (5m or 15m).
 */
export function resampleCandles(candles: CandleData[], intervalMinutes: number): CandleData[] {
  if (!candles || candles.length === 0) return [];
  if (intervalMinutes <= 1) return candles;

  const resampled: CandleData[] = [];
  const barIntervalMs = intervalMinutes * 60 * 1000;

  let currentBucketStart = -1;
  let currentOpen = 0;
  let currentHigh = -Infinity;
  let currentLow = Infinity;
  let currentClose = 0;
  let currentVol = 0;
  let bucketCount = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const ts = typeof c.timestamp === 'number' && c.timestamp > 0 ? c.timestamp : (i * 60 * 1000);
    const bucketStart = Math.floor(ts / barIntervalMs) * barIntervalMs;

    if (currentBucketStart === -1 || bucketStart !== currentBucketStart) {
      if (bucketCount > 0) {
        resampled.push({
          time: bucketTimeLabel(currentBucketStart),
          timestamp: currentBucketStart,
          open: currentOpen,
          high: currentHigh,
          low: currentLow,
          close: currentClose,
          volume: currentVol
        });
      }
      currentBucketStart = bucketStart;
      currentOpen = c.open;
      currentHigh = c.high;
      currentLow = c.low;
      currentClose = c.close;
      currentVol = c.volume || 0;
      bucketCount = 1;
    } else {
      currentHigh = Math.max(currentHigh, c.high);
      currentLow = Math.min(currentLow, c.low);
      currentClose = c.close;
      currentVol += (c.volume || 0);
      bucketCount++;
    }
  }

  if (bucketCount > 0) {
    resampled.push({
      time: bucketTimeLabel(currentBucketStart),
      timestamp: currentBucketStart,
      open: currentOpen,
      high: currentHigh,
      low: currentLow,
      close: currentClose,
      volume: currentVol
    });
  }

  return resampled;
}

/**
 * Analyzes trend and momentum for a specific candle series.
 */
function analyzeSingleTimeframe(candles: CandleData[], tf: '1m' | '5m' | '15m'): TimeframeTrend {
  if (!candles || candles.length === 0) {
    return {
      timeframe: tf,
      trend: 'NEUTRAL',
      close: 0,
      momentumScore: 50
    };
  }

  const latestClose = candles[candles.length - 1].close;
  const firstClose = candles[0].close;
  const ema9 = calculateEMA(candles, Math.min(9, candles.length));
  const ema21 = calculateEMA(candles, Math.min(21, candles.length));
  const rsi14 = calculateRSI(candles, Math.min(14, candles.length));
  const vwapRes = calculateTrueVWAP(candles);

  let trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  let momentumScore = 50;

  // Price slope over available candles
  const priceSlopePct = firstClose > 0 ? ((latestClose - firstClose) / firstClose) * 100 : 0;

  const isAboveEma = ema9 && ema21 ? (latestClose > ema9 && ema9 > ema21) : (ema9 ? latestClose > ema9 : priceSlopePct > 0.05);
  const isBelowEma = ema9 && ema21 ? (latestClose < ema9 && ema9 < ema21) : (ema9 ? latestClose < ema9 : priceSlopePct < -0.05);
  const isAboveVwap = vwapRes ? latestClose >= vwapRes.vwap : priceSlopePct >= 0;
  const isBelowVwap = vwapRes ? latestClose < vwapRes.vwap : priceSlopePct <= 0;

  if ((isAboveEma && isAboveVwap) || (priceSlopePct > 0.15 && (rsi14 === undefined || rsi14 >= 50))) {
    trend = 'BULLISH';
    momentumScore = Math.min(95, Math.round(55 + (rsi14 ? (rsi14 - 50) * 0.8 : Math.min(30, priceSlopePct * 20))));
  } else if ((isBelowEma && isBelowVwap) || (priceSlopePct < -0.15 && (rsi14 === undefined || rsi14 <= 50))) {
    trend = 'BEARISH';
    momentumScore = Math.max(5, Math.round(45 - (rsi14 ? (50 - rsi14) * 0.8 : Math.min(30, Math.abs(priceSlopePct) * 20))));
  }

  return {
    timeframe: tf,
    trend,
    ema9,
    ema21,
    rsi14,
    vwap: vwapRes?.vwap,
    close: latestClose,
    momentumScore
  };
}

/**
 * Evaluates Multi-Timeframe Alignment across 1m, 5m, and 15m.
 * Generates an overall alignment score, conflict detection, and mathematical score adjustment.
 */
export function evaluateMultiTimeframeAlignment(
  candles1m?: CandleData[],
  targetDirection: 'BUY' | 'SELL' = 'BUY'
): MultiTimeframeAlignment {
  if (!candles1m || candles1m.length < 5) {
    return {
      isAligned: true, // Default neutral pass if insufficient history
      overallDirection: 'NEUTRAL',
      alignmentScore: 50,
      timeframes: {
        tf1m: { timeframe: '1m', trend: 'NEUTRAL', close: 0, momentumScore: 50 }
      },
      scoreAdjustment: 0,
      counterTrendWarning: false,
      rationale: 'Insufficient candle history for full MTF aggregation (defaulted to single-tick mode).'
    };
  }

  const tf1m = analyzeSingleTimeframe(candles1m, '1m');
  const candles5m = resampleCandles(candles1m, 5);
  const tf5m = candles5m.length >= 3 ? analyzeSingleTimeframe(candles5m, '5m') : undefined;
  const candles15m = resampleCandles(candles1m, 15);
  const tf15m = candles15m.length >= 2 ? analyzeSingleTimeframe(candles15m, '15m') : undefined;

  let bullishVotes = 0;
  let bearishVotes = 0;
  let totalVotes = 1;

  if (tf1m.trend === 'BULLISH') bullishVotes++;
  else if (tf1m.trend === 'BEARISH') bearishVotes++;

  if (tf5m) {
    totalVotes++;
    if (tf5m.trend === 'BULLISH') bullishVotes++;
    else if (tf5m.trend === 'BEARISH') bearishVotes++;
  }

  if (tf15m) {
    totalVotes++;
    if (tf15m.trend === 'BULLISH') bullishVotes++;
    else if (tf15m.trend === 'BEARISH') bearishVotes++;
  }

  let overallDirection: MultiTimeframeAlignment['overallDirection'] = 'NEUTRAL';
  if (bullishVotes >= Math.ceil(totalVotes * 0.65)) {
    overallDirection = 'BULLISH';
  } else if (bearishVotes >= Math.ceil(totalVotes * 0.65)) {
    overallDirection = 'BEARISH';
  } else if (bullishVotes > 0 && bearishVotes > 0) {
    overallDirection = 'CONFLICTED';
  }

  const matchesDirection = (targetDirection === 'BUY' && overallDirection === 'BULLISH') ||
                           (targetDirection === 'SELL' && overallDirection === 'BEARISH');
  const counterTrendWarning = (targetDirection === 'BUY' && overallDirection === 'BEARISH') ||
                              (targetDirection === 'SELL' && overallDirection === 'BULLISH');

  let alignmentScore = 50;
  let scoreAdjustment = 0;

  if (matchesDirection) {
    alignmentScore = Math.min(95, Math.round(60 + (bullishVotes / totalVotes) * 35));
    scoreAdjustment = +8; // Full alignment bonus
  } else if (counterTrendWarning) {
    alignmentScore = Math.max(10, Math.round(40 - (bearishVotes / totalVotes) * 30));
    scoreAdjustment = -12; // Severe counter-trend penalty
  } else if (overallDirection === 'CONFLICTED') {
    alignmentScore = 42;
    scoreAdjustment = -4; // Mild chop/conflict deduction
  }

  const rationale = `MTF Alignment (${totalVotes} TFs): 1m=${tf1m.trend}${tf5m ? `, 5m=${tf5m.trend}` : ''}${tf15m ? `, 15m=${tf15m.trend}` : ''}. Overall: ${overallDirection} (Score: ${alignmentScore}/100).`;

  return {
    isAligned: matchesDirection || overallDirection === 'NEUTRAL',
    overallDirection,
    alignmentScore,
    timeframes: {
      tf1m,
      tf5m,
      tf15m
    },
    scoreAdjustment,
    counterTrendWarning,
    rationale
  };
}
