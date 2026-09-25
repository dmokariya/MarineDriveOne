// server/liveEntryIntentStore.ts
// S3: durable SERVER-SIDE entry-intent ledger for autonomous LIVE entries.
//
// PURPOSE
//   The broker-side deterministic `client_order_id` (server/serverLiveExecution.ts)
//   stops two orders with the SAME intent basis from both filling. It does NOT stop
//   two DIFFERENT orders for the SAME economic intent: sizing drifts, a strategy
//   string changes, a restart re-sizes, and each produces a different hash → a
//   second real order. This store closes that gap on the server.
//
// INVARIANT
//   At most one intended economic LIVE entry per (symbol, direction, strategy,
//   session). The claim is taken BEFORE the provider call and is durable, so it
//   survives a duplicate candidate, a duplicate delivery, a second server
//   instance, and a server restart. A claim is released ONLY on a definitive
//   broker REJECTION (never on an uncertain outcome, never on a timeout).
//
// This store is authority, not bookkeeping: refusing a claim is a hard block on
// new LIVE exposure. It is bounded and never unbounded in memory or on disk.

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';

export type LiveEntryIntentStatus = 'PENDING' | 'ACCEPTED' | 'ALREADY_SUBMITTED' | 'REJECTED' | 'UNCERTAIN';

export interface LiveEntryIntentRecord {
  key: string;
  clientOrderId: string;
  status: LiveEntryIntentStatus;
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  strategyVersion: string;
  sessionKey: string;
  providerOrderId: string | null;
  stopLossPrice: number | null;
  targetPrice: number | null;
  claimedAtMs: number;
  updatedAtMs: number;
  note?: string;
}

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'live_entry_intents',
  fileName: 'live_entry_intents.json'
};

/** Bounded: the ledger can never grow without limit (free-tier safe). */
export const MAX_LIVE_ENTRY_INTENTS = 500;

function sanitize(raw: unknown): LiveEntryIntentRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const key = String(r.key || '');
  const clientOrderId = String(r.clientOrderId || '');
  const symbol = String(r.symbol || '').toUpperCase();
  if (!key || !clientOrderId || !symbol) return null;
  const status = String(r.status || 'PENDING') as LiveEntryIntentStatus;
  const stop = Number(r.stopLossPrice);
  const target = Number(r.targetPrice);
  return {
    key,
    clientOrderId,
    status,
    symbol,
    direction: String(r.direction || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
    quantity: Math.max(0, Math.floor(Number(r.quantity) || 0)),
    strategyVersion: String(r.strategyVersion || ''),
    sessionKey: String(r.sessionKey || ''),
    providerOrderId: typeof r.providerOrderId === 'string' && r.providerOrderId ? r.providerOrderId : null,
    stopLossPrice: Number.isFinite(stop) && stop > 0 ? stop : null,
    targetPrice: Number.isFinite(target) && target > 0 ? target : null,
    claimedAtMs: Number(r.claimedAtMs) || 0,
    updatedAtMs: Number(r.updatedAtMs) || 0
  };
}

/** Stable economic intent key. Quantity is deliberately NOT part of the key. */
export function buildLiveEntryIntentKey(input: {
  symbol: string;
  direction: string;
  strategyVersion?: string;
  sessionKey: string;
}): string {
  const sym = String(input.symbol || '').toUpperCase().replace(/\s+/g, '');
  const dir = String(input.direction || '').toUpperCase();
  const strat = String(input.strategyVersion || '').toUpperCase();
  return `LIVE|${sym}|${dir}|${strat}|${input.sessionKey}`;
}

/** In-process cache + serialized write chain (one writer, bounded latency). */
let cache: LiveEntryIntentRecord[] | null = null;
let writeChain: Promise<unknown> = Promise.resolve();
/**
 * In-process claim mutex. Cross-process/cross-instance safety comes from the
 * durable doc plus the broker's deterministic `client_order_id`; this only
 * removes the read-modify-write race between two concurrent callers in the same
 * process (two cycles, a second browser request, a test racing two calls).
 */
let claimChain: Promise<unknown> = Promise.resolve();
function withClaimLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = claimChain.then(fn, fn);
  claimChain = run.then(() => undefined, () => undefined);
  return run;
}

async function read(): Promise<LiveEntryIntentRecord[]> {
  if (cache) return cache;
  const parsed = await loadDurableJson<{ records?: unknown[] }>(REF);
  const list = Array.isArray(parsed?.records) ? parsed.records : [];
  cache = list.map(sanitize).filter((r): r is LiveEntryIntentRecord => r !== null).slice(0, MAX_LIVE_ENTRY_INTENTS);
  return cache;
}

