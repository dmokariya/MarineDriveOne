// src/utils/quant/candleResampler.ts
// Correct, generic OHLCV resampling for the multi-timeframe candle ladder.
//
// Pure and side-effect free. Given a base series (e.g. 5m bars) it produces
// higher-timeframe bars by true OHLCV aggregation: open = first, high = max,
// low = min, close = last, volume = sum. This replaces the earlier
// `idx % 3` / `idx % 12` subsampling approximation, which dropped wicks and
// volume. It is intentionally separate from the fork-protected
// `multiTimeframeConfluence.resampleCandles` (1m-specific) so that module's
// behavior is never altered.
//
// Alpaca serves all five ladder timeframes natively (5Min/15Min/30Min/1Hour/
// 4Hour); the native mapping is exposed for the fetch layer, while
// `buildTimeframeLadder` allows a cheap local derivation when only the base
// series is available.

import { CandleData } from '../../types';

export type IntradayTimeframe = '5m' | '15m' | '30m' | '60m' | '4h';

export const INTRADAY_TIMEFRAMES: readonly IntradayTimeframe[] = ['5m', '15m', '30m', '60m', '4h'];

export const TIMEFRAME_MINUTES: Record<IntradayTimeframe, number> = {
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '60m': 60,
  '4h': 240
};

// Native Alpaca bar timeframe string for each ladder step.
export const ALPACA_TIMEFRAME: Record<IntradayTimeframe, string> = {
  '5m': '5Min',
  '15m': '15Min',
  '30m': '30Min',
  '60m': '1Hour',
  '4h': '4Hour'
};

function isValidCandle(c: CandleData): boolean {
  return !!c &&
    Number.isFinite(c.timestamp) &&
    Number.isFinite(c.open) && Number.isFinite(c.high) &&
    Number.isFinite(c.low) && Number.isFinite(c.close) &&
    c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0 &&
    c.high >= c.low;
}

/**
 * Aggregate a candle series into `intervalMinutes` bars using true OHLCV rules.
 * Bars are bucketed by `floor(timestamp / interval) * interval` (epoch-aligned),
 * sorted oldest-first, and malformed rows are dropped (never fabricated).
 * `intervalMinutes <= 1` returns the input cleaned and sorted unchanged.
 */
export function resampleOHLCV(candles: CandleData[], intervalMinutes: number): CandleData[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const sorted = candles.filter(isValidCandle).slice().sort((a, b) => a.timestamp - b.timestamp);
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 1) return sorted;

  const barMs = Math.round(intervalMinutes * 60_000);
  const out: CandleData[] = [];
  let bucketStart = -1;
  let current: CandleData | null = null;

  for (const c of sorted) {
    const start = Math.floor(c.timestamp / barMs) * barMs;
    if (!current || start !== bucketStart) {
      if (current) out.push(current);
      bucketStart = start;
      current = {
        time: new Date(start).toISOString(),
        timestamp: start,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume || 0
      };
    } else {
      current.high = Math.max(current.high, c.high);
      current.low = Math.min(current.low, c.low);
      current.close = c.close;
      current.volume += (c.volume || 0);
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * Build the requested timeframe ladder from a base series. Timeframes finer
 * than the base interval are skipped (cannot be synthesized); the base interval
 * is returned unchanged; higher intervals are resampled.
 */
export function buildTimeframeLadder(
  baseCandles: CandleData[],
  baseIntervalMinutes: number,
  targets: readonly IntradayTimeframe[] = INTRADAY_TIMEFRAMES
): Partial<Record<IntradayTimeframe, CandleData[]>> {
  const out: Partial<Record<IntradayTimeframe, CandleData[]>> = {};
  if (!Array.isArray(baseCandles) || baseCandles.length === 0) return out;
  for (const tf of targets) {
    const minutes = TIMEFRAME_MINUTES[tf];
    if (!Number.isFinite(minutes)) continue;
    if (minutes < baseIntervalMinutes) continue;
    out[tf] = minutes === baseIntervalMinutes
      ? baseCandles.filter(isValidCandle).slice().sort((a, b) => a.timestamp - b.timestamp)
      : resampleOHLCV(baseCandles, minutes);
  }
  return out;
}
