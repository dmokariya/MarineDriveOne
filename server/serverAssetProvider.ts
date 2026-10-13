// server/serverAssetProvider.ts
// MD-ASSET-01: bounded, cached US equity asset-metadata provider (Alpaca /v2/assets).
//
// The adapter's `getAssets()` (GET /v2/assets?asset_class=us_equity&status=active)
// was defined but never consumed. This module fills that gap with a small,
// free-tier-safe cache: asset metadata changes rarely (symbol listings/halts),
// so a long TTL + one bounded fetch keeps the AutoTrader loop from re-fetching.
//
// Exposes per-symbol fields that matter for Shadow screening and (later) Live:
//   - tradable / status  -> skip delisted or halted names now
//   - borrow_status      -> short-side candidate eligibility (replaced the removed easy_to_borrow)
//   - shortable          -> whether the broker will accept a short sell
//   - fractionable       -> fractional-share sizing
//   - min_order_size / min_trade_increment -> order validation (live gate later)
//
// Fail-open: on missing credentials or transport error it returns null so the
// scanner keeps its current universe unchanged rather than silently shrinking it.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';

const ASSET_TTL_MS = 60 * 60 * 1000; // 1h — asset listings change slowly
const MAX_ASSETS = 4000;

export interface UsEquityAssetMeta {
  tradable: boolean;
  shortable: boolean;
  easyToBorrow: boolean;
  /** Alpaca `borrow_status` (replaced the removed `easy_to_borrow` field). */
  borrowStatus?: 'easy_to_borrow' | 'hard_to_borrow' | null;
  fractionable: boolean;
  minOrderSize: number | null;
  minTradeIncrement: number | null;
}

let cache: Map<string, UsEquityAssetMeta> | null = null;
let fetchedAtMs = 0;

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Map one raw Alpaca asset row to the bounded metadata shape.
 *
 * Alpaca replaced `easy_to_borrow` with `borrow_status` (enum `easy_to_borrow`
 * / `hard_to_borrow`) and removed the legacy field, so reading the old key now
 * yields `undefined`. Prefer `borrow_status`; fall back to the legacy boolean
 * only when `borrow_status` is absent (older payloads / fixtures).
 */
export function mapUsEquityAssetMeta(raw: Record<string, unknown>): UsEquityAssetMeta {
  const borrowStatus = raw.borrow_status === 'easy_to_borrow' || raw.borrow_status === 'hard_to_borrow'
    ? raw.borrow_status
    : null;
  const easyToBorrow = borrowStatus !== null ? borrowStatus === 'easy_to_borrow' : raw.easy_to_borrow === true;
  return {
    tradable: raw.tradable === true,
    shortable: raw.shortable === true,
    easyToBorrow,
    borrowStatus,
    fractionable: raw.fractionable === true,
    minOrderSize: num(raw.min_order_size),
    minTradeIncrement: num(raw.min_trade_increment)
  };
}

export function resetServerAssetCacheForTests(): void {
  cache = null;
  fetchedAtMs = 0;
}

/** Test-only: seed the cache so unit tests never hit the network. */
export function setServerAssetCacheForTests(entries: Array<[string, UsEquityAssetMeta]>): void {
  cache = new Map(entries);
  fetchedAtMs = Date.now();
}

/**
 * Fetch the active US-equity asset table, cached for ASSET_TTL_MS. Returns null
 * when credentials are absent or the fetch fails (callers must fail-open).
 */
export async function getUsEquityAssets(
  nowMs: number = Date.now()
): Promise<Map<string, UsEquityAssetMeta> | null> {
  if (cache && nowMs - fetchedAtMs < ASSET_TTL_MS) return cache;
  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) return cache ?? null;
  try {
    const rows = await adapter.getAssets({ status: 'active' });
    if (!Array.isArray(rows)) return cache ?? null;
    const next = new Map<string, UsEquityAssetMeta>();
    for (const raw of rows.slice(0, MAX_ASSETS)) {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const symbol = typeof r.symbol === 'string' ? r.symbol.toUpperCase().trim() : '';
      if (!symbol) continue;
      next.set(symbol, mapUsEquityAssetMeta(r));
    }
    cache = next;
    fetchedAtMs = nowMs;
    return next;
  } catch {
    return cache ?? null;
  }
}

/**
 * Bounded symbol lookup: return the tradable/active subset of the given symbols.
 * Returns `symbols` unchanged (fail-open) when the asset table is unavailable.
 */
export async function filterTradableEquities(
  symbols: readonly string[],
  nowMs: number = Date.now()
): Promise<Set<string>> {
  const assets = await getUsEquityAssets(nowMs);
  if (!assets) return new Set(symbols);
  const out = new Set<string>();
  for (const s of symbols) {
    const meta = assets.get(s.toUpperCase().trim());
    if (!meta || meta.tradable) out.add(s);
  }
  return out;
}
