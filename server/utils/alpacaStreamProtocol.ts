// server/utils/alpacaStreamProtocol.ts
// Pure Alpaca stream protocol logic (GG-MD-WS-002). Kept free of transport/lifecycle
// state so every frame class is unit-testable without sockets: frame parsing (incl.
// real ['T':...] array batches), auth/subscription-ack classification, monotonic
// ordering, bid/ask quality, and bounded pending-flush semantics.

export const STREAM_SSE_HEARTBEAT_MS = 25_000;
export const PENDING_BATCH_CAP = 512;

export interface AlpacaStreamMessage {
  T: string;
  [key: string]: unknown;
}

export type AlpacaStreamPhase = 'CLOSED' | 'AUTH_SENT' | 'STREAMING' | 'DEGRADED';

export type AlpacaStreamAckKind = 'AUTH_OK' | 'SUBSCRIBED' | 'SUB_PARTIAL' | 'ERROR' | 'KEEPALIVE' | 'DATA';

/**
 * Parse a raw upstream frame. Alpaca multiplexes: a single object OR an array of
 * message objects (the real wire format is arrays). Tolerates garbage/fragment
 * frames. A frame is only recognized when every element carries a string `T`.
 */
export function parseStreamMessages(raw: string): AlpacaStreamMessage[] {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return [];
  }
  const isMsg = (m: unknown): m is AlpacaStreamMessage =>
    Boolean(m && typeof m === 'object' && typeof (m as AlpacaStreamMessage).T === 'string');
  if (Array.isArray(obj)) return (obj as unknown[]).filter(isMsg);
  if (isMsg(obj)) return [obj as AlpacaStreamMessage];
  return [];
}

/** Backwards-compatible single-message reader (first frame, else null). */
export function parseStreamMessage(raw: string): AlpacaStreamMessage | null {
  const frames = parseStreamMessages(raw);
  return frames.length > 0 ? frames[0] : null;
}

/** Classify an inbound frame against the current needs (pure, side-effect free). */
export function classifyStreamAck(
  msg: AlpacaStreamMessage,
  desired: Iterable<string>
): AlpacaStreamAckKind {
  switch (msg.T) {
    case 'success':
      return 'AUTH_OK';
    case 'subscription':
      return computeSubscriptionAck(msg, desired).streamable ? 'SUBSCRIBED' : 'SUB_PARTIAL';
    case 'error':
      return 'ERROR';
    case 't':
    case 'q':
      return 'DATA';
    default:
      return 'KEEPALIVE';
  }
}

/** Map an error frame code into a stable class for the hub's retry policy. */
export function classifyStreamError(msg: AlpacaStreamMessage): { kind: 'CREDENTIALS' | 'LIMIT_COOLDOWN' | 'PROTOCOL'; code: number | null } {
  const code = typeof msg.code === 'number' && Number.isFinite(msg.code) ? msg.code : null;
  if (code === 401 || code === 402 || code === 403) return { kind: 'CREDENTIALS', code };
  if (code === 406 || code === 409 || code === 429) return { kind: 'LIMIT_COOLDOWN', code };
  return { kind: 'PROTOCOL', code };
}

/**
 * Subscription ack vs requested symbols. Alpaca echoes the subscribed lists in a
 * `subscription` frame; STREAMING requires at least one requested symbol acked.
 */
export function computeSubscriptionAck(
  msg: AlpacaStreamMessage,
  requested: Iterable<string>
): { acked: string[]; missing: string[]; streamable: boolean } {
  const want = new Set(Array.from(requested).map((s) => s.toUpperCase().trim()).filter(Boolean));
  const have = new Set<string>();
  for (const src of [msg.trades, msg.quotes]) {
    if (!Array.isArray(src)) continue;
    for (const s of src) {
      const up = String(s).toUpperCase().trim();
      if (up && want.has(up)) have.add(up);
    }
  }
  const acked = Array.from(have);
  const missing = Array.from(want).filter((s) => !have.has(s));
  return { acked, missing, streamable: acked.length > 0 };
}

/**
 * Out-of-order rejection. The per-symbol cache tracks SEPARATE monotonic markers
 * for trades and quotes; incoming data older than or equal to the cached marker is
 * dropped (deterministic — never a stale replay being relabeled as fresh).
 */
