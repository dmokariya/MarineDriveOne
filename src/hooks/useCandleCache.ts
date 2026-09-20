// src/hooks/useCandleCache.ts
// Populates the shared intraday candle cache used by the funnel scanner so the
// strategy registry can actually qualify (>=25 genuine 5m bars per underlying).
//
// The cache (`candlesCacheRef` in App.tsx) was historically initialized empty and
// never written, so `selectBestQualifiedStrategy` was unreachable in the browser
// path too. This hook fetches 5m bars over the authenticated `/api/alpaca/historical`
// route and writes `CandleData[]` into the shared ref, bounded and fail-soft.

import { useEffect, useRef } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { TOP_LIQUID_EQUITIES } from '../data/contracts.js';

const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
const REFRESH_MS = 120_000;
const MAX_UNDERLYINGS = 19;
const BARS_LIMIT = 60;

function mapBarsToCandles(bars: unknown[]): any[] {
  const out: any[] = [];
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

export function useCandleCache(cacheRef: { current: Record<string, any> }): void {
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const underlyings = [...CORE_ETFS, ...TOP_LIQUID_EQUITIES.map((e) => e.symbol)].slice(0, MAX_UNDERLYINGS);

    const refresh = async () => {
      if (inFlight.current || cancelled) return;
      inFlight.current = true;
      try {
        for (const sym of underlyings) {
          if (cancelled) break;
          try {
            const res = await fetch(`/api/alpaca/historical?symbol=${encodeURIComponent(sym)}&timeframe=5Min&limit=${BARS_LIMIT}`, {
              headers: { ...getTerminalAuthHeaders() }
            });
            if (!res.ok) continue;
            const data = await res.json();
            const candles = mapBarsToCandles(Array.isArray(data?.candles) ? data.candles : []);
            if (candles.length >= 25) cacheRef.current[sym] = candles;
          } catch {
            // Fail-soft: skip this underlying; the scanner leaves it unqualified.
          }
        }
      } finally {
        inFlight.current = false;
      }
    };

    void refresh();
    const id = setInterval(refresh, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [cacheRef]);
}
