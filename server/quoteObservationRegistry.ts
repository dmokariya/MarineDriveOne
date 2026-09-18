// server/quoteObservationRegistry.ts
// Bounded, in-memory registry of symbols for which the SERVER itself has served
// a trusted (ALPACA_LIVE) quote. It gives the server an independent observation
// to corroborate a client's "verified" evidence claim (F-15) instead of trusting
// client-supplied provenance fields outright.
//
// Bounded by size + TTL. Never persisted (observability only).

const MAX_SYMBOLS = 5000;
const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // covers an intraday session

const observedAtMs = new Map<string, number>();

export function recordTrustedQuoteObservation(symbol: string, nowMs: number = Date.now()): void {
  const key = String(symbol || '').trim().toUpperCase();
  if (!key) return;
  observedAtMs.set(key, nowMs);
  if (observedAtMs.size > MAX_SYMBOLS) {
    // Drop the oldest entries to stay bounded.
    const overflow = observedAtMs.size - MAX_SYMBOLS;
    let removed = 0;
    for (const k of observedAtMs.keys()) {
      observedAtMs.delete(k);
      if (++removed >= overflow) break;
    }
  }
}

export function hasRecentTrustedQuoteObservation(
  symbol: string,
  nowMs: number = Date.now(),
  ttlMs: number = DEFAULT_TTL_MS
): boolean {
  const t = observedAtMs.get(String(symbol || '').trim().toUpperCase());
  return typeof t === 'number' && nowMs - t >= 0 && nowMs - t <= ttlMs;
}

export function getQuoteObservationCount(): number {
  return observedAtMs.size;
}

export function resetQuoteObservationRegistryForTests(): void {
  observedAtMs.clear();
}
