// src/utils/entryIntentLedger.ts
// Durable entry-intent identity so ONE economic intent cannot create TWO entries.
//
// Keyed by (mode, symbol, direction, strategyVersion, ET session date). An intent
// is considered ACTIVE only while the position it created is still open, so a
// closed trade frees the key for a legitimate later re-entry (subject to the
// re-entry cooldown) and a stale entry from a crash is ignored. Persisted by the
// caller (browser localStorage) so a refresh cannot erase the reservation.

export interface EntryIntent {
  positionId: string;
  atMs: number;
}

export type EntryIntentMap = Record<string, EntryIntent>;

/** Bound the ledger so it can never grow without limit. */
export const MAX_ENTRY_INTENTS = 500;
/** A just-recorded intent is retained briefly even before its position appears
 * in state (the entry is async), then dropped once its position is not open. */
export const ENTRY_INTENT_GRACE_MS = 2 * 60 * 1000;

export function buildEntryIntentKey(input: {
  mode: 'SHADOW' | 'LIVE';
  symbol: string;
  direction: string;
  strategyVersion?: string;
  sessionDateET: string;
}): string {
  const sym = String(input.symbol || '').toUpperCase().replace(/\s+/g, '');
  const strat = String(input.strategyVersion || 'UNSPECIFIED').toUpperCase();
  return `${input.mode}|${sym}|${String(input.direction || '').toUpperCase()}|${strat}|${input.sessionDateET}`;
}

/** Active only when the mapped position is currently open. */
export function hasActiveEntryIntent(
  map: EntryIntentMap,
  key: string,
  openPositionIds: ReadonlySet<string>
): boolean {
  const entry = map[key];
  return !!entry && openPositionIds.has(entry.positionId);
}

export function recordEntryIntent(
  map: EntryIntentMap,
  key: string,
  positionId: string,
  atMs: number
): EntryIntentMap {
  const next: EntryIntentMap = { ...map, [key]: { positionId, atMs } };
  const keys = Object.keys(next);
  if (keys.length <= MAX_ENTRY_INTENTS) return next;
  // Evict the oldest entries first (bounded, free-tier safe).
  const oldest = keys
    .sort((a, b) => (next[a].atMs || 0) - (next[b].atMs || 0))
    .slice(0, keys.length - MAX_ENTRY_INTENTS);
  for (const k of oldest) delete next[k];
  return next;
}

/** Drop entries whose position is no longer open (after a short record grace). */
export function pruneEntryIntents(
  map: EntryIntentMap,
  openPositionIds: ReadonlySet<string>,
  nowMs: number,
  graceMs = ENTRY_INTENT_GRACE_MS
): EntryIntentMap {
  const out: EntryIntentMap = {};
  for (const [key, entry] of Object.entries(map)) {
    if (!entry || typeof entry.positionId !== 'string') continue;
    if (openPositionIds.has(entry.positionId)) { out[key] = entry; continue; }
    if (Number.isFinite(entry.atMs) && nowMs - entry.atMs < graceMs) out[key] = entry;
  }
  return out;
}
