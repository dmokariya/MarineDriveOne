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
import { mapAlpacaBarsToCandles } from '../utils/alpacaBars.js';
import { TOP_LIQUID_EQUITIES } from '../data/contracts.js';

const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
const REFRESH_MS = 120_000;
const MAX_UNDERLYINGS = 19;
const BARS_LIMIT = 250; // Previous-session + current opening-range context, bounded.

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
            const candles = mapAlpacaBarsToCandles(Array.isArray(data?.candles) ? data.candles : [])
              .map((candle) => ({ ...candle, datasetTier: 'DATASET_LIVE_BROKER' as const }));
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
