// server/utils/fetchWithTimeout.ts
// Bounded fetch for server-side network calls.
//
// Node's built-in fetch (undici) has a multi-minute default socket timeout, so a
// half-open or unresponsive upstream can wedge a caller for minutes. The server
// AutoTrader executor's 3s loop awaits broker REST snapshots with no other await,
// so a single hung call stalls the whole loop (no cycle heartbeat -> STALLED).
// Every server broker/network call should use this bounded wrapper instead.

/** Default bound: comfortably above a normal round-trip, below the 15s stall gate. */
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

export interface FetchWithTimeoutOptions {
  /**
   * Bounded retries on TRANSIENT failure. Use ONLY for idempotent (read-only)
   * requests — never blind-retry an order submission that lacks a stable
   * client_order_id.
   */
  retries?: number;
  /** Base backoff between retries (linear: delay * attempt). */
  retryDelayMs?: number;
}

const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  opts: FetchWithTimeoutOptions = {}
): Promise<Response> {
  const retries = Math.max(0, Math.floor(opts.retries ?? 0));
  const baseDelay = Math.max(0, Math.floor(opts.retryDelayMs ?? 300));
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (attempt < retries && TRANSIENT_STATUS.has(res.status)) {
        // Drain the body so the socket can be reused, then retry with backoff.
        await res.arrayBuffer().catch(() => {});
        await sleep(baseDelay * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(baseDelay * (attempt + 1));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}
