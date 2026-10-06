// server/serverQuoteProvider.ts
// Server-side Alpaca quote provider for the no-browser AutoTrader executor.
//
// The browser gets quotes over the authenticated `/api/alpaca/quotes` route and
// the SSE stream. A server executor cannot call its own authenticated route, and
// the stream hub is push-only (no price getter), so this module fetches REST
// snapshots through the shared `AlpacaServerAdapter` and maps them with the SAME
// canonical mapping + trust gate the route uses (`server/alpacaQuoteMapping.ts`).
//
// Every emitted quote carries `source: 'ALPACA_LIVE'` ONLY when it passes the
// shared trust gate (TRADE provenance, fresh, two-sided bid/ask, entitled feed).
// Untrusted/INDICATIVE/fallback snapshots stay `UNAVAILABLE` and can never be
// executed against. Fails closed: a fetch failure yields no quotes, never a
// fabricated one.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { recordTrustedQuoteObservation } from './quoteObservationRegistry.js';
import { isOptionSymbol, parseOCCSymbol } from '../src/utils/occOptionParser.js';
import {
  mapAlpacaSnapshot,
  mapAlpacaOptionSnapshot,
  type AlpacaQuoteOut,
  type AlpacaOptionSnapshotOut
} from './alpacaQuoteMapping.js';
import type { NormalizedQuote } from '../src/utils/quoteLookup.js';

export interface ServerQuoteBundle {
  quotes: Record<string, NormalizedQuote>;
  spotIndices: Record<string, number>;
  requested: number;
  returned: number;
  trusted: number;
  errors: string[];
}

const OPTION_SNAPSHOT_CHUNK = 100;
const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
const SYMBOL_RE = /^[A-Z0-9.\-:]+$/i;

function isUsOptionSymbol(symbol: string): boolean {
  return isOptionSymbol(symbol) || parseOCCSymbol(symbol).isValid;
}

/**
 * Convert a trusted-mapped Alpaca snapshot into the `NormalizedQuote` shape the
 * shared scanner/eligibility/risk code expects. This mirrors, field-for-field,
 * the client conversion in `useAlpacaHttpSync.ts` so the server and browser make
 * identical decisions on identical data.
 */
function toNormalizedQuote(raw: AlpacaQuoteOut | AlpacaOptionSnapshotOut): NormalizedQuote {
  const symbol = raw.symbol;
  const isOption = isUsOptionSymbol(symbol);
  const optionRaw = raw as AlpacaOptionSnapshotOut;
  const lotSize = Number.isInteger(optionRaw.lotSize) && optionRaw.lotSize > 0
    ? optionRaw.lotSize
    : (isOption ? 100 : 1);
  const expiry = isOption ? (parseOCCSymbol(symbol).expirationDateStr || undefined) : undefined;

  return {
    lastPrice: raw.lastPrice,
    changePct: Number(raw.changePercent) || 0,
    instrumentToken: symbol,
    lotSize,
    exchange: (isOption ? 'NFO' : 'NSE') as NormalizedQuote['exchange'],
    expiry,
    high: raw.high,
    low: raw.low,
    close: raw.close,
    open: raw.open,
    volume: raw.volume,
    oi: typeof optionRaw.oi === 'number' ? optionRaw.oi : undefined,
    source: raw.source,
    timestampMs: raw.timestampMs ?? (raw.timestamp ? Date.parse(raw.timestamp) : undefined),
    isLtpAvailable: raw.source === 'ALPACA_LIVE' && raw.lastPrice > 0,
    isStale: raw.isStale === true,
    // MD-XSECT-EXIT-01: fresh two-sided NBBO marker (options only). Used solely as
    // EXIT evidence; entry eligibility still requires `source === 'ALPACA_LIVE'`.
    nbboTrusted: optionRaw.nbboTrusted === true,
    nbboTimestampMs: typeof optionRaw.nbboTimestampMs === 'number' ? optionRaw.nbboTimestampMs : undefined,
    ohlc: { open: raw.open, high: raw.high, low: raw.low, close: raw.close },
    depth: {
      buy: raw.bid !== null && raw.bid !== undefined
        ? [{ price: raw.bid, quantity: raw.bidSize ?? 0, orders: 1 }]
        : undefined,
      sell: raw.ask !== null && raw.ask !== undefined
        ? [{ price: raw.ask, quantity: raw.askSize ?? 0, orders: 1 }]
        : undefined
    }
  };
}