async function write(records: LiveEntryIntentRecord[]): Promise<void> {
  const bounded = records
    .slice()
    .sort((a, b) => a.claimedAtMs - b.claimedAtMs)
    .slice(Math.max(0, records.length - MAX_LIVE_ENTRY_INTENTS));
  cache = bounded;
  writeChain = writeChain.then(() => saveDurableJson(REF, { records: bounded, updatedAtMs: Date.now() })).catch(() => undefined);
  await writeChain;
}

export type LiveEntryIntentClaim =
  | { claimed: true; record: LiveEntryIntentRecord }
  | { claimed: false; reason: string; record: LiveEntryIntentRecord };

/**
 * Take the exclusive right to submit ONE economic LIVE entry for this intent.
 * A second caller (duplicate candidate, second cycle, second instance, restart)
 * is refused and told exactly why.
 */
export async function claimLiveEntryIntent(input: {
  key: string;
  clientOrderId: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  strategyVersion?: string;
  sessionKey: string;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  nowMs?: number;
}): Promise<LiveEntryIntentClaim> {
  return withClaimLock(() => claimLiveEntryIntentUnlocked(input));
}

async function claimLiveEntryIntentUnlocked(input: {
  key: string;
  clientOrderId: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  strategyVersion?: string;
  sessionKey: string;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  nowMs?: number;
}): Promise<LiveEntryIntentClaim> {
  const now = input.nowMs ?? Date.now();
  const records = await read();
  const existing = records.find((r) => r.key === input.key);
  if (existing) {
    return {
      claimed: false,
      reason: `DUPLICATE_ENTRY_INTENT (${existing.status}): this economic LIVE entry was already claimed at ${new Date(existing.claimedAtMs).toISOString()} as ${existing.clientOrderId}.`,
      record: existing
    };
  }
  const record: LiveEntryIntentRecord = {
    key: input.key,
    clientOrderId: input.clientOrderId,
    status: 'PENDING',
    symbol: input.symbol.toUpperCase(),
    direction: input.direction,
    quantity: input.quantity,
    strategyVersion: input.strategyVersion || '',
    sessionKey: input.sessionKey,
    providerOrderId: null,
    stopLossPrice: input.stopLossPrice ?? null,
    targetPrice: input.targetPrice ?? null,
    claimedAtMs: now,
    updatedAtMs: now
  };
  await write([...records, record]);
  return { claimed: true, record };
}

/** Record the provider outcome for a previously claimed intent. */
export async function updateLiveEntryIntent(
  key: string,
  update: { status: LiveEntryIntentStatus; providerOrderId?: string | null; note?: string; nowMs?: number }
): Promise<LiveEntryIntentRecord | null> {
  const now = update.nowMs ?? Date.now();
  const records = await read();
  const idx = records.findIndex((r) => r.key === key);
  if (idx < 0) return null;
  const next = records.slice();
  next[idx] = {
    ...next[idx],
    status: update.status,
    providerOrderId: update.providerOrderId ?? next[idx].providerOrderId,
    note: update.note,
    updatedAtMs: now
  };
  await write(next);
  return next[idx];
}

/**
 * Release a claim ONLY after a definitive broker rejection. Never call this for
 * an uncertain/timeout outcome — that is exactly the case where the broker may
 * already hold the order.
 */
export async function releaseLiveEntryIntent(key: string): Promise<boolean> {
  const records = await read();
  const idx = records.findIndex((r) => r.key === key);
  if (idx < 0) return false;
  if (records[idx].status !== 'REJECTED') return false;
  await write(records.filter((_, i) => i !== idx));
  return true;
}

export async function getLiveEntryIntents(): Promise<LiveEntryIntentRecord[]> {
  return read();
}

export async function hasClaimedLiveEntryIntent(key: string): Promise<boolean> {
  const records = await read();
  return records.some((r) => r.key === key);
}

/** Test-only: drop the in-process cache so the next read hits the backend. */
export function resetLiveEntryIntentCacheForTests(): void {
  cache = null;
  writeChain = Promise.resolve();
  claimChain = Promise.resolve();
}

/** Test-only: forget every recorded intent (in-process cache AND durable doc). */
export async function clearLiveEntryIntentsForTests(): Promise<void> {
  cache = [];
  writeChain = Promise.resolve();
  claimChain = Promise.resolve();
  await write([]);
}
