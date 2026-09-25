// server/historicalBarsProvider.ts
// MD-HISTRESEARCH-01: bounded, cached provider of historical bars for the
// READ-ONLY research lanes (exit-policy study + strategy screener).
//
// STRICTLY SEPARATE from trusted learning: results are research-only and must
// never enter calibration, ranking, or evidence. Cached for HOURS (history is
// stable) so a research run does not hammer Alpaca; bounded symbols and range.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { mapAlpacaBarsToCandles } from './serverCandleProvider.js';
import type { CandleData } from '../src/types.js';

const TTL_MS = 6 * 60 * 60_000;
const MAX_CACHE_KEYS = 120;
export const MAX_HISTORY_DAYS = 120;

const cache = new Map<string, { atMs: number; candles: CandleData[] }>();

function clampDays(days: number): number {
  return Math.max(1, Math.min(MAX_HISTORY_DAYS, Math.floor(days) || 1));
}

export async function fetchHistoricalBarsForSymbol(
  symbol: string,
  days: number,
  timeframe = '5Min',
  nowMs: number = Date.now()
): Promise<CandleData[]> {
  const clean = String(symbol || '').toUpperCase().trim();
  if (!clean || !/^[A-Z0-9.\-]+$/.test(clean)) return [];
  const d = clampDays(days);
  const key = `${clean}|${timeframe}|${d}`;
  const hit = cache.get(key);
  if (hit && nowMs - hit.atMs < TTL_MS) return hit.candles;

  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) return [];
  const end = new Date(nowMs);
  const start = new Date(nowMs - d * 86_400_000);
  try {
    const bars = await adapter.getHistoricalBarsRange(clean, timeframe, start.toISOString(), end.toISOString());
    const candles = mapAlpacaBarsToCandles(bars);
    cache.set(key, { atMs: nowMs, candles });
    if (cache.size > MAX_CACHE_KEYS) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    return candles;
  } catch {
    return [];
  }
}

export async function fetchHistoricalBarsBatch(
  symbols: readonly string[],
  days: number,
  timeframe = '5Min',
  nowMs: number = Date.now()
): Promise<Map<string, CandleData[]>> {
  const out = new Map<string, CandleData[]>();
  const unique = [...new Set(symbols.map((s) => String(s || '').toUpperCase().trim()).filter(Boolean))].slice(0, 30);
  for (const symbol of unique) {
    out.set(symbol, await fetchHistoricalBarsForSymbol(symbol, days, timeframe, nowMs));
  }
  return out;
}

/** Test-only: clear the cache. */
export function resetHistoricalBarsCacheForTests(): void {
  cache.clear();
}
