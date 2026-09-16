// src/utils/alpacaStreamManager.ts
// Browser-side Alpaca stream client (GG-MD-WS-001).
//
// Consumes the terminal-authenticated SSE bridge at /api/alpaca/stream and turns
// `quotes` + `status` events into `NormalizedQuote` (source ALPACA_LIVE) for the
// same quote store the HTTP poll feeds. Broker keys never reach the browser: the
// server signs/mints everything; this client only forwards the terminal auth token.
//
// Bounded by construction: single in-flight fetch, capped reconnect attempts with
// capped exponential backoff, abort + timer cleanup on disconnect/unmount.

import type { NormalizedQuote } from './quoteLookup.js';
import type { MarketDataTransportStatus } from './marketDataTransport.js';

export const ALPACA_STREAM_PATH = '/api/alpaca/stream';
export const STREAM_MAX_RETRIES = 5;
export const STREAM_RETRY_BASE_MS = 1_000;
export const STREAM_RETRY_MAX_MS = 30_000;
// A healthy SSE bridge sends a `status` event every 3s and a comment keepalive
// every 25s. No bytes at all for this long means the TCP/SSE path is half-open
// and must be torn down so the bounded reconnect can recover it.
export const STREAM_WATCHDOG_MS = 60_000;
// Symbol sets churn as signals/positions change; coalesce changes and reconnect
// once stable instead of restarting the SSE connection on every change.
export const STREAM_SYMBOL_DEBOUNCE_MS = 6_000;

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
  feedProvenance?: 'IEX' | 'SIP' | 'OPRA' | 'INDICATIVE';
  isStale: boolean;
  source: 'ALPACA_LIVE' | 'UNAVAILABLE';
}

export interface AlpacaStreamStatusEvent {
  status: MarketDataTransportStatus;
  latencyMs?: number;
  activeSubscriptionsCount?: number;
  ackedSubscriptionsCount?: number;
  lastDataAgeMs?: number | null;
  symbolLimit?: number;
  requestedSymbolsCount?: number;
  symbolsTruncated?: boolean;
  feedTier?: 'IEX_FREE' | 'SIP_CORE';
  optionEntitlement?: 'OPRA' | 'NONE';
}

/**
 * Map a server stream quote onto the app's `NormalizedQuote` shape. Preserves
 * any pre-existing OHLC/change/depth so the 3s HTTP snapshot's daily-bar fields
 * are not wiped by a live price-only update; only live fields are overlaid.
 */
export function toNormalizedQuote(
  q: AlpacaStreamQuote,
  existing?: Record<string, unknown>
): NormalizedQuote {
  const prev = (existing || {}) as Record<string, unknown>;
  const lastPrice = Number(q.lastPrice) || 0;
  const hasExisting = Boolean(existing && typeof existing === 'object');
  return {
    lastPrice,
    changePct: Number(prev.changePct ?? q.changePercent ?? 0),
    high: Number(prev.high ?? q.high ?? lastPrice),
    low: Number(prev.low ?? q.low ?? lastPrice),
    open: Number(prev.open ?? q.open ?? lastPrice),
    close: Number(prev.close ?? q.close ?? lastPrice),
    volume: Number(prev.volume ?? q.volume ?? 0),
    source: lastPrice > 0 && q.source === 'ALPACA_LIVE' ? 'ALPACA_LIVE' : 'UNAVAILABLE',
    instrumentToken: q.tradingsymbol || q.symbol,
    foundKey: q.tradingsymbol || q.symbol,
    timestampMs: q.timestampMs,
    isLtpAvailable: lastPrice > 0,
    depth: hasExisting && prev.depth
      ? (prev.depth as NormalizedQuote['depth'])
      : {
          buy: q.bid !== null && q.bid !== undefined ? [{ price: q.bid, quantity: q.bidSize ?? 0, orders: 1 }] : undefined,
          sell: q.ask !== null && q.ask !== undefined ? [{ price: q.ask, quantity: q.askSize ?? 0, orders: 1 }] : undefined,
        },
  };
}

/** Parse one SSE frame (lines collected between blank lines). */
export function parseSseFrame(lines: string[]): { event: string; data: string } | null {
  let event = 'message';
  const dataParts: string[] = [];
  for (const line of lines) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataParts.push(line.slice(5).replace(/^\s+/, ''));
  }
  if (dataParts.length === 0) return null;
  return { event, data: dataParts.join('\n') };
}

export interface AlpacaStreamClientOptions {
  symbols: string[];
  getAuthHeaders: () => Record<string, string>;
  onQuotes: (quotes: AlpacaStreamQuote[]) => void;
  onStatus: (status: MarketDataTransportStatus) => void;
}

export class AlpacaStreamClient {
  private readonly getAuthHeaders: () => Record<string, string>;
  private readonly onQuotes: (quotes: AlpacaStreamQuote[]) => void;
  private readonly onStatus: (status: MarketDataTransportStatus) => void;
  private symbols: string[];
  private controller: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private symbolDebounce: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private stopped = false;
  private inflight = false;
  private fatalAuth = false;
  private configStall = false;

  constructor(options: AlpacaStreamClientOptions) {
    this.symbols = Array.from(new Set(options.symbols.map((s) => s.toUpperCase().trim()).filter(Boolean)));
    this.getAuthHeaders = options.getAuthHeaders;
    this.onQuotes = options.onQuotes;
    this.onStatus = options.onStatus;
  }

  start(): void {
    if (this.inflight) return;
    this.stopped = false;
    this.fatalAuth = false;
    this.attempts = 0;
    this.open();
  }

