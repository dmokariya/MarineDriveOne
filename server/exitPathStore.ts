// server/exitPathStore.ts
// MD-EXITPATH-01: bounded, durable capture of the price PATH a Shadow position
// took from entry through a post-exit horizon. This is the data the exact exit
// counterfactual needs (MFE/MAE alone cannot reconstruct a trailing/ fixed-R
// exit because they lose the path order).
//
// STRICTLY OBSERVATIONAL: it reads quotes the executor already has, appends
// sampled ticks, and persists a bounded record on close. It never influences
// entries, exits, sizing, stops, targets, risk, or evidence eligibility.
//
// Free-tier safe: sampled at most one tick / TICK_MIN_INTERVAL_MS, capped ticks
// per record, capped tracked/finalized records, coalesced persistence.

import { saveDurableJson, loadDurableJson, type DurableDocRef } from './durableServerState.js';
import { lookupLiveQuote } from '../src/utils/quoteLookup.js';
import type { ExitPathRecord, ExitPathTick } from '../src/utils/exitPathAnalysis.js';
import type { ActivePosition } from '../src/types.js';
import { isFreshQuote } from '../src/utils/shadowEvidence.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'exit_paths',
  fileName: 'marinedrive_exit_paths.json'
};

export const EXIT_PATH_MAX_TICKS = 150;
export const EXIT_PATH_POST_HORIZON_MS = 30 * 60_000;
/**
 * W4 fix: reserve part of the per-record tick budget for POST-EXIT sampling. A
 * long-held position otherwise consumes all 150 ticks while open, so on close the
 * record has zero post-exit observations and the exit counterfactual cannot be
 * evaluated. On close we compact the open-phase ticks to leave this many slots for
 * the post-exit horizon. Total per-record ticks stay bounded at EXIT_PATH_MAX_TICKS
 * (no cap increase).
 */
export const EXIT_PATH_POST_EXIT_RESERVED_TICKS = 100;
const TICK_MIN_INTERVAL_MS = 5_000;
// Must exceed the max concurrent OPEN positions (maxConcurrentPositions ≤ 100)
// PLUS the closed-but-still-observing paths, or open churn evicts closed paths
// before they reach their post-exit horizon and NOTHING finalizes (the W4 bug).
const MAX_TRACKING = 250;
const MAX_FINAL = 300;

/**
 * Keep at most `maxTicks - reserved` of the most recent ticks (drops the oldest),
 * guaranteeing `reserved` free slots for post-exit sampling. Pure; bounded.
 */
export function trimOpenTicksForPostExit<T>(ticks: readonly T[], maxTicks: number, reserved: number): T[] {
  const reserve = Math.max(0, Math.min(reserved, maxTicks));
  const keep = maxTicks - reserve;
  return ticks.length > keep ? ticks.slice(ticks.length - keep) : [...ticks];
}

interface TrackedPath {
  record: ExitPathRecord;
  closed: boolean;
  lastTickMs: number;
}

const tracking = new Map<string, TrackedPath>();
let finals: ExitPathRecord[] = [];
let loaded = false;

function finitePrice(p: unknown): number | null {
  const n = Number(p);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function loadExitPaths(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const parsed = await loadDurableJson<ExitPathRecord[]>(REF);
    if (Array.isArray(parsed)) {
      finals = parsed
        .filter((r) => r && typeof r.id === 'string' && Array.isArray(r.ticks))
        .slice(-MAX_FINAL);
    }
  } catch {
    finals = [];
  }
}

function basisOf(pos: ActivePosition): { stop: number; atr?: number } {
  const stop = finitePrice(pos.initialStopLossPrice) ?? finitePrice(pos.stopLossPrice) ?? 0;
  const atr = Number(pos.entryTimeContext?.atr);
  return { stop, atr: Number.isFinite(atr) && atr > 0 ? atr : undefined };
}

function ensureTracking(pos: ActivePosition): TrackedPath {
  let t = tracking.get(pos.id);
  if (t) return t;
  const { stop, atr } = basisOf(pos);
  const record: ExitPathRecord = {
    id: pos.id,
    symbol: pos.symbol,
    direction: pos.direction,
    entryPrice: Number(pos.entryPrice) || 0,
    initialStopLossPrice: stop,
    atr,
    openedAtMs: Number(pos.openedAtMs) || Date.now(),
    closedAtMs: 0,
    exitPrice: 0,
    exitReason: '',
    ticks: []
  };
  t = { record, closed: false, lastTickMs: 0 };
  tracking.set(pos.id, t);
  if (tracking.size > MAX_TRACKING) {
    // Evict an OLDEST OPEN tracker first; never drop a CLOSED path that is still
    // capturing its post-exit window (that was why no path ever finalized).
    const evictId = pickTrackingEviction(tracking, pos.id);
    if (evictId) tracking.delete(evictId);
  }
  return t;
}

