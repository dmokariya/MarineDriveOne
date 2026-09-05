// server/utils/alpacaStream.ts
// Alpaca WebSocket streaming engine (GG-MD-WS-001).
//
// Security model (mirrors alpacaAdapter.ts):
//   - Alpaca secrets live ONLY in server env; the stream authenticates server-side
//     and the browser receives normalized quotes over a terminal-authenticated SSE
//     channel. Keys/JWT never reach the browser.
//   - Freshness + provenance are enforced before a quote is labeled ALPACA_LIVE
//     (trade price + bid + ask + non-stale), matching the HTTP snapshot gate.
//   - Bounded by construction: client count, symbol subscriptions (IEX 30 / SIP 250),
//     per-symbol cache, and reconnection backoff are all capped.
//
// Only the hub broadcasts to attached browser clients; the auto-/manual-stop keeps
// the upstream WebSocket closed when no browser session is subscribed (free-tier).

import type { Response } from 'express';
import { AlpacaServerAdapter, AlpacaDataFeed } from '../adapters/alpacaAdapter.js';

export const STREAM_STALE_MS = 60_000;
export const MAX_STREAM_CLIENTS = 8;
export const STREAM_STATUS_INTERVAL_MS = 3_000;
export const STREAM_FLUSH_INTERVAL_MS = 250;
export const STREAM_DEGRADED_AFTER_MS = 15_000;
export const MAX_RECONNECT_BACKOFF_MS = 30_000;

export type AlpacaHubStatus = 'DISCONNECTED' | 'WS_CONNECTED' | 'WS_DEGRADED';

/** Evidence-grade feed provenance for a quote (GG-MD-FEED-001). */
export type AlpacaFeedProvenance = 'IEX' | 'SIP' | 'OPRA' | 'INDICATIVE';