export function isNewerStreamData(cachedMs: number | null, incomingMs: number | null): boolean {
  if (cachedMs === null || incomingMs === null) return true;
  return incomingMs > cachedMs;
}

/**
 * Bid/ask quality gate. A single-sided or crossed quote must never be trusted
 * evidence: both sides positive, finite, and ask >= bid.
 */
export function isUsableBidAsk(bid: unknown, ask: unknown): boolean {
  const b = typeof bid === 'number' && Number.isFinite(bid) && (bid as number) > 0;
  const a = typeof ask === 'number' && Number.isFinite(ask) && (ask as number) > 0;
  if (!b || !a) return false;
  return (ask as number) >= (bid as number);
}

/**
 * Liveness/stall decision for a STREAMING hub (GG-MD-WS-002 liveness honesty).
 * Distinguishes three cases so a "connected" badge can never outlive real data:
 *   - not STREAMING: never stalled (handshake in progress is not a stall).
 *   - STREAMING but no data has ever arrived: stalled once the grace window since
 *     the subscription ack elapses. A subscription that never yields a tick is a
 *     stall, not a healthy connection.
 *   - STREAMING with data seen: stalled when the newest trade/quote is older than
 *     `dataStallMs`, or when NOTHING inbound (not even keep-alive) has arrived for
 *     twice that window (half-open TCP).
 */
export function isStreamStalled(input: {
  phase: string;
  sawDataSinceConnect: boolean;
  streamingSinceMs: number;
  lastDataAtMs: number;
  lastInboundMs: number;
  nowMs: number;
  dataStallMs: number;
}): boolean {
  const { phase, sawDataSinceConnect, streamingSinceMs, lastDataAtMs, lastInboundMs, nowMs, dataStallMs } = input;
  if (phase !== 'STREAMING') return false;
  if (!sawDataSinceConnect) {
    return streamingSinceMs > 0 && nowMs - streamingSinceMs > dataStallMs;
  }
  if (lastDataAtMs > 0 && nowMs - lastDataAtMs > dataStallMs) return true;
  return lastInboundMs > 0 && nowMs - lastInboundMs > dataStallMs * 2;
}

/**
 * Bounded flush of the per-symbol pending map: coalescing (latest write per symbol
 * wins) plus an explicit size cap so a burst can never grow memory without bound.
 * Returns the flushed batch and a NEW map holding the leftover entries.
 */
export function flushPendingBounded<T>(
  pending: Map<string, T>,
  cap: number
): { batch: T[]; rest: Map<string, T> } {
  const rest = new Map(pending);
  const batch: T[] = [];
  for (const [symbol, quote] of rest) {
    if (batch.length >= cap) break;
    batch.push(quote);
    rest.delete(symbol);
  }
  return { batch, rest };
}

/**
 * Shared server trust gate for BOTH HTTP snapshot (`mapSnapshot`) and stream
 * (`mapStreamQuote`). INDICATIVE quotes (option without OPRA entitlement) can
 * **never** be trusted evidence on any transport — the same rule applies to
 * both paths. Trust requires: TRADE provenance, fresh (non-stale), positive
 * lastPrice, usable bid/ask cross (ask ≥ bid, both finite & positive),
 * non-null timestamp, and non-INDICATIVE feed provenance.
 */
export function isQuoteTrusted(params: {
  provenance: 'TRADE' | 'QUOTE_MID_FALLBACK' | 'UNAVAILABLE';
  isStale: boolean;
  lastPrice: number;
  bid: number | null;
  ask: number | null;
  timestampMs: number | null;
  feedProvenance: 'IEX' | 'SIP' | 'OPRA' | 'INDICATIVE';
}): boolean {
  const { provenance, isStale, lastPrice, bid, ask, timestampMs, feedProvenance } = params;
  if (provenance !== 'TRADE') return false;
  if (isStale) return false;
  if (lastPrice <= 0) return false;
  if (bid === null || ask === null) return false;
  if (!Number.isFinite(bid) || !Number.isFinite(ask)) return false;
  if (bid <= 0 || ask <= 0) return false;
  if (ask < bid) return false;
  if (timestampMs === null) return false;
  if (feedProvenance === 'INDICATIVE') return false;
  return true;
}