// server/utils/alpacaStream.ts
// Alpaca WebSocket streaming engine (GG-MD-WS-001, protocol hardening GG-MD-WS-002).
//
// Security model (mirrors alpacaAdapter.ts):
//   - Alpaca secrets live ONLY in server env; the stream authenticates server-side
//     and the browser receives normalized quotes over a terminal-authenticated SSE
//     channel. Keys/JWT never reach the browser.
//   - Freshness + provenance are enforced before a quote is labeled ALPACA_LIVE:
//     real frame parsing (auth ack -> subscribe -> subscription ack -> data) with
//     an explicit auth FSM, monotonic per-symbol ordering, bid/ask cross quality,
//     and a fail-closed DEGRADED state that freezes new trusted evidence.
//   - Bounded by construction: client count, union symbol subscriptions (IEX 30 /
//     SIP 250), per-symbol cache, coalescing pending batch (PENDING_BATCH_CAP),
//     SSE heartbeat interval, and reconnection backoff are all capped.
//
// Only the hub broadcasts to attached browser clients; the auto-/manual-stop keeps
// the upstream WebSocket closed when no browser session is subscribed (free-tier).

import type { Response } from 'express';
import { AlpacaServerAdapter, AlpacaDataFeed } from '../adapters/alpacaAdapter.js';
import { isQuoteTrusted } from './alpacaStreamProtocol.js';
import {
  parseStreamMessages,
  classifyStreamAck,
  classifyStreamError,
  computeSubscriptionAck,
  isNewerStreamData,
  isStreamStalled,
  isUsableBidAsk,
  flushPendingBounded,
  PENDING_BATCH_CAP,
  STREAM_SSE_HEARTBEAT_MS,
} from './alpacaStreamProtocol.js';

export type { AlpacaStreamMessage } from './alpacaStreamProtocol.js';
export {
  parseStreamMessage,
  parseStreamMessages,
  classifyStreamAck,
  classifyStreamError,
  computeSubscriptionAck,
  isNewerStreamData,
  isStreamStalled,
  isUsableBidAsk,
  isQuoteTrusted,
  flushPendingBounded,
  PENDING_BATCH_CAP,
  STREAM_SSE_HEARTBEAT_MS,
} from './alpacaStreamProtocol.js';

export const STREAM_STALE_MS = 60_000;
export const MAX_STREAM_CLIENTS = 8;
export const STREAM_STATUS_INTERVAL_MS = 3_000;
export const STREAM_FLUSH_INTERVAL_MS = 250;
export const STREAM_DEGRADED_AFTER_MS = 15_000;
export const MAX_RECONNECT_BACKOFF_MS = 30_000;
export const MAX_AUTH_FAILS = 3;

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

/**
 * Options are served by a separate OPRA websocket, not the equity (IEX/SIP)
 * socket this hub connects to, so they must never consume the equity symbol
 * budget. Alpaca's OPRA subscription caps are 200 (free indicative) / 1000
 * (OPRA entitled); exposed for the dedicated options stream when it is wired.
 */