/**
 * Choose which tracker to evict when over capacity: the oldest still-OPEN one
 * (excluding the just-added id); only if none is open, the oldest of any kind.
 * Closed-but-observing paths are preserved so they can finalize. Pure; bounded.
 */
export function pickTrackingEviction<T extends { closed: boolean }>(
  entries: Iterable<[string, T]>,
  incomingId: string
): string | null {
  let oldestOpen: string | null = null;
  let oldestAny: string | null = null;
  for (const [id, v] of entries) {
    if (oldestAny === null) oldestAny = id;
    if (!v.closed && id !== incomingId) { oldestOpen = id; break; }
  }
  if (oldestOpen) return oldestOpen;
  return oldestAny !== null && oldestAny !== incomingId ? oldestAny : null;
}

function appendTick(t: TrackedPath, price: number, tsMs: number): void {
  if (t.record.ticks.length >= EXIT_PATH_MAX_TICKS) return;
  if (tsMs - t.lastTickMs < TICK_MIN_INTERVAL_MS && t.record.ticks.length > 0) return;
  const tick: ExitPathTick = { t: tsMs, p: price };
  t.record.ticks.push(tick);
  t.lastTickMs = tsMs;
}

function finalize(t: TrackedPath): void {
  tracking.delete(t.record.id);
  finals.push(t.record);
  if (finals.length > MAX_FINAL) finals = finals.slice(-MAX_FINAL);
  void saveDurableJson(REF, finals, { minIntervalMs: 5 * 60_000 }).catch(() => {});
}

/** Append a tick for an OPEN position (called from the executor's quote loop). */
export function noteOpenTick(pos: ActivePosition, price: unknown, tsMs: number, quote?: any): void {
  try {
    const p = finitePrice(price);
    if (p === null) return;
    const ltpVerified = quote?.source === 'ALPACA_LIVE' && quote?.isLtpAvailable !== false &&
      p === Number(quote?.lastPrice) && tsMs === Number(quote?.timestampMs);
    const nbboVerified = quote?.nbboTrusted === true && tsMs === Number(quote?.nbboTimestampMs) &&
      [quote?.depth?.buy?.[0]?.price, quote?.depth?.sell?.[0]?.price].some((v) => Number(v) === p);
    const verified = (ltpVerified || nbboVerified) && isFreshQuote(tsMs, Date.now());
    if (quote && !verified) return;
    const tracker = ensureTracking(pos);
    if (tracker.record.ticks.length === 0 && verified) tracker.record.quoteEvidenceVersion = 'BROKER_OBSERVED_PATH_V1';
    if (!verified) delete tracker.record.quoteEvidenceVersion;
    appendTick(tracker, p, tsMs);
  } catch { /* observational — never throw into the cycle */ }
}

/** Mark a position as closed and keep observing its symbol post-exit. */
export function notePositionClose(pos: ActivePosition, exitPrice: number, reason: string, nowMs: number): void {
  try {
    const t = ensureTracking(pos);
    t.record.closedAtMs = nowMs;
    t.record.exitPrice = finitePrice(exitPrice) ?? t.record.exitPrice;
    t.record.exitReason = String(reason || '');
    t.closed = true;
    // Free the reserved post-exit budget: a long-held path must not have consumed
    // every tick so that post-exit observations become impossible.
    t.record.ticks = trimOpenTicksForPostExit(t.record.ticks, EXIT_PATH_MAX_TICKS, EXIT_PATH_POST_EXIT_RESERVED_TICKS);
    const p = finitePrice(exitPrice);
    if (p !== null) appendTick(t, p, nowMs);
  } catch { /* observational */ }
}

/**
 * Each cycle: append post-exit ticks for closed-but-observing records and
 * finalize any that reached the horizon or tick cap. Fail-soft.
 */
export function observePostExit(quotes: Record<string, unknown>, nowMs: number): void {
  try {
    for (const t of [...tracking.values()]) {
      const rec = t.record;
      const q = lookupLiveQuote(rec.symbol, rec.symbol, quotes as Record<string, any>);
      const price = finitePrice(q?.lastPrice);
      if (price !== null && q?.source === 'ALPACA_LIVE' && q?.isLtpAvailable !== false && isFreshQuote(q?.timestampMs, nowMs)) {
        appendTick(t, price, Number(q.timestampMs));
      }
      const horizonReached = t.closed && nowMs - rec.closedAtMs >= EXIT_PATH_POST_HORIZON_MS;
      const tickCapReached = rec.ticks.length >= EXIT_PATH_MAX_TICKS;
      const stale = t.closed && nowMs - rec.closedAtMs > 4 * 60 * 60_000; // safety bound
      if (t.closed && (horizonReached || tickCapReached || stale)) finalize(t);
    }
  } catch { /* observational */ }
}

export function getExitPathRecords(): ExitPathRecord[] {
  return finals;
}

/** Test-only: reset in-memory state. */
export function resetExitPathStoreForTests(): void {
  tracking.clear();
  finals = [];
  loaded = true;
}
