// src/utils/entryAttemptStore.ts
// Durable per-intent entry attempt identity for LIVE orders.
//
// A retry of the same logical entry attempt (operator re-click, browser refresh,
// reconnect) must reuse the SAME attempt key so the server derives the SAME
// `client_order_id` and the broker rejects a duplicate — a network timeout must
// never become a second economic entry. The attempt is cleared only on a TERMINAL
// outcome (filled / rejected / cancelled / expired); an unresolved or partial
// attempt keeps its key so a retry cannot duplicate.

export interface EntryAttempt {
  attemptKey: string;
  atMs: number;
}

export type EntryAttemptMap = Record<string, EntryAttempt>;

export const MAX_ENTRY_ATTEMPTS = 200;
/** An unresolved attempt older than this is stale; a fresh attempt may start. */
export const ENTRY_ATTEMPT_MAX_AGE_MS = 30 * 60 * 1000;

export function getOrCreateEntryAttempt(
  map: EntryAttemptMap,
  key: string,
  createAttemptKey: () => string,
  nowMs: number
): { map: EntryAttemptMap; attemptKey: string; reused: boolean } {
  const existing = map[key];
  if (existing && typeof existing.attemptKey === 'string' && existing.attemptKey
    && Number.isFinite(existing.atMs) && nowMs - existing.atMs < ENTRY_ATTEMPT_MAX_AGE_MS) {
    return { map, attemptKey: existing.attemptKey, reused: true };
  }
  const next = { ...map, [key]: { attemptKey: createAttemptKey(), atMs: nowMs } };
  return { map: boundEntryAttempts(next), attemptKey: next[key].attemptKey, reused: false };
}

export function clearEntryAttempt(map: EntryAttemptMap, key: string): EntryAttemptMap {
  if (!map[key]) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

export function boundEntryAttempts(map: EntryAttemptMap): EntryAttemptMap {
  const keys = Object.keys(map);
  if (keys.length <= MAX_ENTRY_ATTEMPTS) return map;
  const next = { ...map };
  for (const k of keys.sort((a, b) => (next[a].atMs || 0) - (next[b].atMs || 0)).slice(0, keys.length - MAX_ENTRY_ATTEMPTS)) {
    delete next[k];
  }
  return next;
}

const STORAGE_KEY = 'marinedrive_entry_attempts';

export function loadEntryAttempts(storage?: Storage): EntryAttemptMap {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = store?.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveEntryAttempts(map: EntryAttemptMap, storage?: Storage): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Blocked/quota storage: the attempt degrades to in-memory only.
  }
}
