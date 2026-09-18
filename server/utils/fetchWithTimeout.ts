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

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
