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
import {
  INTRADAY_TIMEFRAMES,
  ALPACA_TIMEFRAME
} from '../src/utils/quant/candleResampler.js';
import type { IntradayTimeframe } from '../src/utils/quant/candleResampler.js';

const CANDLE_TTL_MS = 300_000; // 5m bars update every 5 minutes
// The configured universe can exceed 40 underlyings; a 40 cap left ~146 of 234
// candidates without candles (unstrategized). 80 covers the configured universe
// (raising it to 120 was measured and gave NO additional attribution, so the cap
// is not the residual limiter). Fetched with bounded concurrency so a refresh
// never stalls a cycle for long.
const MAX_SYMBOLS = 120;
// Fetch across several prior sessions so >=25 bars exist from the opening bell.
// `getHistoricalBars(..., '5Min', N)` returns only bars SINCE THE SESSION OPEN
// (Alpaca defaults to a very recent window), so before ~11:35 ET a symbol had
// <25 bars and NO strategy could qualify all morning (observed DATA_GAP:
// candidates=234 strategized=0 validCandles=0). A bounded multi-day range fixes it.
const HISTORY_DAYS = 5;
// Bounded parallel fetches: enough to keep a full refresh quick, low enough to
// stay under the data API's per-minute limit (~150 symbols every 5 min).
const FETCH_CONCURRENCY = 5;

/** Strategy attribution requires this many genuine 5m bars (registry gate). */
export const MIN_STRATEGY_CANDLES = 25;

/** True when a candle set is large enough for strategy qualification. */
export function hasStrategyGradeCandles(candles: unknown): boolean {
  return Array.isArray(candles) && candles.length >= MIN_STRATEGY_CANDLES;
}

let lastCoverageSignature = '';

async function fetchBarsWithRetry(
  adapter: ReturnType<typeof getAlpacaServerAdapter>,
  symbol: string,
  startISO: string,
  endISO: string
): Promise<unknown[]> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const bars = await adapter.getHistoricalBarsRange(symbol, '5Min', startISO, endISO);
      return Array.isArray(bars) ? bars : [];
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'bars fetch failed'));
}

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
        const bars = await fetchBarsWithRetry(adapter, symbol, startISO, endISO);
        const candles = mapAlpacaBarsToCandles(bars)
          .map((candle) => ({ ...candle, datasetTier: 'DATASET_LIVE_BROKER' as const }));
        if (hasStrategyGradeCandles(candles)) {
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
  const covered = Object.values(result).filter((c) => hasStrategyGradeCandles(c)).length;
  const signature = `${covered}/${unique.length}`;
  if (signature !== lastCoverageSignature) {
    lastCoverageSignature = signature;
    console.log(`[Server Candles] strategy-grade coverage ${signature} underlyings (>=${MIN_STRATEGY_CANDLES} bars)`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Multi-timeframe ladder fetch (5m/15m/30m/60m/4h).
//
// All five ladder timeframes are served natively by Alpaca, so no synthetic
// aggregation is required here. Cached per symbol+timeframe with a
// timeframe-appropriate TTL (slow timeframes refresh far less often) so a
// multi-timeframe refresh stays free-tier safe. Fail-soft: a failed refresh
// falls back to the last-known bars within STALE_MAX_MS, never a fabricated bar.
// This is NOT yet wired into the executor cycle; it is the fetch layer for the
// multi-timeframe decision work.
// ---------------------------------------------------------------------------

// Refresh cadence per timeframe. Higher timeframes only gain a new bar rarely,
// so re-fetching them every cycle would waste the data-API budget.
const TF_TTL_MS: Record<IntradayTimeframe, number> = {
  '5m': 300_000,
  '15m': 300_000,
  '30m': 300_000,
  '60m': 900_000,
  '4h': 3_600_000
};

// Lookback per timeframe so each ladder step has enough bars to be useful
// (a 4h EMA50 needs ~20 trading days). Bounded, not unbounded history.
const TF_HISTORY_DAYS: Record<IntradayTimeframe, number> = {
  '5m': 5,
  '15m': 5,
  '30m': 5,
  '60m': 10,
  '4h': 30
};

const multiTfCache = new Map<string, CandleCacheEntry>();
const MAX_MULTI_TF_KEYS = MAX_SYMBOLS * INTRADAY_TIMEFRAMES.length;

/** Test-only: clear the multi-timeframe cache. */
export function resetMultiTfCandleCacheForTests(): void {
  multiTfCache.clear();
}

/**
 * Fetch the requested timeframe ladder for the given underlyings. Never throws:
 * failures degrade to the last-known bars within STALE_MAX_MS or fewer bars (the
 * caller's gates fail closed). Bounded by MAX_SYMBOLS and per-timeframe TTLs.
 */
export async function fetchServerCandlesMultiTF(
  symbols: string[],
  timeframes: readonly IntradayTimeframe[] = INTRADAY_TIMEFRAMES,
  nowMs: number = Date.now()
): Promise<Record<string, Partial<Record<IntradayTimeframe, CandleData[]>>>> {
  const result: Record<string, Partial<Record<IntradayTimeframe, CandleData[]>>> = {};
  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) return result;

  const unique = [...new Set((symbols || [])
    .map((s) => String(s || '').trim().toUpperCase())
    .filter((s) => /^[A-Z0-9.\-]+$/.test(s) && s.length <= 16))].slice(0, MAX_SYMBOLS);

  const tasks: Array<{ symbol: string; tf: IntradayTimeframe; key: string }> = [];
  for (const symbol of unique) {
    for (const tf of timeframes) {
      const key = `${symbol}|${tf}`;
      const hit = multiTfCache.get(key);
      if (hit && nowMs - hit.atMs < TF_TTL_MS[tf]) {
        (result[symbol] ||= {})[tf] = hit.candles;
      } else {
        tasks.push({ symbol, tf, key });
      }
    }
  }

  for (let i = 0; i < tasks.length; i += FETCH_CONCURRENCY) {
    const chunk = tasks.slice(i, i + FETCH_CONCURRENCY);
    await Promise.all(chunk.map(async ({ symbol, tf, key }) => {
      const startISO = new Date(nowMs - TF_HISTORY_DAYS[tf] * 86_400_000).toISOString();
      const endISO = new Date(nowMs).toISOString();
      try {
        const bars = await adapter.getHistoricalBarsRange(symbol, ALPACA_TIMEFRAME[tf], startISO, endISO);
        const candles = mapAlpacaBarsToCandles(Array.isArray(bars) ? bars : [])
          .map((candle) => ({ ...candle, datasetTier: 'DATASET_LIVE_BROKER' as const }));
        if (candles.length > 0) {
          multiTfCache.set(key, { atMs: nowMs, candles });
          if (multiTfCache.size > MAX_MULTI_TF_KEYS) {
            const oldest = multiTfCache.keys().next().value;
            if (oldest) multiTfCache.delete(oldest);
          }
          (result[symbol] ||= {})[tf] = candles;
        } else {
          const prev = multiTfCache.get(key);
          if (prev && nowMs - prev.atMs <= STALE_MAX_MS) (result[symbol] ||= {})[tf] = prev.candles;
        }
      } catch {
        const prev = multiTfCache.get(key);
        if (prev && nowMs - prev.atMs <= STALE_MAX_MS) (result[symbol] ||= {})[tf] = prev.candles;
      }
    }));
  }
  return result;
}
