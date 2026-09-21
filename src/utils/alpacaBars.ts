// src/utils/alpacaBars.ts
// Shared mapper from raw Alpaca historical bars (`{t,o,h,l,c,v}`) to the client
// `CandleData` shape. Used by the browser candle cache and the technical chart so
// both consume identical, malformed-bar-safe data. Never fabricates a bar.

import { CandleData } from '../types.js';

/** Map raw Alpaca bars to `CandleData`, oldest-first; drops malformed OHLC rows. */
export function mapAlpacaBarsToCandles(bars: unknown[]): CandleData[] {
  const out: CandleData[] = [];
  if (!Array.isArray(bars)) return out;
  for (const raw of bars) {
    const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const t = typeof b.t === 'string' ? b.t : '';
    const timestamp = t ? Date.parse(t) : NaN;
    const open = Number(b.o);
    const high = Number(b.h);
    const low = Number(b.l);
    const close = Number(b.c);
    const volume = Number(b.v) || 0;
    if (!Number.isFinite(timestamp) || !Number.isFinite(open) || !Number.isFinite(high) ||
        !Number.isFinite(low) || !Number.isFinite(close) || open <= 0 || high <= 0 || low <= 0 || close <= 0) {
      continue;
    }
    out.push({ time: t, timestamp, open, high, low, close, volume });
  }
  out.sort((a, b) => a.timestamp - b.timestamp);
  return out;
}
