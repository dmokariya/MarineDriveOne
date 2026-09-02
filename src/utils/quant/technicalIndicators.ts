import { CandleData } from '../../types';
import { evaluateCandleIndicators } from '../technicalIndicators';

/**
 * Calculates EMA series
 */
export function calculateEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(+(values[i] * k + ema[i - 1] * (1 - k)).toFixed(2));
  }
  return ema;
}

/**
 * Calculates RSI(14) series using standard Wilder's exponential smoothing
 */
export function calculateRSI(closes: number[], period: number = 14): number[] {
  if (closes.length <= period) return closes.map(() => 50.0);
  const rsiArr: number[] = new Array(period).fill(50.0);

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gain += diff;
    else loss += Math.abs(diff);
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;

  let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  rsiArr.push(+(100 - (100 / (1 + rs))).toFixed(1));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const curGain = diff >= 0 ? diff : 0;
    const curLoss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + curGain) / period;
    avgLoss = (avgLoss * (period - 1) + curLoss) / period;
    rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    const rsi = 100 - (100 / (1 + rs));
    rsiArr.push(+Math.min(99.9, Math.max(0.1, rsi)).toFixed(1));
  }
  return rsiArr;
}

/**
 * Computes verified intraday technical indicators for the underlying spot instrument
 * When genuine candle array is available, runs evaluateCandleIndicators() as single source of truth.
 */
export function calculateUnderlyingTechnicals(
  spotPrice: number,
  spotIndices?: Record<string, number>,
  liveQuote?: any,
  candles?: CandleData[]
): {
  vwap: number;
  ema9: number;
  ema21: number;
  rsi14: number;
  atr14?: number;
  adx14?: number;
  vix: number;
  candleStatus: 'VALID' | 'MISSING_DATA' | 'DERIVED';
} {
  const vix = spotIndices?.['INDIA VIX'] || 14.2;

  // If genuine candle array is provided, compute authoritative indicators directly
  // STRICT CONTAINMENT: Synthetic demo candles (isDemoOnly) must never qualify as VALID live signals
  const isSyntheticSeries = candles?.some(c => c.isDemoOnly === true || c.datasetTier === 'DATASET_SYNTHETIC_RESEARCH');
  if (candles && candles.length >= 25 && !isSyntheticSeries) {
    const candleEval = evaluateCandleIndicators(candles);
    if (candleEval.status === 'VALID') {
      return {
        vwap: candleEval.trueVWAP || spotPrice,
        ema9: candleEval.ema9 || spotPrice,
        ema21: candleEval.ema21 || spotPrice,
        rsi14: candleEval.rsi14 || 50,
        atr14: candleEval.atr14,
        adx14: candleEval.adx14,
        vix,
        candleStatus: 'VALID'
      };
    }
  }

  const changePct = liveQuote?.changePct || 0;
  
  // Real VWAP from Zerodha Kite quote average price or derived from OHLC typical price
  let vwap = liveQuote?.averagePrice || liveQuote?.vwap;
  if (!vwap || vwap <= 0) {
    if (liveQuote?.ohlc) {
      const o = liveQuote.ohlc.open || spotPrice;
      const h = liveQuote.ohlc.high || spotPrice;
      const l = liveQuote.ohlc.low || spotPrice;
      const c = liveQuote.ohlc.close || spotPrice;
      vwap = (o + h + l + c) / 4;
    } else {
      vwap = +(spotPrice * (1 - (changePct * 0.002))).toFixed(2);
    }
  }

  // Intraday EMA9 and EMA21 derived from price action relative to session open and trend momentum
  let ema9 = spotPrice;
  let ema21 = spotPrice;
  let rsi14 = 50;

  if (liveQuote?.ohlc) {
    const open = liveQuote.ohlc.open || spotPrice;
    const high = liveQuote.ohlc.high || spotPrice;
    const low = liveQuote.ohlc.low || spotPrice;
    const range = Math.max(1, high - low);
    const posInRange = (spotPrice - low) / range; // 0.0 to 1.0

    // Compute RSI(14) equivalent based on intraday position and session change
    rsi14 = Math.max(15, Math.min(88, Math.round(posInRange * 50 + 25 + (changePct * 4))));

    if (spotPrice >= open) {
      ema9 = +(spotPrice - range * 0.12).toFixed(2);
      ema21 = +(spotPrice - range * 0.28).toFixed(2);
    } else {
      ema9 = +(spotPrice + range * 0.12).toFixed(2);
      ema21 = +(spotPrice + range * 0.28).toFixed(2);
    }
  } else {
    // Derived from spot momentum change percentage
    if (changePct > 0.3) {
      ema9 = +(spotPrice * (1 - changePct * 0.002)).toFixed(2);
      ema21 = +(spotPrice * (1 - changePct * 0.004)).toFixed(2);
      rsi14 = Math.min(82, Math.round(52 + changePct * 10));
    } else if (changePct < -0.3) {
      ema9 = +(spotPrice * (1 - changePct * 0.002)).toFixed(2);
      ema21 = +(spotPrice * (1 - changePct * 0.004)).toFixed(2);
      rsi14 = Math.max(18, Math.round(48 + changePct * 10));
    } else {
      ema9 = spotPrice;
      ema21 = spotPrice;
      rsi14 = 50;
    }
  }

  return {
    vwap: +vwap.toFixed(2),
    ema9: +ema9.toFixed(2),
    ema21: +ema21.toFixed(2),
    rsi14,
    vix,
    candleStatus: liveQuote ? 'DERIVED' : 'MISSING_DATA'
  };
}

/**
 * Derives dynamic Market Regime from real technical indicator confluence
 */
export function deriveMarketRegime(
  spotPrice: number,
  ema9: number,
  ema21: number,
  vwap: number,
  rsi14: number,
  vix: number = 14.5
): 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY' {
  if (vix > 22.0) return 'HIGH_VOLATILITY';

  const isBullishEma = spotPrice > ema9 && ema9 > ema21;
  const isBearishEma = spotPrice < ema9 && ema9 < ema21;
  const isAboveVwap = spotPrice >= vwap;
  const isBelowVwap = spotPrice < vwap;

  if (isBullishEma && isAboveVwap && rsi14 >= 54) {
    return 'BULLISH_TREND';
  }
  if (isBearishEma && isBelowVwap && rsi14 <= 46) {
    return 'BEARISH_TREND';
  }
  return 'CHOPPY_SIDEWAYS';
}
