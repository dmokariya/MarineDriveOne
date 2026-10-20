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
  /**
   * Hard cap on TOTAL elapsed time across all attempts (including backoff).
   * Without it, `retries × timeoutMs` can exceed the AutoTrader 15s stall gate
   * (e.g. 2 retries × 10s ≈ 31s), so a transient broker hiccup could freeze the
   * 3s executor loop and trip `CYCLE_STALLED`. Set this on every retried read so
   * the worst case stays well below the gate. Ignored when retries=0.
   */
  maxTotalMs?: number;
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
  const maxTotalMs = Math.max(0, Math.floor(opts.maxTotalMs ?? 0));
  const deadline = maxTotalMs > 0 ? Date.now() + maxTotalMs : Infinity;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      // Total budget exhausted before this attempt: fail closed with the last
      // observed error rather than starting another (possibly long) request.
      throw lastError ?? new Error(`fetchWithTimeout budget of ${maxTotalMs}ms exhausted`);
    }
    const attemptTimeout = Number.isFinite(remaining) ? Math.min(timeoutMs, remaining) : timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptTimeout);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (attempt < retries && TRANSIENT_STATUS.has(res.status)) {
        // Drain the body so the socket can be reused. Honor Retry-After on 429/503
        // when present; otherwise use the bounded linear backoff. The total budget
        // still caps the wait so a large Retry-After cannot freeze the cycle.
        const retryAfterSec = Number(res.headers.get('retry-after'));
        const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 0;
        await res.arrayBuffer().catch(() => {});
        const backoffMs = retryAfterMs > 0 ? retryAfterMs : baseDelay * (attempt + 1);
        await sleep(Math.min(backoffMs, Math.max(0, deadline - Date.now())));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(Math.min(baseDelay * (attempt + 1), Math.max(0, deadline - Date.now())));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}
