// src/utils/kiteTickerManager.ts
// Kite WebSocket / Ticker Subscription Optimizer & Heartbeat Latency Guard
// Subscribes dynamically to ATM ± 2 strikes to minimize websocket bandwidth & latency.

import { calculateDynamicAtmStrike, buildOptionTradingSymbol, getNearestWeeklyExpiry } from './optionEngine';
import type { MarketDataTransportStatus, MarketDataHealth } from './marketDataTransport';
import { transportLabel as _transportLabel } from './marketDataTransport';

export type WebSocketConnectionStatus = MarketDataTransportStatus;
export type TickerHealthState = MarketDataHealth;
// Re-export for backwards compat; new code should import from marketDataTransport.
export type { MarketDataTransportStatus, MarketDataHealth } from './marketDataTransport';

export interface KiteStreamTick {
  instrumentToken: number;
  lastPrice: number;
  volume: number;
  oi: number;
  timestampMs: number;
  depth?: {
    buy: Array<{ quantity: number; price: number; orders: number }>;
    sell: Array<{ quantity: number; price: number; orders: number }>;
  };
}

const priceDivisor = (instrumentToken: number) => {
  const segment = instrumentToken & 0xff;
  if (segment === 3) return 10_000_000; // CDS
  if (segment === 6) return 10_000; // BCD
  return 100;
};

/** Parses Zerodha Kite v3 binary quote frames. Full packets include five-level depth and OI. */
export function parseKiteBinaryFrame(buffer: ArrayBuffer, receivedAtMs: number = Date.now()): KiteStreamTick[] {
  if (buffer.byteLength <= 2) return [];
  const view = new DataView(buffer);
  const packetCount = view.getUint16(0);
  const ticks: KiteStreamTick[] = [];
  let offset = 2;

  for (let packetIndex = 0; packetIndex < packetCount && offset + 2 <= view.byteLength; packetIndex++) {
    const packetLength = view.getUint16(offset);
    offset += 2;
    if (packetLength < 8 || offset + packetLength > view.byteLength) break;

    const token = view.getUint32(offset);
    const divisor = priceDivisor(token);
    const tick: KiteStreamTick = {
      instrumentToken: token,
      lastPrice: view.getInt32(offset + 4) / divisor,
      volume: packetLength >= 44 ? view.getUint32(offset + 16) : 0,
      oi: packetLength >= 60 ? view.getUint32(offset + 48) : 0,
      timestampMs: packetLength >= 64 && view.getUint32(offset + 60) > 0
        ? view.getUint32(offset + 60) * 1000
        : receivedAtMs
    };

    if (packetLength === 184) {
      const buy: Array<{ quantity: number; price: number; orders: number }> = [];
      const sell: Array<{ quantity: number; price: number; orders: number }> = [];
      for (let depthIndex = 0; depthIndex < 10; depthIndex++) {
        const depthOffset = offset + 64 + depthIndex * 12;
        const level = {
          quantity: view.getUint32(depthOffset),
          price: view.getInt32(depthOffset + 4) / divisor,
          orders: view.getUint16(depthOffset + 8)
        };
        (depthIndex < 5 ? buy : sell).push(level);
      }
      tick.depth = { buy, sell };
    }

    ticks.push(tick);
    offset += packetLength;
  }
  return ticks;
}

export interface KiteWebSocketClientOptions {
  apiKey: string;
  accessToken: string;
  onTicks: (ticks: KiteStreamTick[]) => void;
  onHealth: (state: TickerHealthState) => void;
}

/** One bounded browser connection with batched tick delivery and HTTP-compatible fallback health. */
export class KiteWebSocketClient {
  private socket: WebSocket | null = null;
  private tokens = new Set<number>();
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private pendingTicks = new Map<number, KiteStreamTick>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private readonly heartbeat = new KiteTickerHeartbeatGuard();

  constructor(private readonly options: KiteWebSocketClientOptions) {}

  connect(tokens: number[]): void {
    this.tokens = new Set(tokens.filter(token => Number.isInteger(token) && token > 0).slice(0, 200));
    if (!this.options.apiKey || !this.options.accessToken || this.tokens.size === 0 || typeof WebSocket === 'undefined') return;
    this.stopped = false;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.subscribe();
      return;
    }
    if (this.socket?.readyState === WebSocket.CONNECTING) return;