  updateSymbols(symbols: string[]): void {
    const next = Array.from(new Set(symbols.map((s) => s.toUpperCase().trim()).filter(Boolean)));
    const same = next.length === this.symbols.length && next.every((s, i) => s === this.symbols[i]);
    this.symbols = next;
    if (same) return;
    if (this.stopped || this.fatalAuth) { this.start(); return; }
    if (!this.inflight) { this.open(); return; }
    if (this.symbolDebounce) clearTimeout(this.symbolDebounce);
    this.symbolDebounce = setTimeout(() => {
      this.symbolDebounce = null;
      if (!this.stopped && this.inflight) this.restart();
    }, STREAM_SYMBOL_DEBOUNCE_MS);
  }

  disconnect(): void {
    this.stopped = true;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.symbolDebounce) { clearTimeout(this.symbolDebounce); this.symbolDebounce = null; }
    this.attempts = 0;
    this.inflight = false;
    if (this.controller) { this.controller.abort(); this.controller = null; }
  }

  public restart(): void {
    if (this.symbolDebounce) { clearTimeout(this.symbolDebounce); this.symbolDebounce = null; }
    if (this.controller) this.controller.abort();
    this.controller = null;
    this.inflight = false;
    this.stopped = false;
    this.fatalAuth = false;
    this.attempts = 0;
    this.open();
  }

  private open(): void {
    if (this.stopped || this.inflight || this.symbols.length === 0) return;
    const query = `?symbols=${encodeURIComponent(this.symbols.slice(0, 250).join(','))}`;
    const controller = new AbortController();
    this.controller = controller;
    this.inflight = true;
    fetch(`${ALPACA_STREAM_PATH}${query}`, { headers: this.getAuthHeaders(), signal: controller.signal })
      .then((res) => {
        if (!res.ok) {
          // Distinct policy: terminal-auth failures (401/403) are config errors and
          // must NOT be retried; 503 means the stream is capacity/config-stalled and
          // only surfaces HTTP_FALLBACK after the bounded backoff is exhausted.
          if (res.status === 401 || res.status === 403) {
            this.fatalAuth = true;
            this.inflight = false;
            this.onStatus('DISCONNECTED');
            throw new Error(`Alpaca stream auth ${res.status}`);
          }
          this.configStall = res.status === 503;
          throw new Error(`Alpaca stream HTTP ${res.status}`);
        }
        if (!res.body) throw new Error('Alpaca stream body missing');
        this.configStall = false;
        // A healthy open resets the reconnect budget so repeated transient drops
        // over a long session can never exhaust it permanently.
        this.attempts = 0;
        return res.body.getReader();
      })
      .then((reader) => this.consume(reader, controller))
      .catch((err: unknown) => {
        if (this.stopped || (err instanceof DOMException && err.name === 'AbortError')) return;
        this.inflight = false;
        if (!this.fatalAuth) this.scheduleRetry();
      });
  }

  private async consume(reader: ReadableStreamDefaultReader<Uint8Array>, controller: AbortController): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    let frameLines: string[] = [];
    // Liveness watchdog: if the SSE path stops delivering bytes entirely (half-open
    // TCP / silently dead upstream), tear this connection down so the bounded
    // reconnect loop can rebuild it instead of showing a frozen "connected" badge.
    let lastByteAt = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastByteAt > STREAM_WATCHDOG_MS) {
        try { controller.abort(); } catch { /* already aborted */ }
      }
    }, Math.max(1_000, Math.floor(STREAM_WATCHDOG_MS / 4)));
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        lastByteAt = Date.now();
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() ?? '';
        for (const line of parts) {
          if (line.trim() === '') {
            const frame = parseSseFrame(frameLines);
            if (frame) this.dispatch(frame);
            frameLines = [];
          } else {
            frameLines.push(line);
          }
        }
      }
    } finally {
      clearInterval(watchdog);
      this.inflight = false;
      if (!this.stopped) this.scheduleRetry();
    }
  }

  private dispatch(frame: { event: string; data: string }): void {
    try {
      const payload: unknown = JSON.parse(frame.data);
      if (frame.event === 'quotes' && payload && typeof payload === 'object') {
        const quotes = (payload as { quotes?: AlpacaStreamQuote[] }).quotes;
        if (Array.isArray(quotes) && quotes.length > 0) this.onQuotes(quotes);
      } else if (frame.event === 'status' && payload && typeof payload === 'object') {
        const status = (payload as AlpacaStreamStatusEvent).status;
        if (status === 'WS_CONNECTED' || status === 'WS_DEGRADED' || status === 'HTTP_FALLBACK' || status === 'DISCONNECTED') {
          this.onStatus(status);
        }
      }
    } catch { /* malformed frame: ignore */ }
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer || this.inflight) return;
    // Exhausting the bounded burst surfaces the degraded transport but must NOT
    // stop recovery: keep retrying at the capped cadence so a server restart or
    // platform SSE timeout reconnects on its own. A healthy open resets attempts.
    if (this.attempts >= STREAM_MAX_RETRIES) {
      this.onStatus(this.configStall ? 'HTTP_FALLBACK' : 'DISCONNECTED');
    }
    const exponent = Math.min(this.attempts, 5);
    const delay = Math.min(STREAM_RETRY_MAX_MS, STREAM_RETRY_BASE_MS * Math.pow(2, exponent));
    this.attempts = Math.min(this.attempts + 1, STREAM_MAX_RETRIES);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }
}