export interface AlpacaStreamQuote {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  lastPrice: number;
  change: number;
  changePercent: number;
  open: number;
  high: number;
  low: number;
  close: number;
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

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Free IEX plan allows 30 symbols; entitled SIP core allows 250 (Alpaca policy). */
export function computeSymbolLimit(feed: AlpacaDataFeed): number {
  return feed === 'SIP' ? 250 : 30;
}

/** Exponential backoff with a hard cap. attempt is 0-based. */
export function backoffDelayMs(attempt: number): number {
  const base = 1_000 * Math.pow(2, Math.max(0, attempt));
  return Math.min(MAX_RECONNECT_BACKOFF_MS, Math.round(base));
}

/** Stream auth frame (key/secret pair — server env only, never broadcast). */
export function buildAuthMessage(apiKey: string, apiSecret: string): unknown {
  return { action: 'auth', key: apiKey, secret: apiSecret };
}

/** Subscribe frame bounded to the feed's symbol limit. */
export function buildSubscribePayload(symbols: string[], limit: number): unknown {
  const list = Array.from(new Set(symbols.map((s) => s.toUpperCase().trim()).filter(Boolean))).slice(0, limit);
  return { action: 'subscribe', trades: list, quotes: list };
}

export interface AlpacaStreamMessage {
  T: string;
  [key: string]: unknown;
}

export function parseStreamMessage(raw: string): AlpacaStreamMessage | null {
  try {
    const obj: unknown = JSON.parse(raw);
    if (obj && typeof obj === 'object' && typeof (obj as AlpacaStreamMessage).T === 'string') {
      return obj as AlpacaStreamMessage;
    }
    return null;
  } catch {
    return null;
  }
}

/** OSI option symbols (SPY250919C00580000) or CE/PE suffix (SPY18SEP580CE). */
export function isOptionSymbol(symbol: string): boolean {
  const up = String(symbol || '').toUpperCase().replace(/\s+/g, '');
  if (up.endsWith('CE') || up.endsWith('PE')) return true;
  return /^[A-Z]{1,5}\d{6}[CP]\d{8}$/.test(up);
}

/**
 * Classify evidence-grade feed provenance (GG-MD-FEED-001):
 *   - equity/non-option: active feed (IEX or SIP)
 *   - option: OPRA only when the account reports option entitlement; otherwise
 *     INDICATIVE (never promotable to trusted evidence).
 */
export function classifyFeedProvenance(
  symbol: string,
  feed: AlpacaDataFeed,
  optionEntitlement: boolean
): AlpacaFeedProvenance {
  if (!isOptionSymbol(symbol)) return feed;
  return optionEntitlement ? 'OPRA' : 'INDICATIVE';
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function num0(v: unknown): number {
  const n = num(v);
  return n !== null && n > 0 ? n : 0;
}

function parseTs(raw: unknown): { iso: string | null; ms: number | null } {
  if (typeof raw !== 'string' || !raw) return { iso: null, ms: null };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { iso: null, ms: null };
  return { iso: new Date(ms).toISOString(), ms };
}

function conds(v: unknown): string[] | null {
  return Array.isArray(v) ? (v as string[]) : null;
}

/**
 * Combine the latest cached trade + quote messages for a symbol into a single
 * evidence-shaped quote matching `mapSnapshot` semantics:
 *   - lastPrice from the trade (else ask mid), provenance TRADE else QUOTE_MID_FALLBACK
 *   - trusted (source ALPACA_LIVE) ONLY when trade + fresh + bid + ask are present.
 */
export function mapStreamQuote(
  symbol: string,
  trade: Record<string, unknown> | null,
  quote: Record<string, unknown> | null,
  feed: AlpacaDataFeed,
  nowMs: number = Date.now(),
  optionEntitlement = false
): AlpacaStreamQuote {
  const tradePrice = num0(trade?.p);
  const quoteAsk = num(quote?.ap);
  const bid = num(quote?.bp);
  const ask = num(quote?.ap);
  const hasQuotePrice = ask !== null && ask > 0;

  let lastPrice: number;
  let provenance: AlpacaStreamQuote['provenance'];
  let tsRaw: unknown;
  if (tradePrice > 0) {
    lastPrice = tradePrice;
    provenance = 'TRADE';
    tsRaw = trade?.t;
  } else if (hasQuotePrice) {
    lastPrice = ask as number;
    provenance = 'QUOTE_MID_FALLBACK';
    tsRaw = quote?.t;
  } else {
    lastPrice = 0;
    provenance = 'UNAVAILABLE';
    tsRaw = null;
  }

  const { iso: timestamp, ms: timestampMs } = parseTs(tsRaw);
  const isStale = timestampMs === null || nowMs - timestampMs > STREAM_STALE_MS;
  // Fail-closed: INDICATIVE (option without OPRA entitlement) can never be
  // treated as verified evidence even when a fresh trade+bid+ask arrives.
  const feedProvenance = classifyFeedProvenance(symbol, feed, optionEntitlement);
  const trusted = provenance === 'TRADE' && !isStale && lastPrice > 0 && bid !== null && ask !== null &&
    timestampMs !== null && feedProvenance !== 'INDICATIVE';

  return {
    symbol,
    tradingsymbol: symbol,
    exchange: String((quote?.ax as unknown) || (trade?.x as unknown) || 'NASDAQ'),
    lastPrice,
    change: 0,
    changePercent: 0,
    open: lastPrice,
    high: lastPrice,
    low: lastPrice,
    close: lastPrice,
    volume: num0(trade?.s),
    timestamp,
    timestampMs,
    bid,
    ask,
    bidSize: num(quote?.bs),
    askSize: num(quote?.as),
    conditions: conds(trade?.c) || conds(quote?.c),
    provenance,
    feed,
    feedProvenance,
    isStale,
    source: trusted ? 'ALPACA_LIVE' : 'UNAVAILABLE',
  };
}

// ---------------------------------------------------------------------------
// Stream hub
// ---------------------------------------------------------------------------

export class AlpacaStreamHub {
  private readonly adapter: AlpacaServerAdapter;
  private readonly clients = new Set<Response>();
  private readonly desired = new Set<string>();
  private readonly latestBySymbol = new Map<string, { trade?: Record<string, unknown>; quote?: Record<string, unknown> }>();
  private socket: WebSocket | null = null;
  private status: AlpacaHubStatus = 'DISCONNECTED';
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private pending: AlpacaStreamQuote[] = [];
  private lastDataAtMs = 0;
  private sawDataSinceConnect = false;
  private optionEntitled = false;

  constructor(adapter: AlpacaServerAdapter) {
    this.adapter = adapter;
  }

  get statusValue(): AlpacaHubStatus {
    return this.status;
  }

  attach(res: Response): void {
    if (this.clients.size >= MAX_STREAM_CLIENTS) {
      res.status(503).end('Too many stream clients');
      return;
    }
    this.clients.add(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: status\ndata: ${JSON.stringify({ status: this.status })}\n\n`);
    if (this.clients.size === 1) this.start();
  }

  detach(res: Response): void {
    this.clients.delete(res);
    try { res.end(); } catch { /* already closed */ }
    if (this.clients.size === 0) this.stop();
  }

  setSymbols(symbols: string[]): void {
    const limit = computeSymbolLimit(this.adapter.dataFeed);
    this.desired.clear();
    for (const s of symbols) {
      const up = s.toUpperCase().trim();
      if (up) this.desired.add(up);
    }
    const kept = Array.from(this.desired).slice(0, limit);
    this.desired.clear();
    kept.forEach((s) => this.desired.add(s));
    for (const symbol of Array.from(this.latestBySymbol.keys())) {
      if (!this.desired.has(symbol)) this.latestBySymbol.delete(symbol);
    }
    this.sendSubscribe();
  }

  private setStatus(status: AlpacaHubStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.broadcast('status', JSON.stringify({ status, activeSubscriptionsCount: this.desired.size }));
  }

  private start(): void {
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) return;
    if (this.reconnectTimer) return;
    this.connect();
  }

  private stop(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.statusTimer) { clearInterval(this.statusTimer); this.statusTimer = null; }
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    if (this.socket) {
      try { this.socket.close(); } catch { /* closed */ }
      this.socket = null;
    }
    this.pending = [];
    this.attempts = 0;
    this.sawDataSinceConnect = false;
    this.setStatus('DISCONNECTED');
    this.broadcast('status', JSON.stringify({ status: this.status, activeSubscriptionsCount: this.desired.size }));
  }

  private connect(): void {
    if (!this.adapter.hasCredentials()) {
      this.setStatus('DISCONNECTED');
      this.scheduleReconnect();
      return;
    }
    let ws: WebSocket | undefined;
    try {
      ws = new WebSocket(this.adapter.wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = ws;
    ws.addEventListener('open', () => this.handleOpen());
    ws.addEventListener('message', (event) => this.handleMessage(event));
    ws.addEventListener('close', () => this.handleClose());
    ws.addEventListener('error', () => { /* close follows; keep socket cleanup on close */ });
  }

  private handleOpen(): void {
    this.attempts = 0;
    this.sawDataSinceConnect = false;
    this.setStatus('WS_CONNECTED');
    this.socket?.send(JSON.stringify(buildAuthMessage(this.adapter.apiKey, this.adapter.apiSecret)));
    this.sendSubscribe();
    void this.adapter.getEntitlements().then((ent) => {
      this.optionEntitled = ent?.options === true;
    });
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.statusTimer = setInterval(() => {
      const now = Date.now();
      if (this.status === 'WS_CONNECTED' && this.sawDataSinceConnect && now - this.lastDataAtMs > STREAM_DEGRADED_AFTER_MS) {
        this.setStatus('WS_DEGRADED');
      }
      this.broadcast('status', JSON.stringify({
        status: this.status,
        feedTier: this.adapter.feedTier,
        optionEntitlement: this.optionEntitled ? 'OPRA' : 'NONE',
        latencyMs: this.sawDataSinceConnect ? now - this.lastDataAtMs : 0,
        activeSubscriptionsCount: this.desired.size,
      }));
    }, STREAM_STATUS_INTERVAL_MS);
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = setInterval(() => {
      if (this.pending.length === 0) return;
      const batch = this.pending;
      this.pending = [];
      this.broadcast('quotes', JSON.stringify({ ok: true, quotes: batch }));
    }, STREAM_FLUSH_INTERVAL_MS);
  }

  private sendSubscribe(): void {
    if (this.socket?.readyState !== WebSocket.OPEN || this.desired.size === 0) return;
    const payload = buildSubscribePayload(Array.from(this.desired), computeSymbolLimit(this.adapter.dataFeed));
    this.socket.send(JSON.stringify(payload));
  }

  private handleMessage(event: MessageEvent): void {
    const raw = typeof event.data === 'string'
      ? event.data
      : event.data instanceof ArrayBuffer
        ? Buffer.from(event.data).toString('utf8')
        : String(event.data);
    const msg = parseStreamMessage(raw);
    if (!msg) return;
    if (msg.T === 'a') {
      if (this.status === 'DISCONNECTED') this.setStatus('WS_CONNECTED');
      return;
    }
    if (msg.T === 'e') {
      this.setStatus('WS_DEGRADED');
      return;
    }
    if (msg.T !== 't' && msg.T !== 'q') return;
    this.sawDataSinceConnect = true;
    this.lastDataAtMs = Date.now();
    if (this.status === 'WS_DEGRADED') this.setStatus('WS_CONNECTED');
    const symbol = String(msg.S || '').toUpperCase().trim();
    if (!symbol || !this.desired.has(symbol)) return;
    const cache = this.latestBySymbol.get(symbol) || {};
    const row = msg as Record<string, unknown>;
    if (msg.T === 't') cache.trade = row;
    else cache.quote = row;
    this.latestBySymbol.set(symbol, cache);
    const quote = mapStreamQuote(symbol, cache.trade || null, cache.quote || null, this.adapter.dataFeed, Date.now(), this.optionEntitled);
    this.pending.push(quote);
  }

  private handleClose(): void {
    if (this.statusTimer) { clearInterval(this.statusTimer); this.statusTimer = null; }
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    this.pending = [];
    this.socket = null;
    this.sawDataSinceConnect = false;
    this.setStatus('DISCONNECTED');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.clients.size === 0) return;
    const delay = backoffDelayMs(this.attempts);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private broadcast(eventName: string, payloadJson: string): void {
    if (this.clients.size === 0) return;
    for (const res of Array.from(this.clients)) {
      try {
        res.write(`event: ${eventName}\ndata: ${payloadJson}\n\n`);
      } catch {
        this.detach(res);
      }
    }
  }
}