    const url = `wss://ws.kite.trade?api_key=${encodeURIComponent(this.options.apiKey)}&access_token=${encodeURIComponent(this.options.accessToken)}`;
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.heartbeat.recordPong();
      this.subscribe();
      if (this.healthTimer) clearInterval(this.healthTimer);
      this.healthTimer = setInterval(() => this.emitHealth(), 3_000);
      this.emitHealth();
    };
    socket.onmessage = (event) => {
      this.heartbeat.recordPong();
      if (event.data instanceof ArrayBuffer) {
        for (const tick of parseKiteBinaryFrame(event.data)) this.pendingTicks.set(tick.instrumentToken, tick);
        this.scheduleFlush();
      }
      this.emitHealth();
    };
    socket.onerror = () => this.emitHealth();
    socket.onclose = () => {
      if (this.healthTimer) clearInterval(this.healthTimer);
      this.healthTimer = null;
      this.socket = null;
      this.emitHealth();
      this.scheduleReconnect();
    };
  }

  updateSubscriptions(tokens: number[]): void {
    const next = new Set(tokens.filter(token => Number.isInteger(token) && token > 0).slice(0, 200));
    const removed = [...this.tokens].filter(token => !next.has(token));
    this.tokens = next;
    if (this.socket?.readyState !== WebSocket.OPEN) return this.connect([...next]);
    if (removed.length) this.socket.send(JSON.stringify({ a: 'unsubscribe', v: removed }));
    this.subscribe();
  }

  disconnect(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
    this.socket?.close();
    this.socket = null;
  }

  private subscribe(): void {
    if (this.socket?.readyState !== WebSocket.OPEN || this.tokens.size === 0) return;
    const tokens = [...this.tokens];
    this.socket.send(JSON.stringify({ a: 'subscribe', v: tokens }));
    this.socket.send(JSON.stringify({ a: 'mode', v: ['full', tokens] }));
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const ticks = [...this.pendingTicks.values()];
      this.pendingTicks.clear();
      if (ticks.length) this.options.onTicks(ticks);
    }, 250);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectAttempt >= 5 || this.reconnectTimer) return;
    const delayMs = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect([...this.tokens]);
    }, delayMs);
  }

  private emitHealth(): void {
    const base = this.heartbeat.getHealthState(this.tokens.size);
    const connected = this.socket?.readyState === WebSocket.OPEN;
    const finalStatus = connected ? base.status : 'DISCONNECTED';
    let connectionStatus: WebSocketConnectionStatus = 'DISCONNECTED';
    if (connected) {
      connectionStatus = base.status === 'HEALTHY' ? 'WS_CONNECTED' : 'WS_DEGRADED';
    } else if (this.tokens.size > 0 && !this.stopped) {
      connectionStatus = 'HTTP_FALLBACK';
    }
    this.options.onHealth({
      ...base,
      status: finalStatus,
      connectionStatus
    });
  }
}

/**
 * Derives the active ATM ± N strikes list for Kite Ticker subscription batching.
 * Filters out far OTM illiquid contracts to conserve bandwidth and avoid rate limit blocks.
 */
export function getOptimizedAtmStrikeSubscriptions(
  underlyings: ('NIFTY' | 'BANKNIFTY' | 'FINNIFTY' | 'SENSEX')[],
  spotPrices: Record<string, number>,
  strikesPerSide: number = 2
): string[] {
  const symbols: string[] = [];

  for (const underlying of underlyings) {
    const spot = spotPrices[underlying] || 0;
    if (spot <= 0) continue;

    const { atmStrike, stepSize } = calculateDynamicAtmStrike(underlying, spot);
    const expiry = getNearestWeeklyExpiry(underlying);

    // ATM
    symbols.push(buildOptionTradingSymbol(underlying, atmStrike, 'CE', expiry));
    symbols.push(buildOptionTradingSymbol(underlying, atmStrike, 'PE', expiry));

    // OTM / ITM Wings (± strikesPerSide)
    for (let i = 1; i <= strikesPerSide; i++) {
      const strikeUp = atmStrike + (i * stepSize);
      const strikeDown = atmStrike - (i * stepSize);

      symbols.push(buildOptionTradingSymbol(underlying, strikeUp, 'CE', expiry));
      symbols.push(buildOptionTradingSymbol(underlying, strikeUp, 'PE', expiry));
      symbols.push(buildOptionTradingSymbol(underlying, strikeDown, 'CE', expiry));
      symbols.push(buildOptionTradingSymbol(underlying, strikeDown, 'PE', expiry));
    }
  }

  // Deduplicate
  return Array.from(new Set(symbols));
}

/**
 * Creates a client-side Kite ticker heartbeat tracker.
 */
export class KiteTickerHeartbeatGuard {
  private lastPingSentMs: number = 0;
  private lastPongReceivedMs: number = Date.now();
  private latencyMs: number = 15; // Initial nominal latency
  private missedBeats: number = 0;
  private maxAllowedSilentMs: number = 6000; // 6s timeout before degraded

  public recordPing(): void {
    this.lastPingSentMs = Date.now();
  }

  public recordPong(): void {
    const now = Date.now();
    this.lastPongReceivedMs = now;
    if (this.lastPingSentMs > 0) {
      this.latencyMs = Math.max(1, now - this.lastPingSentMs);
    }
    this.missedBeats = 0;
  }

  public getHealthState(activeSubscriptionsCount: number = 0): TickerHealthState {
    const now = Date.now();
    const silentDurationMs = now - this.lastPongReceivedMs;

    let status: 'HEALTHY' | 'DEGRADED' | 'DISCONNECTED' = 'HEALTHY';
    if (silentDurationMs > (this.maxAllowedSilentMs * 2)) {
      status = 'DISCONNECTED';
      this.missedBeats = Math.floor(silentDurationMs / this.maxAllowedSilentMs);
    } else if (silentDurationMs > this.maxAllowedSilentMs || this.latencyMs > 400) {
      status = 'DEGRADED';
      this.missedBeats = 1;
    }

    return {
      status,
      transport: status === 'HEALTHY' ? 'WS_CONNECTED' : status === 'DEGRADED' ? 'WS_DEGRADED' : 'DISCONNECTED',
      connectionStatus: status === 'HEALTHY' ? 'WS_CONNECTED' : status === 'DEGRADED' ? 'WS_DEGRADED' : 'DISCONNECTED',
      latencyMs: this.latencyMs,
      lastHeartbeatMs: this.lastPongReceivedMs,
      missedBeats: this.missedBeats,
      activeSubscriptionsCount
    };
  }
}
