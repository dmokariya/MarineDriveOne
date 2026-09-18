// server/orderPlacementGuard.ts
// Defense-in-depth for the SHADOW/LIVE order boundary (GG-MD-EXEC-06).
//
// SHADOW simulates entirely in-app against live data and must NEVER call the
// broker. The server order route therefore requires an explicit
// `tradingMode: 'LIVE'` intent tag and rejects everything else. This module
// holds the bounded, in-memory counters surfaced to the operator console so a
// violation is visible instead of silent.

export interface ShadowOrderRejection {
  symbol: string;
  atMs: number;
}

let shadowRejections = 0;
let lastShadowRejection: ShadowOrderRejection | null = null;

/** Record an order attempt that lacked a LIVE intent tag (SHADOW/untagged). */
export function recordShadowOrderRejection(symbol: string, nowMs: number = Date.now()): void {
  shadowRejections += 1;
  lastShadowRejection = { symbol: String(symbol || '').slice(0, 32), atMs: nowMs };
}

export function getShadowOrderRejectionCount(): number {
  return shadowRejections;
}

export function getLastShadowOrderRejection(): ShadowOrderRejection | null {
  return lastShadowRejection;
}

/** Test-only reset. */
export function resetOrderPlacementGuardForTests(): void {
  shadowRejections = 0;
  lastShadowRejection = null;
}
