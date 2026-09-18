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
  return {
    symbol,
    direction,
    quantity: Math.floor(quantity),
    stopLossPrice: Number.isFinite(stop) && stop > 0 ? stop : null,
    targetPrice: Number.isFinite(target) && target > 0 ? target : null,
    orderId: typeof r.orderId === 'string' ? r.orderId : null,
    openedAtMs: Number.isFinite(Number(r.openedAtMs)) ? Number(r.openedAtMs) : Date.now()
  };
}

/** Replace the stored LIVE-position set (browser-authoritative snapshot). */
export async function saveLivePositions(rawPositions: unknown): Promise<number> {
  const list = Array.isArray(rawPositions)
    ? rawPositions.map(sanitize).filter((p): p is LivePositionMeta => p !== null).slice(0, MAX_POSITIONS)
    : [];
  await saveDurableJson(REF, { positions: list, updatedAtMs: Date.now() });
  return list.length;
}

export async function loadLivePositions(): Promise<LivePositionMeta[]> {
  const parsed = await loadDurableJson<{ positions?: LivePositionMeta[] }>(REF);
  return Array.isArray(parsed?.positions) ? parsed!.positions!.slice(0, MAX_POSITIONS) : [];
}
