// server/alpacaQuoteMapping.ts
// Canonical, transport-agnostic mapping from raw Alpaca stock/option snapshots
// to the trusted `AlpacaQuoteOut` / `AlpacaOptionSnapshotOut` shapes.
//
// Extracted verbatim from `server/routes/alpacaRoutes.ts` (GG-ZERO-IDLE-02
// server-executor phase) so the REST route path and the server-side AutoTrader
// executor share ONE mapping + trust gate. This is a pure extraction: no
// threshold, provenance, freshness, or trust rule was changed. The shared trust
// gate remains `isQuoteTrusted` in `server/utils/alpacaStreamProtocol.ts`.

import { classifyFeedProvenance, AlpacaFeedProvenance } from './utils/alpacaStream.js';
import { isQuoteTrusted } from './utils/alpacaStreamProtocol.js';
import { parseOCCSymbol, isTradableOptionContract, US_OPTION_LOT_SIZE } from '../src/utils/occOptionParser.js';

export interface AlpacaQuoteOut {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  lastPrice: number;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePercent: number;
  volume: number;
  timestamp: string | null;
  timestampMs: number | null;
  bid: number | null;
  ask: number | null;
  bidSize: number | null;
  askSize: number | null;
  conditions: string[] | null;
  provenance: 'TRADE' | 'QUOTE_MID_FALLBACK' | 'UNAVAILABLE';
  feed: 'IEX' | 'SIP';
  feedProvenance: AlpacaFeedProvenance;
  isStale: boolean;
  source: 'ALPACA_LIVE' | 'UNAVAILABLE';
}

export interface AlpacaOptionSnapshotOut {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  lastPrice: number;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePercent: number;
  volume: number;
  timestamp: string | null;
  timestampMs: number | null;
  bid: number | null;
  ask: number | null;
  bidSize: number | null;
  askSize: number | null;
  conditions: string[] | null;
  provenance: 'TRADE' | 'QUOTE_MID_FALLBACK' | 'UNAVAILABLE';
  feed: 'IEX' | 'SIP';
  feedProvenance: 'OPRA' | 'INDICATIVE' | 'NONE';
  isStale: boolean;
  source: 'ALPACA_LIVE' | 'UNAVAILABLE';
  /**
   * MD-XSECT-EXIT-01: a FRESH, two-sided, size-backed OPRA NBBO exists even
   * though the last trade is stale. Genuine and executable; used only as EXIT
   * evidence (never to relax entry trust or `source`).
   */
  nbboTrusted: boolean;
  /** Timestamp (ms) of the NBBO quote backing `nbboTrusted` (null when absent). */
  nbboTimestampMs: number | null;
  lotSize: number;
  oi?: number;
  greeks?: {
    delta?: number;
    gamma?: number;
    theta?: number;
    vega?: number;
    iv?: number;
  };
}

// Quote freshness window. A quote older than this is never trusted evidence.
export const QUOTE_STALE_MS = 60_000;

export function parseAlpacaTimestamp(raw: unknown): { iso: string | null; ms: number | null } {
  if (typeof raw !== 'string' || !raw) return { iso: null, ms: null };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { iso: null, ms: null };
  return { iso: new Date(ms).toISOString(), ms };
}

