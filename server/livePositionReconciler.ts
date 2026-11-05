// server/livePositionReconciler.ts
// S2: canonical SERVER reconciliation of LIVE positions/orders from Alpaca.
//
// Goal: Alpaca → server reconciliation → canonical server LIVE state → UI.
// The browser must not be the canonical owner of LIVE positions. This module
// fetches broker truth, maps it deterministically into canonical app state, and
// persists it durably so positions survive a browser close/refresh and a server
// restart. It NEVER places orders — it is reconciliation/observation only; S3
// owns autonomous LIVE entry and S4 owns LIVE protection/exit.
//
// INVARIANTS
//   - Broker is truth for OPEN positions. An unchanged broker position is always
//     accepted regardless of how old the local durable snapshot is (age must never
//     erase a valid open broker position).
//   - A position absent from the broker is closed by reconciliation (recorded, no
//     fabricated exit price) and is never resurrected from stale local state.
//   - Reconciling twice with the same broker data is idempotent.
//   - A fetch/credential failure preserves the previous canonical book rather than
//     wiping it (unreachable ≠ absent).
//   - Broker positions with no local tracking metadata are surfaced explicitly as
//     `unmanaged`.
//   - A book is `verified` only after at least one successful broker reconcile.
//     A cold, never-reconciled book is NOT authority to erase LIVE positions: an
//     empty book can mean "flat" or "we have never looked".
//   - `unmanaged` is the CURRENT exception set, not an accumulation of history.

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import type { ActivePosition, TradeOrder } from '../src/types.js';
import { mapAlpacaPosition, mapAlpacaOrder } from '../src/utils/alpacaReconciliation.js';
import { classifyBrokerOwnership } from '../src/utils/positionBook.js';
import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'live_book',
  fileName: 'marinedrive_live_book.json'
};

const MAX_ORDERS = 100;
const MAX_CLOSED = 200;
const MAX_UNMANAGED = 100;

export interface LiveBrokerSnapshot {
  positions: any[];
  orders: any[];
  isPaper: boolean;
}

export interface LiveReconciledClose {
  id: string;
  symbol: string;
  closedAtMs: number;
  reason: string;
  /** Provenance at close time; EXTERNAL closes are audit-only, never learning. */
  ownership?: 'MD' | 'EXTERNAL';
}

export interface LiveUnmanagedPosition {
  symbol: string;
  direction: string;
  quantity: number;
  reason: string;
  ownership?: 'MD' | 'EXTERNAL';
}

export interface LiveBookDoc {
  version: 1;
  updatedAtMs: number;
  lastReconcileAtMs: number;
  lastReconcileError: string | null;
  reconcileCount: number;
  /** True only after a successful broker reconcile; an unverified book is not authority. */
  verified: boolean;
  verifiedAtMs: number;
  isPaper: boolean;
  /** Canonical OPEN LIVE positions (broker truth). */
  positions: ActivePosition[];
  /** Recent broker orders (bounded). */
  orders: TradeOrder[];
  /** Positions the broker no longer reports (audit; never resurrected). */
  closedByReconciliation: LiveReconciledClose[];
  /** Broker positions present with no local tracking metadata (CURRENT exceptions only). */
  unmanaged: LiveUnmanagedPosition[];
}

export function emptyLiveBook(): LiveBookDoc {
  return {
    version: 1, updatedAtMs: 0, lastReconcileAtMs: 0, lastReconcileError: null,
    reconcileCount: 0, verified: false, verifiedAtMs: 0, isPaper: true, positions: [], orders: [],
    closedByReconciliation: [], unmanaged: []
  };
}

let cache: LiveBookDoc | null = null;
let loopHandle: ReturnType<typeof setInterval> | null = null;

export function getCachedLiveBook(): LiveBookDoc | null {
  return cache;
}

