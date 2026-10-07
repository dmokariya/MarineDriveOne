// server/quoteObservationRegistry.ts
// Bounded registry of symbols for which the SERVER itself has served a trusted
// (ALPACA_LIVE) quote. It gives the server an independent observation to
// corroborate a client's "verified" evidence claim (F-15) instead of trusting
// client-supplied provenance fields outright.
//
// DURABILITY (A1 fix): the registry is persisted to the durable store (Firestore
// when configured, JSON mirror otherwise) on a throttled cadence and hydrated at
// boot. Previously it was RAM-only, so a restart made the server forget it had
// seen genuine quotes and silently downgraded real verified trades to
// UNVERIFIED_SHADOW — dropping them from learning with no error. Persistence is
// bounded (size + TTL) and never blocks the request path.

import { saveDurableJson, loadDurableJson, type DurableDocRef } from './durableServerState.js';

const MAX_SYMBOLS = 5000;
const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // covers an intraday session
const PERSIST_INTERVAL_MS = 60_000;

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'trusted_quote_observations',
  fileName: 'trusted_quote_observations.json'
};

const observedAtMs = new Map<string, number>();
let persistenceArmed = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastPersistMs = 0;
let persistInFlight = false;

function pruneExpired(nowMs: number): void {
  for (const [k, t] of observedAtMs) {
    if (!(nowMs - t >= 0) || nowMs - t > DEFAULT_TTL_MS) observedAtMs.delete(k);
  }
}

function schedulePersist(): void {
  if (!persistenceArmed || persistTimer) return;
  const wait = Math.max(0, PERSIST_INTERVAL_MS - (Date.now() - lastPersistMs));
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushQuoteObservationRegistry();
  }, wait);
  persistTimer.unref?.();
}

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
  schedulePersist();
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

/** Persist the current (TTL-pruned) registry. Never throws; never blocks callers. */
export async function flushQuoteObservationRegistry(nowMs: number = Date.now()): Promise<void> {
  if (persistInFlight) return;
  persistInFlight = true;
  try {
    pruneExpired(nowMs);
    lastPersistMs = Date.now();
    await saveDurableJson(REF, { savedAtMs: nowMs, observations: Object.fromEntries(observedAtMs) });
  } catch {
    /* observability only; a failure must never affect trading or evidence */
  } finally {
    persistInFlight = false;
  }
}

/** Restore the registry from the durable store at boot. Returns the count restored. */
export async function hydrateQuoteObservationRegistry(nowMs: number = Date.now()): Promise<number> {
  persistenceArmed = true;
  try {
    const doc = await loadDurableJson<{ observations?: Record<string, number> }>(REF);
    const obs = doc?.observations;
    if (!obs || typeof obs !== 'object') return 0;
    let restored = 0;
    for (const [k, v] of Object.entries(obs)) {
      if (typeof v === 'number' && nowMs - v >= 0 && nowMs - v <= DEFAULT_TTL_MS) {
        observedAtMs.set(k, v);
        restored += 1;
      }
    }
    return restored;
  } catch {
    return 0;
  }
}

export function resetQuoteObservationRegistryForTests(): void {
  observedAtMs.clear();
  persistenceArmed = false;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  lastPersistMs = 0;
}