export function mapAlpacaSnapshot(symbol: string, data: unknown, feed: 'IEX' | 'SIP', optionEntitlement = false): AlpacaQuoteOut {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const latestTrade = (d.latestTrade && typeof d.latestTrade === 'object' ? d.latestTrade : {}) as Record<string, unknown>;
  const latestQuote = (d.latestQuote && typeof d.latestQuote === 'object' ? d.latestQuote : {}) as Record<string, unknown>;
  const dailyBar = (d.dailyBar && typeof d.dailyBar === 'object' ? d.dailyBar : {}) as Record<string, unknown>;
  const prevDailyBar = (d.prevDailyBar && typeof d.prevDailyBar === 'object' ? d.prevDailyBar : {}) as Record<string, unknown>;

  const tradePrice = typeof latestTrade.p === 'number' && Number.isFinite(latestTrade.p) ? latestTrade.p : null;
  const quoteAsk = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;
  const dailyClose = typeof dailyBar.c === 'number' && Number.isFinite(dailyBar.c) ? dailyBar.c : null;

  const hasTradePrice = tradePrice !== null && tradePrice > 0;
  const hasQuotePrice = quoteAsk !== null && quoteAsk > 0;
  const hasDailyPrice = dailyClose !== null && dailyClose > 0;

  let lastPrice: number;
  let provenance: AlpacaQuoteOut['provenance'];
  let tsRaw: unknown;
  if (hasTradePrice) {
    lastPrice = tradePrice as number;
    provenance = 'TRADE';
    tsRaw = latestTrade.t;
  } else if (hasQuotePrice) {
    lastPrice = quoteAsk as number;
    provenance = 'QUOTE_MID_FALLBACK';
    tsRaw = latestQuote.t;
  } else if (hasDailyPrice) {
    lastPrice = dailyClose as number;
    provenance = 'UNAVAILABLE';
    tsRaw = dailyBar.t;
  } else {
    lastPrice = 0;
    provenance = 'UNAVAILABLE';
    tsRaw = null;
  }

  const prevClose = typeof prevDailyBar.c === 'number' && Number.isFinite(prevDailyBar.c)
    ? prevDailyBar.c
    : (typeof dailyBar.o === 'number' && Number.isFinite(dailyBar.o) ? dailyBar.o as number : lastPrice);
  const change = prevClose > 0 ? +(lastPrice - prevClose).toFixed(4) : 0;
  const changePercent = prevClose > 0 ? +((change / prevClose) * 100).toFixed(4) : 0;

  const { iso: timestamp, ms: timestampMs } = parseAlpacaTimestamp(tsRaw);
  const isStale = timestampMs === null || (Date.now() - timestampMs) > QUOTE_STALE_MS;
  const bid = typeof latestQuote.bp === 'number' && Number.isFinite(latestQuote.bp) ? latestQuote.bp : null;
  const ask = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;

  const feedProvenance = classifyFeedProvenance(symbol, feed, optionEntitlement);
  const trusted = isQuoteTrusted({ provenance, isStale, lastPrice, bid, ask, timestampMs, feedProvenance });

  return {
    symbol,
    tradingsymbol: symbol,
    exchange: String((latestTrade as Record<string, unknown>).x ?? (latestQuote as Record<string, unknown>).ax ?? 'NASDAQ'),
    lastPrice,
    open: typeof dailyBar.o === 'number' && Number.isFinite(dailyBar.o) ? dailyBar.o as number : lastPrice,
    high: typeof dailyBar.h === 'number' && Number.isFinite(dailyBar.h) ? dailyBar.h as number : lastPrice,
    low: typeof dailyBar.l === 'number' && Number.isFinite(dailyBar.l) ? dailyBar.l as number : lastPrice,
    close: prevClose,
    change,
    changePercent,
    volume: typeof dailyBar.v === 'number' && Number.isFinite(dailyBar.v) ? dailyBar.v as number : 0,
    timestamp,
    timestampMs,
    bid,
    ask,
    bidSize: typeof latestQuote.bs === 'number' && Number.isFinite(latestQuote.bs) ? latestQuote.bs as number : null,
    askSize: typeof latestQuote.as === 'number' && Number.isFinite(latestQuote.as) ? latestQuote.as as number : null,
    conditions: Array.isArray(latestQuote.c) ? latestQuote.c as string[] : null,
    provenance,
    feed,
    feedProvenance: classifyFeedProvenance(symbol, feed, optionEntitlement),
    isStale,
    source: trusted ? 'ALPACA_LIVE' : 'UNAVAILABLE',
  };
}