export async function loadLiveBook(): Promise<LiveBookDoc> {
  const parsed = await loadDurableJson<Partial<LiveBookDoc>>(REF);
  if (!parsed || typeof parsed !== 'object') {
    cache = emptyLiveBook();
    return cache;
  }
  cache = {
    version: 1,
    updatedAtMs: Number(parsed.updatedAtMs) || 0,
    lastReconcileAtMs: Number(parsed.lastReconcileAtMs) || 0,
    lastReconcileError: typeof parsed.lastReconcileError === 'string' ? parsed.lastReconcileError : null,
    reconcileCount: Number(parsed.reconcileCount) || 0,
    verified: parsed.verified !== false && (Number(parsed.reconcileCount) || 0) > 0,
    verifiedAtMs: Number(parsed.verifiedAtMs) || 0,
    isPaper: parsed.isPaper !== false,
    positions: Array.isArray(parsed.positions) ? parsed.positions : [],
    orders: Array.isArray(parsed.orders) ? parsed.orders.slice(0, MAX_ORDERS) : [],
    closedByReconciliation: Array.isArray(parsed.closedByReconciliation) ? parsed.closedByReconciliation.slice(-MAX_CLOSED) : [],
    unmanaged: Array.isArray(parsed.unmanaged) ? parsed.unmanaged.slice(-MAX_UNMANAGED) : []
  };
  return cache;
}

export async function saveLiveBook(doc: LiveBookDoc, forceFirestore = false): Promise<boolean> {
  cache = doc;
  return saveDurableJson(REF, doc, { forceFirestore, minIntervalMs: forceFirestore ? 0 : 30_000 });
}

function structuralSignature(book: LiveBookDoc): string {
  const pos = book.positions.map((p) => `${p.id}:${p.quantity}:${p.direction}`).sort().join('|');
  const ord = book.orders.map((o) => `${o.id}:${o.status}`).sort().join('|');
  return `${pos}#${ord}#${book.closedByReconciliation.length}#${book.unmanaged.length}`;
}

export interface ReconcileResult {
  book: LiveBookDoc;
  structural: boolean;
  opened: string[];
  closed: LiveReconciledClose[];
  unmanaged: LiveUnmanagedPosition[];
}

/**
 * Pure-ish reconciliation of one broker snapshot into the canonical book.
 * Deterministic and idempotent for a given (prev, snapshot, nowMs).
 */
export function reconcileLiveBookSnapshot(prev: LiveBookDoc, snapshot: LiveBrokerSnapshot, nowMs: number): ReconcileResult {
  const mapped = classifyBrokerOwnership(
    snapshot.positions
      .map((p) => mapAlpacaPosition(p as Record<string, unknown>, snapshot.isPaper ? 'PAPER' : 'LIVE'))
      .filter((p): p is ActivePosition => p !== null),
    snapshot.orders,
    prev.positions
  );
  const byId = new Map(mapped.map((p) => [p.id, p]));

  const priorIds = new Set(prev.positions.map((p) => p.id));
  const opened: string[] = [];
  for (const id of byId.keys()) if (!priorIds.has(id)) opened.push(id);

  // Close positions the broker no longer reports (broker truth; no fabricated price).
  const closed: LiveReconciledClose[] = [];
  for (const before of prev.positions) {
    if (byId.has(before.id)) continue;
    closed.push({
      id: before.id,
      symbol: before.symbol,
      closedAtMs: nowMs,
      reason: 'BROKER_FLAT_RECONCILED',
      ownership: before.ownership ?? 'EXTERNAL'
    });
  }

  // Unmanaged: broker positions that were not tracked in the prior book. This is
  // the CURRENT exception set only — a position that becomes tracked, or a
  // position the broker closes, must stop being reported as an exception.
  const unmanaged: LiveUnmanagedPosition[] = opened.length > 0
    ? mapped
      .filter((p) => !priorIds.has(p.id))
      .map((p) => ({
        symbol: p.symbol,
        direction: p.direction,
        quantity: p.quantity,
        reason: 'BROKER_POSITION_WITHOUT_LOCAL_TRACKING',
        ownership: p.ownership ?? 'EXTERNAL'
      }))
    : [];

  const mappedOrders = snapshot.orders
    .map((o) => mapAlpacaOrder(o as Record<string, unknown>))
    .slice(0, MAX_ORDERS);

  const next: LiveBookDoc = {
    version: 1,
    updatedAtMs: nowMs,
    lastReconcileAtMs: nowMs,
    lastReconcileError: null,
    reconcileCount: prev.reconcileCount + 1,
    verified: true,
    verifiedAtMs: nowMs,
    isPaper: snapshot.isPaper,
    positions: mapped,
    orders: mappedOrders,
    closedByReconciliation: [...prev.closedByReconciliation, ...closed].slice(-MAX_CLOSED),
    unmanaged: unmanaged.slice(0, MAX_UNMANAGED)
  };

  return { book: next, structural: structuralSignature(next) !== structuralSignature(prev), opened, closed, unmanaged };
}

