// src/swingLab/scanner.ts
// SWING LAB — pure feature extraction + eligibility. Research only.
// Reuses the existing EMA/RSI indicators; computes ATR/SMA locally (pure).

import { calculateEMA, calculateRSI } from '../utils/quant/technicalIndicators.js';
import { etDateKey } from '../utils/etClock.js';
import { SWING_ELIGIBILITY } from './config.js';
import type { DailyCandle, SwingEligibility, SwingFeatures } from './types.js';

/** Parse Alpaca daily bars ({t,o,h,l,c,v}) into ET-dated candles, oldest first. */
export function parseAlpacaDailyBars(raw: unknown): DailyCandle[] {
  if (!Array.isArray(raw)) return [];
  const out: DailyCandle[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const ms = Date.parse(String(r.t ?? ''));
    const open = Number(r.o); const high = Number(r.h); const low = Number(r.l);
    const close = Number(r.c); const volume = Number(r.v ?? 0);
    if (!Number.isFinite(ms) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) continue;
    out.push({ date: etDateKey(ms), open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  // Deduplicate by date (keep the last), then sort ascending.
  const byDate = new Map<string, DailyCandle>();
  for (const c of out) byDate.set(c.date, c);
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function atrPct(candles: DailyCandle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i]; const prev = candles[i - 1];
    if (!c || !prev) continue;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)));
  }
  if (trs.length === 0) return null;
  const atr = trs.reduce((a, b) => a + b, 0) / trs.length;
  const last = candles[candles.length - 1].close;
  return last > 0 ? +((atr / last) * 100).toFixed(4) : null;
}

function pctChange(from: number | undefined, to: number): number | null {
  if (!Number.isFinite(from) || !from || from <= 0) return null;
  return +(((to - from) / from) * 100).toFixed(4);
}

/** Compute swing features for one symbol from its daily bars. */
export function computeSwingFeatures(symbol: string, name: string, sector: string, candles: DailyCandle[]): SwingFeatures {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const volumes = candles.map((c) => c.volume);
  const n = candles.length;
  const lastClose = n > 0 ? closes[n - 1] : 0;
  const prevClose = n > 1 ? closes[n - 2] : 0;

  const emaSeries = n >= 20 ? calculateEMA(closes, 20) : [];
  const rsiSeries = n >= 15 ? calculateRSI(closes, 14) : [];

  const last20Highs = highs.slice(-20);
  const high20 = last20Highs.length > 0 ? Math.max(...last20Highs) : null;
  const avgVol20 = volumes.length >= 20 ? volumes.slice(-20).reduce((a, b) => a + b, 0) / 20 : null;
  const last20 = candles.slice(-20);
  const avgTradedValue20d = last20.length > 0
    ? Math.round(last20.reduce((a, c) => a + c.close * c.volume, 0) / last20.length)
    : null;

  return {
    symbol,
    name,
    sector,
    lastClose,
    prevClose,
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    ema20: emaSeries.length > 0 ? emaSeries[emaSeries.length - 1] : null,
    rsi14: rsiSeries.length > 0 ? rsiSeries[rsiSeries.length - 1] : null,
    atrPct14: atrPct(candles, 14),
    return5dPct: n >= 6 ? pctChange(closes[n - 6], lastClose) : null,
    return20dPct: n >= 21 ? pctChange(closes[n - 21], lastClose) : null,
    distanceFrom20dHighPct: high20 && high20 > 0 ? +(((high20 - lastClose) / high20) * 100).toFixed(4) : null,
    volumeRatio: avgVol20 && avgVol20 > 0 && volumes.length > 0 ? +(volumes[volumes.length - 1] / avgVol20).toFixed(4) : null,
    avgTradedValue20d,
    candlesUsed: n
  };
}

/** Pure eligibility gate. Never fabricates missing data — missing inputs reject. */
export function evaluateSwingEligibility(f: SwingFeatures): SwingEligibility {
  const rejectReasons: string[] = [];
  if (f.candlesUsed < SWING_ELIGIBILITY.minCandles) rejectReasons.push('INSUFFICIENT_HISTORY');
  if (!(f.lastClose >= SWING_ELIGIBILITY.minPrice)) rejectReasons.push('PRICE_TOO_LOW');
  if (f.avgTradedValue20d === null || f.avgTradedValue20d < SWING_ELIGIBILITY.minAvgTradedValue20d) rejectReasons.push('ILLIQUID');
  if (f.atrPct14 === null) rejectReasons.push('ATR_UNAVAILABLE');
  else if (f.atrPct14 < SWING_ELIGIBILITY.minAtrPct) rejectReasons.push('VOLATILITY_TOO_LOW');
  else if (f.atrPct14 > SWING_ELIGIBILITY.maxAtrPct) rejectReasons.push('VOLATILITY_TOO_HIGH');
  if (f.sma20 === null || f.ema20 === null) rejectReasons.push('TREND_UNAVAILABLE');
  if (f.rsi14 === null) rejectReasons.push('RSI_UNAVAILABLE');
  return { eligible: rejectReasons.length === 0, rejectReasons };
}