/** Core ETF spots used to build the dynamic option ladder. Genuine prices only. */
export function extractSpotIndices(quotes: Record<string, NormalizedQuote>): Record<string, number> {
  const spots: Record<string, number> = {};
  for (const key of CORE_ETFS) {
    const q = quotes[key];
    // L1: only a trusted live quote may drive the strike ladder; a UNAVAILABLE
    // daily-close fallback must never seed the ladder as a "healthy spot".
    if (q && q.source === 'ALPACA_LIVE' && Number(q.lastPrice) > 0) spots[key] = Number(q.lastPrice);
  }
  return spots;
}

/**
 * Fetch fresh, trust-gated Alpaca quotes for the given symbols (equities + OCC
 * options). Never throws: every failure is reported in `errors` and simply
 * yields fewer quotes so the caller's gates fail closed.
 */
export async function fetchServerQuotes(symbols: string[]): Promise<ServerQuoteBundle> {
  const adapter = getAlpacaServerAdapter();
  const errors: string[] = [];
  const quotes: Record<string, NormalizedQuote> = {};

  const unique = [...new Set((symbols || [])
    .map((s) => String(s || '').trim().toUpperCase())
    .filter((s) => s && s.length <= 32 && SYMBOL_RE.test(s)))];

  if (unique.length === 0) {
    return { quotes, spotIndices: {}, requested: 0, returned: 0, trusted: 0, errors: ['No valid symbols requested.'] };
  }
  if (!adapter.hasCredentials()) {
    return { quotes, spotIndices: {}, requested: unique.length, returned: 0, trusted: 0, errors: ['Alpaca credentials are not configured on the server.'] };
  }

  const optionSymbols = unique.filter(isUsOptionSymbol);
  const equitySymbols = unique.filter((s) => !isUsOptionSymbol(s));

  const entitlements = await adapter.getEntitlements().catch(() => null);
  const optionEntitled = entitlements?.options === true;

  let equitySnapshots: Record<string, unknown> = {};
  if (equitySymbols.length > 0) {
    try {
      equitySnapshots = await adapter.getStockSnapshots(equitySymbols) as Record<string, unknown>;
    } catch (err: unknown) {
      errors.push(`Equity snapshots failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const optionSnapshots: Record<string, unknown> = {};
  for (let i = 0; i < optionSymbols.length; i += OPTION_SNAPSHOT_CHUNK) {
    const chunk = optionSymbols.slice(i, i + OPTION_SNAPSHOT_CHUNK);
    try {
      const part = await adapter.getOptionSnapshots(chunk) as Record<string, unknown>;
      Object.assign(optionSnapshots, part);
    } catch (err: unknown) {
      errors.push(`Option snapshots failed (${chunk.length} symbols): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let optionOi: Record<string, number> = {};
  if (optionSymbols.length > 0 && optionEntitled) {
    try {
      optionOi = await adapter.getOpenInterest(optionSymbols);
    } catch {
      optionOi = {};
    }
  }

  let trusted = 0;
  for (const symbol of equitySymbols) {
    const mapped = mapAlpacaSnapshot(symbol, equitySnapshots[symbol], adapter.dataFeed, optionEntitled);
    if (mapped.source === 'ALPACA_LIVE') { trusted += 1; recordTrustedQuoteObservation(symbol); }
    quotes[symbol] = toNormalizedQuote(mapped);
  }
  for (const symbol of optionSymbols) {
    const mapped = mapAlpacaOptionSnapshot(symbol, optionSnapshots[symbol], adapter.dataFeed, optionEntitled, optionOi[symbol]);
    if (mapped.source === 'ALPACA_LIVE') { trusted += 1; recordTrustedQuoteObservation(symbol); }
    quotes[symbol] = toNormalizedQuote(mapped);
  }

  return {
    quotes,
    spotIndices: extractSpotIndices(quotes),
    requested: unique.length,
    returned: Object.keys(quotes).length,
    trusted,
    errors
  };
}
