// server/livePositionStore.ts
// Server-side durable metadata for LIVE positions, pushed by the browser.
//
// Purpose (F-08 prerequisite): the server can only evaluate/exit a LIVE position
// if it knows its symbol, direction, quantity and protective levels. This store
// persists that metadata through the durable backend so a future server-side
// LIVE exit monitor has authoritative inputs even when no browser is attached.
// Observability only today — it never places orders by itself.

import { saveDurableJson, loadDurableJson, type DurableDocRef } from './durableServerState.js';

export interface LivePositionMeta {
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  stopLossPrice: number | null;
  targetPrice: number | null;
  orderId: string | null;
  openedAtMs: number;
  /**
   * Who owns this management metadata. `SERVER` rows were written by the server
   * LIVE entry path (S3) and are the reason existing exposure stays manageable
   * with no browser attached. They are never erased by a browser snapshot push.
   */
  origin?: 'SERVER' | 'BROWSER';
  /**
   * Broker-position ownership. Only MD rows may be protected or exited by this
   * desk. EXTERNAL (shared Alpaca account / manual) rows are display-only.
   * Fail closed on missing/unknown ownership.
   */
  ownership?: 'MD' | 'EXTERNAL';
}

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'live_position_metadata',
  fileName: 'live_position_metadata.json'
};

const MAX_POSITIONS = 200;

function sanitize(raw: unknown): LivePositionMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const symbol = String(r.symbol || '').trim().toUpperCase();
  const quantity = Number(r.quantity);
  if (!symbol || !Number.isFinite(quantity) || quantity <= 0) return null;
  const direction = String(r.direction || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  const stop = Number(r.stopLossPrice);
  const target = Number(r.targetPrice);
  const origin = r.origin === 'SERVER' ? 'SERVER' : 'BROWSER';
  return {
    symbol,
    direction,
    quantity: Math.floor(quantity),
    stopLossPrice: Number.isFinite(stop) && stop > 0 ? stop : null,
    targetPrice: Number.isFinite(target) && target > 0 ? target : null,
    orderId: typeof r.orderId === 'string' ? r.orderId : null,
    openedAtMs: Number.isFinite(Number(r.openedAtMs)) ? Number(r.openedAtMs) : Date.now(),
    origin,
    // Server-owned metadata is by construction opened by this app. Browser rows
    // must prove ownership explicitly; unknown is never treated as ours.
    ownership: r.ownership === 'MD' || origin === 'SERVER' ? 'MD' : 'EXTERNAL'
  };
}

/** Replace the browser-pushed LIVE-position set. Server-owned rows are preserved. */
export async function saveLivePositions(rawPositions: unknown): Promise<number> {
  const parsed = Array.isArray(rawPositions)
    ? rawPositions.map(sanitize).filter((p): p is LivePositionMeta => p !== null).slice(0, MAX_POSITIONS)
    : [];
  // Only positions provably opened by this app may be managed/learning inputs.
  // EXTERNAL rows stay in the broker/book for display but never enter this
  // server-owned management metadata.
  const incoming = parsed.filter((p) => p.ownership === 'MD');
  // The browser is an OBSERVER, not canonical truth. A browser refresh/reconnect
  // must never erase the server's own management metadata for a LIVE position
  // (Part C: no valid position disappears because of browser state).
  const existing = await loadLivePositions();
  // A browser row may not even REPLACE a server-owned row for the same symbol:
  // doing so would hand a browser snapshot control over the stop/target the
  // server manages the real exposure with. Server ownership is not transferable
  // by a client push — only the server (upsert/remove) can change a SERVER row.
  const serverOwned = existing.filter((p) => p.origin === 'SERVER');
  const serverOwnedSymbols = new Set(serverOwned.map((p) => p.symbol));
  const accepted = incoming.filter((p) => !serverOwnedSymbols.has(p.symbol));
  const merged = [...accepted, ...serverOwned].slice(0, MAX_POSITIONS);
  await saveDurableJson(REF, { positions: merged, updatedAtMs: Date.now() });
  return merged.length;
}

/**
 * Server-authoritative upsert (S3). Adds or replaces ONE row without depending on
 * any browser snapshot, so an S3-submitted LIVE entry becomes manageable by the
 * server management path even with no browser ever connected.
 */
export async function upsertLivePositionMeta(meta: LivePositionMeta): Promise<LivePositionMeta> {
  const row: LivePositionMeta = {
    ...sanitize({ ...meta, origin: 'SERVER', ownership: 'MD' })!,
    origin: 'SERVER',
    ownership: 'MD'
  };
  const existing = await loadLivePositions();
  const next = [row, ...existing.filter((p) => p.symbol !== row.symbol)].slice(0, MAX_POSITIONS);
  await saveDurableJson(REF, { positions: next, updatedAtMs: Date.now() });
  return row;
}

/** Remove one symbol's management metadata (broker already flat). */
export async function removeLivePositionMeta(symbol: string): Promise<boolean> {
  const up = String(symbol || '').toUpperCase();
  const existing = await loadLivePositions();
  const next = existing.filter((p) => p.symbol !== up);
  if (next.length === existing.length) return false;
  await saveDurableJson(REF, { positions: next, updatedAtMs: Date.now() });
  return true;
}

export async function loadLivePositions(): Promise<LivePositionMeta[]> {
  const parsed = await loadDurableJson<{ positions?: LivePositionMeta[] }>(REF);
  if (!Array.isArray(parsed?.positions)) return [];
  // Normalize legacy rows: server-written rows are ours; browser rows without
  // an explicit MD proof are EXTERNAL. Management callers still check ownership
  // explicitly, so this is defense in depth, not the only gate.
  return parsed.positions.slice(0, MAX_POSITIONS).map((p) => {
    const origin = p.origin === 'SERVER' ? 'SERVER' : 'BROWSER';
    return {
      ...p,
      origin,
      ownership: p.ownership === 'MD' || origin === 'SERVER' ? 'MD' : 'EXTERNAL'
    };
  });
}