export function mapAlpacaOptionSnapshot(symbol: string, data: unknown, feed: 'IEX' | 'SIP', optionEntitlement = false, openInterest?: number): AlpacaOptionSnapshotOut {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const latestTrade = (d.latestTrade && typeof d.latestTrade === 'object' ? d.latestTrade : {}) as Record<string, unknown>;
  const latestQuote = (d.latestQuote && typeof d.latestQuote === 'object' ? d.latestQuote : {}) as Record<string, unknown>;
  const dailyBar = (d.dailyBar && typeof d.dailyBar === 'object' ? d.dailyBar : {}) as Record<string, unknown>;
  const prevDailyBar = (d.prevDailyBar && typeof d.prevDailyBar === 'object' ? d.prevDailyBar : {}) as Record<string, unknown>;
  const greeks = (d.greeks && typeof d.greeks === 'object' ? d.greeks : {}) as Record<string, unknown>;

  const tradePrice = typeof latestTrade.p === 'number' && Number.isFinite(latestTrade.p) ? latestTrade.p : null;
  const quoteAsk = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;
  const dailyClose = typeof dailyBar.c === 'number' && Number.isFinite(dailyBar.c) ? dailyBar.c : null;

  const hasTradePrice = tradePrice !== null && tradePrice > 0;
  const hasQuotePrice = quoteAsk !== null && quoteAsk > 0;
  const hasDailyPrice = dailyClose !== null && dailyClose > 0;

  let lastPrice: number;
  let provenance: AlpacaOptionSnapshotOut['provenance'];
  let tsRaw: unknown;
  if (hasTradePrice) {
    lastPrice = tradePrice as number;
    provenance = 'TRADE';
    tsRaw = latestTrade.t;
  } else if (hasQuotePrice) {
    lastPrice = quoteAsk as number;
    provenance = 'QUOTE_MID_FALLBACK';
    tsRaw = latestQuote.t;
  } else if (hasDailyPrice) {
    lastPrice = dailyClose as number;
    provenance = 'UNAVAILABLE';
    tsRaw = dailyBar.t;
  } else {
    lastPrice = 0;
    provenance = 'UNAVAILABLE';
    tsRaw = null;
  }

  const prevClose = typeof prevDailyBar.c === 'number' && Number.isFinite(prevDailyBar.c)
    ? prevDailyBar.c
    : (typeof dailyBar.o === 'number' && Number.isFinite(dailyBar.o) ? dailyBar.o as number : lastPrice);
  const change = prevClose > 0 ? +(lastPrice - prevClose).toFixed(4) : 0;
  const changePercent = prevClose > 0 ? +((change / prevClose) * 100).toFixed(4) : 0;

  const { iso: timestamp, ms: timestampMs } = parseAlpacaTimestamp(tsRaw);
  const isStale = timestampMs === null || (Date.now() - timestampMs) > QUOTE_STALE_MS;
  const bid = typeof latestQuote.bp === 'number' && Number.isFinite(latestQuote.bp) ? latestQuote.bp : null;
  const ask = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;
  const bidSize = typeof latestQuote.bs === 'number' && Number.isFinite(latestQuote.bs) ? latestQuote.bs as number : null;
  const askSize = typeof latestQuote.as === 'number' && Number.isFinite(latestQuote.as) ? latestQuote.as as number : null;
  // MD-XSECT-EXIT-01: fresh, size-backed, entitled two-sided NBBO. Independent of
  // the (possibly stale) last trade. `source` is deliberately NOT changed.
  const { ms: quoteTsMs } = parseAlpacaTimestamp(latestQuote.t);
  const quoteFresh = quoteTsMs !== null && (Date.now() - quoteTsMs) <= QUOTE_STALE_MS;
  const nbboTrusted = optionEntitlement && quoteFresh &&
    bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid &&
    bidSize !== null && bidSize > 0 && askSize !== null && askSize > 0;

  return {
    symbol,
    tradingsymbol: symbol,
    exchange: String((latestTrade as Record<string, unknown>).x ?? (latestQuote as Record<string, unknown>).ax ?? 'OPRA'),
    lastPrice,
    open: typeof dailyBar.o === 'number' && Number.isFinite(dailyBar.o) ? dailyBar.o as number : lastPrice,
    high: typeof dailyBar.h === 'number' && Number.isFinite(dailyBar.h) ? dailyBar.h as number : lastPrice,
    low: typeof dailyBar.l === 'number' && Number.isFinite(dailyBar.l) ? dailyBar.l as number : lastPrice,
    close: prevClose,
    change,
    changePercent,
    volume: typeof dailyBar.v === 'number' && Number.isFinite(dailyBar.v) ? dailyBar.v as number : 0,
    timestamp,
    timestampMs,
    bid,
    ask,
    bidSize,
    askSize,
    conditions: Array.isArray(latestQuote.c) ? latestQuote.c as string[] : null,
    provenance,
    feed,
    // Provenance reflects the ACTUAL quote quality, not merely the entitlement
    // flag: a crossed/one-sided/stale/indicative option quote is never OPRA.
    feedProvenance: (optionEntitlement && provenance === 'TRADE' && !isStale && bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid)
      ? 'OPRA'
      : 'INDICATIVE',
    isStale,
    source: (provenance === 'TRADE' && !isStale && bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid && optionEntitlement) ? 'ALPACA_LIVE' : 'UNAVAILABLE',
    nbboTrusted,
    nbboTimestampMs: quoteTsMs,
    lotSize: US_OPTION_LOT_SIZE,
    oi: typeof openInterest === 'number' && Number.isFinite(openInterest) ? openInterest : undefined,
    greeks: {
      delta: typeof greeks.delta === 'number' ? greeks.delta : undefined,
      gamma: typeof greeks.gamma === 'number' ? greeks.gamma : undefined,
      theta: typeof greeks.theta === 'number' ? greeks.theta : undefined,
      vega: typeof greeks.vega === 'number' ? greeks.vega : undefined,
      iv: typeof greeks.iv === 'number' ? greeks.iv : undefined
    }
  };
}

// Re-exported so callers that need contract parsing stay on the same leaf module.
export { parseOCCSymbol, isTradableOptionContract, US_OPTION_LOT_SIZE };