export function computeOptionSymbolLimit(optionEntitled: boolean): number {
  return optionEntitled ? 1000 : 200;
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

/**
 * Subscribe frame bounded to the feed's symbol limit. Option symbols are
 * EXCLUDED: this is the equity (IEX/SIP) socket, and Alpaca rejects an option
 * subscription with an error frame that made the hub close and reconnect in a
 * loop ("yellow, no ticks"). Options are served by the OPRA socket / REST.
 */
export function buildSubscribePayload(symbols: string[], limit: number): unknown {
  const list = Array.from(new Set(
    symbols
      .map((s) => s.toUpperCase().trim())
      .filter((s) => Boolean(s) && !isOptionSymbol(s))
  )).slice(0, limit);
  return { action: 'subscribe', trades: list, quotes: list };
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
 *   - trusted (source ALPACA_LIVE) ONLY when trade + fresh + usable bid/ask are present.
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
  // Fail-closed: INDICATIVE (option without OPRA entitlement) or a crossed/single-sided
  // quote can never be treated as verified evidence — shared server trust gate.
  const feedProvenance = classifyFeedProvenance(symbol, feed, optionEntitlement);
  const trusted = isQuoteTrusted({ provenance, isStale, lastPrice, bid, ask, timestampMs, feedProvenance });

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

interface PerClient {
  symbols: Set<string>;
}

interface PerSymbolCache {
  trade?: Record<string, unknown>;
  quote?: Record<string, unknown>;
  tradeTsMs?: number | null;
  quoteTsMs?: number | null;
}

export class AlpacaStreamHub {
  private readonly adapterProvider: () => AlpacaServerAdapter;
  private readonly clients = new Map<Response, PerClient>();
  private readonly latestBySymbol = new Map<string, PerSymbolCache>();
  private socket: WebSocket | null = null;
  private status: AlpacaHubStatus = 'DISCONNECTED';
  private attempts = 0;
  private authFails = 0;
  private retryBlocked = false;
  private phase: 'CLOSED' | 'AUTH_SENT' | 'AUTH_OK' | 'STREAMING' | 'DEGRADED' = 'CLOSED';
  private lastDataAtMs = 0;
  private lastInboundMs = 0;
  private sawDataSinceConnect = false;
  private streamingSinceMs = 0;
  private ackedSymbols: string[] = [];
  private degradedBroadcastAtMs = 0;
  private optionEntitled = false;
  /** Last upstream error class/code, for diagnostics (secret-free). */
  private lastError: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private sseHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pendingBySymbol = new Map<string, AlpacaStreamQuote>();

  constructor(adapter: AlpacaServerAdapter | (() => AlpacaServerAdapter)) {
    // Accept a getter so the hub always reads the current process adapter;
    // otherwise an operator-saved credential would be shadowed by the adapter
    // captured when the hub was constructed at startup.
    this.adapterProvider = typeof adapter === 'function' ? adapter : () => adapter;
  }

  private get adapter(): AlpacaServerAdapter {
    return this.adapterProvider();
  }

  get statusValue(): AlpacaHubStatus {
    return this.status;
  }

  /** Public read-only status for guardian/operations probes. */
  getStatusSnapshot(): {
    status: AlpacaHubStatus;
    feedTier: string;
    optionEntitlement: 'OPRA' | 'NONE';
    latencyMs: number;
    lastDataAgeMs: number | null;
    activeSubscriptionsCount: number;
    ackedSubscriptionsCount: number;
    symbolLimit: number;
    requestedSymbolsCount: number;
    symbolsTruncated: boolean;
    clientsConnected: number;
    phase: string;
    sawDataSinceConnect: boolean;
    streamingSinceMs: number;
    /** Diagnostics: why the stream is not fully connected (secret-free). */
    authFails: number;
    retryBlocked: boolean;
    lastError: string | null;
    feed: AlpacaDataFeed;
    wsUrl: string;
  } {
    const symbolLimit = computeSymbolLimit(this.adapter.dataFeed);
    const requested = this.requestedSymbolCount();
    return {
      status: this.status,
      feedTier: this.adapter.feedTier,
      optionEntitlement: this.optionEntitled ? 'OPRA' : 'NONE',
      latencyMs: this.sawDataSinceConnect ? Date.now() - this.lastDataAtMs : 0,
      lastDataAgeMs: this.lastDataAtMs > 0 ? Date.now() - this.lastDataAtMs : null,
      activeSubscriptionsCount: this.unionSymbols().length,
      ackedSubscriptionsCount: this.ackedSymbols.length,
      symbolLimit,
      requestedSymbolsCount: requested,
      symbolsTruncated: requested > symbolLimit,
      clientsConnected: this.clients.size,
      phase: this.phase,
      sawDataSinceConnect: this.sawDataSinceConnect,
      streamingSinceMs: this.streamingSinceMs,
      authFails: this.authFails,
      retryBlocked: this.retryBlocked,
      lastError: this.lastError,
      feed: this.adapter.dataFeed,
      wsUrl: this.adapter.wsUrl,
    };
  }

  /**
   * Union of every attached client's requested EQUITY symbols, bounded to the
   * feed limit. Option symbols are excluded: they require the separate OPRA
   * socket (not wired here) and would otherwise consume the equity symbol budget
   * and starve equity subscriptions.
   */
  private unionSymbols(): string[] {
    const limit = computeSymbolLimit(this.adapter.dataFeed);
    const union = new Set<string>();
    for (const client of this.clients.values()) {
      for (const s of client.symbols) {
        if (isOptionSymbol(s)) continue;
        union.add(s);
      }
      if (union.size >= limit) break;
    }
    return Array.from(union).slice(0, limit);
  }

  /** Total unique symbols requested across clients BEFORE the feed cap is applied. */
  private requestedSymbolCount(): number {
    const union = new Set<string>();
    for (const client of this.clients.values()) {
      for (const s of client.symbols) union.add(s);
    }
    return union.size;
  }

  attach(res: Response, symbols: string[]): void {
    if (this.clients.size >= MAX_STREAM_CLIENTS) {
      res.status(503).end('Too many stream clients');
      return;
    }
    const limit = computeSymbolLimit(this.adapter.dataFeed);
    const clientSymbols = new Set<string>();
    for (const s of symbols) {
      const up = String(s || '').toUpperCase().trim();
      if (up) clientSymbols.add(up);
      if (clientSymbols.size >= limit) break;
    }
    if (clientSymbols.size === 0) {
      res.status(400).end('symbols required');
      return;
    }
    this.clients.set(res, { symbols: clientSymbols });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    this.broadcastStatus(res);
    if (this.clients.size === 1) {
      this.retryBlocked = false;
      this.authFails = 0;
      this.start();
    } else {
      this.pruneCacheToUnion();
      this.sendSubscribe();
    }
  }

  detach(res: Response): void {
    if (!this.clients.delete(res)) return;
    try { res.end(); } catch { /* already closed */ }
    if (this.clients.size === 0) {
      this.stop();
    } else {
      this.pruneCacheToUnion();
      this.sendSubscribe();
    }
  }

  /** Drop cached symbols no client currently wants (isolates per-client sets). */
  private pruneCacheToUnion(): void {
    const union = this.unionSymbols();
    for (const symbol of Array.from(this.latestBySymbol.keys())) {
      if (!union.includes(symbol)) this.latestBySymbol.delete(symbol);
    }
  }

  private setStatus(status: AlpacaHubStatus): void {
    if (this.status === status) return;
    const previous = this.status;
    this.status = status;
    // Bounded observability: one line per real transition (not per heartbeat), so
    // an upstream reconnect/close loop is diagnosable from the runtime log.
    console.log(`[AlpacaStream] status ${previous} -> ${status}${this.lastError ? ` (lastError=${this.lastError})` : ''} attempts=${this.attempts} clients=${this.clients.size} phase=${this.phase}`);
    this.broadcastStatus(null);
  }

  private broadcastStatus(only: Response | null): void {
    const symbolLimit = computeSymbolLimit(this.adapter.dataFeed);
    const requested = this.requestedSymbolCount();
    const payload = JSON.stringify({
      status: this.status,
      feedTier: this.adapter.feedTier,
      optionEntitlement: this.optionEntitled ? 'OPRA' : 'NONE',
      latencyMs: this.sawDataSinceConnect ? Date.now() - this.lastDataAtMs : 0,
      // Honesty: null means "no tick has ever been observed on this connection",
      // which is materially different from "data is fresh" (0ms). Never report 0
      // for a stream that has not delivered anything yet.
      lastDataAgeMs: this.lastDataAtMs > 0 ? Date.now() - this.lastDataAtMs : null,
      activeSubscriptionsCount: this.unionSymbols().length,
      ackedSubscriptionsCount: this.ackedSymbols.length,
      // Honesty: the feed caps streamed symbols (IEX 30 / SIP 250). Surface the cap
      // and truncation so the client knows non-streamed symbols must come from HTTP.
      symbolLimit,
      requestedSymbolsCount: requested,
      symbolsTruncated: requested > symbolLimit,
    });
    if (only) {
      this.writeTo(only, 'status', payload);
    } else {
      for (const res of Array.from(this.clients.keys())) this.writeTo(res, 'status', payload);
    }
  }

  /**
   * Credentials changed (operator saved new keys): clear the auth-failure
   * exhaustion so the hub stops being permanently blocked, and force a fresh
   * connection that authenticates with the current adapter.
   */
  onCredentialsChanged(): void {
    this.retryBlocked = false;
    this.authFails = 0;
    this.attempts = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      // handleClose will reschedule a reconnect now that retryBlocked is false.
      try { this.socket.close(); } catch { /* already closed */ }
    } else if (this.clients.size > 0) {
      this.start();
    }
  }

  /**
   * Emergency Stop / unhook: immediately disconnect upstream socket, stop timers,
   * block reconnect retries until operator explicitly re-arms or re-configures,
   * and broadcast DISCONNECTED to all attached SSE clients.
   */
  unhook(): void {
    this.retryBlocked = true;
    this.stop();
    this.broadcastStatus(null);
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
    if (this.sseHeartbeatTimer) { clearInterval(this.sseHeartbeatTimer); this.sseHeartbeatTimer = null; }
    if (this.socket) {
      try { this.socket.close(); } catch { /* closed */ }
      this.socket = null;
    }
    this.pendingBySymbol.clear();
    this.attempts = 0;
    this.phase = 'CLOSED';
    this.sawDataSinceConnect = false;
    this.streamingSinceMs = 0;
    this.ackedSymbols = [];
    this.retryBlocked = false;
    this.setStatus('DISCONNECTED');
  }

  private connect(): void {
    if (this.retryBlocked || !this.adapter.hasCredentials()) {
      this.phase = 'DEGRADED';
      this.setStatus('WS_DEGRADED');
      this.degradedBroadcastAtMs = Date.now();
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
    this.lastInboundMs = Date.now();
    this.phase = 'AUTH_SENT';
    console.log(`[AlpacaStream] upstream open url=${this.adapter.wsUrl} feed=${this.adapter.dataFeed} requested=${this.unionSymbols().length}`);
    this.socket?.send(JSON.stringify(buildAuthMessage(this.adapter.apiKey, this.adapter.apiSecret)));
    void this.adapter.getEntitlements().then((ent) => {
      this.optionEntitled = ent?.options === true;
    });
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.statusTimer = setInterval(() => this.periodicStatus(), STREAM_STATUS_INTERVAL_MS);
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = setInterval(() => this.flushPending(), STREAM_FLUSH_INTERVAL_MS);
    if (this.sseHeartbeatTimer) clearInterval(this.sseHeartbeatTimer);
    this.sseHeartbeatTimer = setInterval(() => this.heartbeatSse(), STREAM_SSE_HEARTBEAT_MS);
  }

  private periodicStatus(): void {
    const now = Date.now();
    if (this.status === 'WS_CONNECTED' && (this.phase !== 'STREAMING' || this.hasStalled(now))) {
      this.enterDegraded(now);
    } else if (this.status === 'WS_DEGRADED' && this.phase === 'STREAMING' && !this.hasStalled(now)) {
      this.setStatus('WS_CONNECTED');
    }
    this.broadcastStatus(null);
  }

  /**
   * Genuine protocol-level gap detection: either no market data within the data
   * window, or NOTHING inbound (not even keep-alive) within a wider window. Both
   * are treated as a stall so a half-open TCP connection fails closed.
   */
  private hasStalled(now: number): boolean {
    return isStreamStalled({
      phase: this.phase,
      sawDataSinceConnect: this.sawDataSinceConnect,
      streamingSinceMs: this.streamingSinceMs,
      lastDataAtMs: this.lastDataAtMs,
      lastInboundMs: this.lastInboundMs,
      nowMs: now,
      dataStallMs: STREAM_DEGRADED_AFTER_MS,
    });
  }

  /** Fail-closed freeze: emit UNAVAILABLE quotes so downstream risk/honesty gates stop trusting the stream. */
  private enterDegraded(now: number): void {
    if (now - this.degradedBroadcastAtMs < STREAM_STATUS_INTERVAL_MS * 2) return;
    this.setStatus('WS_DEGRADED');
    this.degradedBroadcastAtMs = now;
    for (const symbol of this.unionSymbols()) {
      const cache = this.latestBySymbol.get(symbol);
      const q = mapStreamQuote(symbol, cache?.trade ?? null, cache?.quote ?? null, this.adapter.dataFeed, now, this.optionEntitled);
      q.isStale = true;
      q.source = 'UNAVAILABLE';
      this.pendingBySymbol.set(symbol, q);
    }
    this.flushPending();
  }

  private heartbeatSse(): void {
    for (const res of Array.from(this.clients.keys())) this.writeTo(res, '', ': keepalive');
  }

  private flushPending(): void {
    if (this.pendingBySymbol.size === 0) return;
    const { batch, rest } = flushPendingBounded<AlpacaStreamQuote>(this.pendingBySymbol, PENDING_BATCH_CAP);
    this.pendingBySymbol = rest;
    if (batch.length === 0) return;
    for (const [res, client] of Array.from(this.clients)) {
      const filtered = (batch as AlpacaStreamQuote[]).filter((q) => client.symbols.has(q.symbol));
      if (filtered.length === 0) continue;
      this.writeTo(res, 'quotes', JSON.stringify({ ok: true, quotes: filtered }));
    }
  }

  private sendSubscribe(): void {
    if (this.phase !== 'AUTH_OK' && this.phase !== 'STREAMING') return;
    if (this.socket?.readyState !== WebSocket.OPEN || this.unionSymbols().length === 0) return;
    const payload = buildSubscribePayload(this.unionSymbols(), computeSymbolLimit(this.adapter.dataFeed)) as { trades?: string[] };
    // Nothing streamable (e.g. only option symbols): do not send an empty
    // subscribe, which Alpaca answers with an error frame.
    if (!payload.trades || payload.trades.length === 0) return;
    this.socket.send(JSON.stringify(payload));
  }

  private handleMessage(event: MessageEvent): void {
    const raw = typeof event.data === 'string'
      ? event.data
      : event.data instanceof ArrayBuffer
        ? Buffer.from(event.data).toString('utf8')
        : String(event.data);
    const frames = parseStreamMessages(raw);
    if (frames.length === 0) return;
    const now = Date.now();
    this.lastInboundMs = now;
    const desired = this.unionSymbols();
    for (const msg of frames) {
      const kind = classifyStreamAck(msg, desired);
      switch (kind) {
        case 'AUTH_OK':
          this.lastError = null;
          if (this.phase === 'AUTH_SENT') {
            this.phase = 'AUTH_OK';
            this.sendSubscribe();
          }
          break;
        case 'SUBSCRIBED': {
          if (this.phase !== 'AUTH_OK') break;
          this.lastError = null;
          this.phase = 'STREAMING';
          this.sawDataSinceConnect = false;
          // No tick has arrived yet: leave lastDataAtMs at 0 so status honestly
          // reports lastDataAgeMs: null until real data lands.
          this.lastDataAtMs = 0;
          this.lastInboundMs = now;
          this.streamingSinceMs = now;
          this.ackedSymbols = computeSubscriptionAck(msg, desired).acked;
          this.degradedBroadcastAtMs = 0;
          this.setStatus('WS_CONNECTED');
          break;
        }
        case 'SUB_PARTIAL': {
          // Subscription ack echoes none of our requested symbols: fail closed,
          // drop the socket, and let the bounded backoff retry the handshake.
          if (this.phase !== 'AUTH_OK') break;
          this.phase = 'DEGRADED';
          this.setStatus('WS_DEGRADED');
          this.degradedBroadcastAtMs = now;
          this.closeSocket();
          return;
        }
        case 'ERROR': {
          const err = classifyStreamError(msg);
          this.lastError = `${err.kind}${err.code !== null ? ` (${err.code})` : ''}`;
          if (err.kind === 'CREDENTIALS') this.authFails += 1;
          if (this.authFails >= MAX_AUTH_FAILS) {
            this.retryBlocked = true;
            this.phase = 'DEGRADED';
            this.setStatus('WS_DEGRADED');
            this.degradedBroadcastAtMs = now;
            this.closeSocket();
            return;
          }
          this.phase = 'DEGRADED';
          this.setStatus('WS_DEGRADED');
          this.degradedBroadcastAtMs = now;
          this.closeSocket();
          return;
        }
        case 'DATA':
          if (this.phase === 'STREAMING') this.ingestData(msg, now);
          break;
        default:
          break; // KEEPALIVE: heartbeat timestamp already refreshed above
      }
    }
    if (this.status === 'WS_DEGRADED' && this.phase === 'STREAMING' && !this.hasStalled(now)) {
      this.setStatus('WS_CONNECTED');
    }
  }

  private ingestData(row: { T: string; S?: unknown; t?: unknown }, now: number): void {
    const symbol = String(row.S || '').toUpperCase().trim();
    if (!symbol || !this.unionSymbols().includes(symbol)) return;
    const cache = this.latestBySymbol.get(symbol) || {};
    const ts = parseTs(row.t);
    if (row.T === 't') {
      if (!isNewerStreamData(cache.tradeTsMs ?? null, ts.ms)) return;
      cache.trade = row;
      cache.tradeTsMs = ts.ms;
    } else {
      if (!isNewerStreamData(cache.quoteTsMs ?? null, ts.ms)) return;
      cache.quote = row;
      cache.quoteTsMs = ts.ms;
    }
    this.latestBySymbol.set(symbol, cache);
    this.sawDataSinceConnect = true;
    this.lastDataAtMs = now;
    const quote = mapStreamQuote(symbol, cache.trade || null, cache.quote || null, this.adapter.dataFeed, now, this.optionEntitled);
    this.pendingBySymbol.set(symbol, quote);
  }

  private closeSocket(): void {
    const sock = this.socket;
    if (sock) {
      try { sock.close(); } catch { /* already closed */ }
    }
  }

  private handleClose(): void {
    if (this.statusTimer) { clearInterval(this.statusTimer); this.statusTimer = null; }
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    if (this.sseHeartbeatTimer) { clearInterval(this.sseHeartbeatTimer); this.sseHeartbeatTimer = null; }
    this.pendingBySymbol.clear();
    this.socket = null;
    this.sawDataSinceConnect = false;
    this.streamingSinceMs = 0;
    this.ackedSymbols = [];
    this.phase = 'CLOSED';
    // Credential exhaustion keeps a distinct blocked (WS_DEGRADED) state so the UI
    // can distinguish "reconnect in backoff" from "operator config action required".
    const blocked = this.retryBlocked;
    this.setStatus(blocked ? 'WS_DEGRADED' : 'DISCONNECTED');
    if (!blocked) this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.clients.size === 0 || this.retryBlocked) return;
    const delay = this.retryBlocked ? MAX_RECONNECT_BACKOFF_MS : backoffDelayMs(this.attempts);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private writeTo(res: Response, eventName: string, payloadJson: string): void {
    try {
      res.write(eventName ? `event: ${eventName}\ndata: ${payloadJson}\n\n` : `${payloadJson}\n\n`);
    } catch {
      this.detach(res);
    }
  }
}
/**
 * Process-wide stream hub singleton. Kept here (not in the route module) so the
 * canonical connection-state builder can read the stream snapshot without an
 * import cycle back into alpacaRoutes.
 */
let alpacaStreamHubSingleton: AlpacaStreamHub | null = null;

export function setAlpacaStreamHub(hub: AlpacaStreamHub | null): void {
  alpacaStreamHubSingleton = hub;
}

export function getAlpacaStreamHub(): AlpacaStreamHub | null {
  return alpacaStreamHubSingleton;
}