/** Production broker fetch. Throws NO_CREDENTIALS when the server has no Alpaca keys. */
export async function fetchLiveBrokerSnapshot(): Promise<LiveBrokerSnapshot> {
  const adapter = getAlpacaServerAdapter();
  if (!adapter.hasCredentials()) throw new Error('NO_CREDENTIALS');
  const [positions, orders] = await Promise.all([
    adapter.getPositions(),
    adapter.getOrders('all', MAX_ORDERS)
  ]);
  return { positions, orders, isPaper: adapter.isPaper };
}

export interface RunLiveReconciliationResult {
  ok: boolean;
  reason?: string;
  structural: boolean;
  book: LiveBookDoc;
  opened: string[];
  closed: LiveReconciledClose[];
  unmanaged: LiveUnmanagedPosition[];
}

let inFlight: Promise<RunLiveReconciliationResult> | null = null;

async function runLiveReconciliationOnce(
  fetchSnapshot: () => Promise<LiveBrokerSnapshot>,
  nowMs: number
): Promise<RunLiveReconciliationResult> {
  const prev = cache ?? await loadLiveBook();
  let snapshot: LiveBrokerSnapshot;
  try {
    snapshot = await fetchSnapshot();
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    const next: LiveBookDoc = { ...prev, lastReconcileError: reason };
    cache = next;
    // Do not persist a transient error as truth; keep the durable book intact.
    return { ok: false, reason, structural: false, book: next, opened: [], closed: [], unmanaged: [] };
  }
  const result = reconcileLiveBookSnapshot(prev, snapshot, nowMs);
  const persisted = await saveLiveBook(result.book, result.structural);
  if (!persisted) {
    // Broker truth is still the correct in-memory answer, but it did not reach
    // durable storage. Surface it rather than presenting unpersisted state as
    // canonical across a restart.
    result.book.lastReconcileError = 'LIVE_BOOK_PERSIST_FAILED';
    cache = result.book;
    return { ok: true, reason: 'LIVE_BOOK_PERSIST_FAILED', structural: result.structural, book: result.book, opened: result.opened, closed: result.closed, unmanaged: result.unmanaged };
  }
  return { ok: true, structural: result.structural, book: result.book, opened: result.opened, closed: result.closed, unmanaged: result.unmanaged };
}

/**
 * Run one reconciliation cycle and persist. Never throws; on fetch/credential
 * failure the previous canonical book is preserved (unreachable ≠ absent).
 *
 * Concurrent callers (the 30s loop and an operator-triggered reconcile) JOIN the
 * in-flight cycle instead of racing it: a second concurrent read could otherwise
 * reconcile against a book the first cycle is still writing.
 */
export function runLiveReconciliation(
  fetchSnapshot: () => Promise<LiveBrokerSnapshot> = fetchLiveBrokerSnapshot,
  nowMs: number = Date.now()
): Promise<RunLiveReconciliationResult> {
  if (inFlight) return inFlight;
  inFlight = runLiveReconciliationOnce(fetchSnapshot, nowMs).finally(() => { inFlight = null; });
  return inFlight;
}

/** Bounded read-only reconciliation loop. Never places orders. */
export function startLiveReconciliationLoop(intervalMs = 30_000): void {
  if (loopHandle) return;
  void runLiveReconciliation().catch(() => {});
  loopHandle = setInterval(() => { void runLiveReconciliation().catch(() => {}); }, intervalMs);
  if (typeof (loopHandle as { unref?: () => void }).unref === 'function') {
    (loopHandle as { unref: () => void }).unref();
  }
}

export function stopLiveReconciliationLoop(): void {
  if (loopHandle) {
    clearInterval(loopHandle);
    loopHandle = null;
  }
}

export function resetLiveReconcilerForTests(): void {
  cache = null;
  inFlight = null;
  stopLiveReconciliationLoop();
}
