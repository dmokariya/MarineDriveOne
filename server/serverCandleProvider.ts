// server/serverCandleProvider.ts
// Server-side intraday (5m) candle provider for the no-browser AutoTrader executor.
//
// The strategy registry (`evaluateAllStrategies`/`selectBestQualifiedStrategy`)
// requires >= 25 genuine candles per underlying before it qualifies ANY strategy.
// The browser never populated its candle cache and the server executor passed an
// empty one, so no strategy could ever qualify in either path. This module fills
// the gap for the server: it fetches 5m bars through the shared
// `AlpacaServerAdapter`, maps them to the client `CandleData` shape, and caches
// them with a bounded TTL so a 3s cycle does not re-fetch per symbol.
//
// Fail-soft: no credentials, a transport error, or an un-entitled bar feed yields
// fewer/zero candles, never a fabricated one. The scanner then simply leaves
// strategy attribution as `SHADOW_EXPLORATION_V1` (unchanged behavior).

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import type { CandleData } from '../src/types.js';

const CANDLE_TTL_MS = 300_000; // 5m bars update every 5 minutes
// The configured universe can exceed 40 underlyings; a 40 cap left ~146 of 234
// candidates without candles (unstrategized). 80 covers the configured universe
// (raising it to 120 was measured and gave NO additional attribution, so the cap
// is not the residual limiter). Fetched with bounded concurrency so a refresh
// never stalls a cycle for long.
const MAX_SYMBOLS = 80;
// Fetch across several prior sessions so >=25 bars exist from the opening bell.
// `getHistoricalBars(..., '5Min', N)` returns only bars SINCE THE SESSION OPEN
// (Alpaca defaults to a very recent window), so before ~11:35 ET a symbol had
// <25 bars and NO strategy could qualify all morning (observed DATA_GAP:
// candidates=234 strategized=0 validCandles=0). A bounded multi-day range fixes it.
const HISTORY_DAYS = 5;
// Bounded parallel fetches: enough to keep a full refresh quick, low enough to
// stay under the data API's per-minute limit (~150 symbols every 5 min).
const FETCH_CONCURRENCY = 5;

interface CandleCacheEntry {
  atMs: number;
  candles: CandleData[];
}

const candleCache = new Map<string, CandleCacheEntry>();

/**
 * Map raw Alpaca bars (`{t,o,h,l,c,v}`) to the client `CandleData` shape,
 * oldest-first. Drops malformed bars so the indicator stack never sees a bogus
 * OHLC row.
 */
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

/** Test-only: clear the in-memory candle cache. */
export function resetServerCandleCacheForTests(): void {
  candleCache.clear();
}

// A failed REFRESH must not blank the strategy stack: serve the last-known 5m
// bars for qualification purposes up to this bound (they are never used for
// execution or evidence — only for whether a strategy qualifies this cycle).
const STALE_MAX_MS = 30 * 60_000;

function cacheHit(symbol: string, nowMs: number): CandleData[] | undefined {
  const entry = candleCache.get(symbol);
  if (!entry) return undefined;
  // Do NOT delete on expiry: a later failed refetch may still serve it within
  // STALE_MAX_MS. Freshness is checked by the caller via `atMs`.
  if (nowMs - entry.atMs > CANDLE_TTL_MS) return undefined;
  return entry.candles;
}

/**
 * Fetch fresh 5m candles for the given underlyings. Never throws: failures are
 * swallowed and simply yield fewer candles (the caller's gates fail closed).
 * Bounded by MAX_SYMBOLS and a per-symbol TTL so the loop stays free-tier safe.
 */
export async function fetchServerCandles(
  symbols: string[],
  nowMs: number = Date.now()
): Promise<Record<string, CandleData[]>> {
  const result: Record<string, CandleData[]> = {};
  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) return result;

  const unique = [...new Set((symbols || [])
    .map((s) => String(s || '').trim().toUpperCase())
    .filter((s) => /^[A-Z0-9.\-]+$/.test(s) && s.length <= 16))].slice(0, MAX_SYMBOLS);

  const toFetch: string[] = [];
  for (const symbol of unique) {
    const cached = cacheHit(symbol, nowMs);
    if (cached) result[symbol] = cached;
    else toFetch.push(symbol);
  }

  const startISO = new Date(nowMs - HISTORY_DAYS * 86_400_000).toISOString();
  const endISO = new Date(nowMs).toISOString();
  for (let i = 0; i < toFetch.length; i += FETCH_CONCURRENCY) {
    const chunk = toFetch.slice(i, i + FETCH_CONCURRENCY);
    await Promise.all(chunk.map(async (symbol) => {
      try {
        const bars = await adapter.getHistoricalBarsRange(symbol, '5Min', startISO, endISO);
        const candles = mapAlpacaBarsToCandles(Array.isArray(bars) ? bars : [])
          .map((candle) => ({ ...candle, datasetTier: 'DATASET_LIVE_BROKER' as const }));
        if (candles.length >= 25) {
          candleCache.set(symbol, { atMs: nowMs, candles });
          result[symbol] = candles;
        } else {
          // Provider returned too few bars (transient/partial): fall back to the
          // last-known candles within STALE_MAX_MS rather than blanking the stack.
          const entry = candleCache.get(symbol);
          if (entry && nowMs - entry.atMs <= STALE_MAX_MS) result[symbol] = entry.candles;
        }
      } catch {
        // Fail-soft: a failed refresh falls back to the last-known candles (within
        // STALE_MAX_MS) so a transient provider error does not blank strategy
        // qualification for every symbol at once.
        const entry = candleCache.get(symbol);
        if (entry && nowMs - entry.atMs <= STALE_MAX_MS) result[symbol] = entry.candles;
      }
    }));
  }
  return result;
}
