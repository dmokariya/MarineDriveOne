// server/marineDriveLiteStore.ts
// MD-LITE-01: durable state + bounded evidence for the isolated LITE_V1 book.
//
// Completely separate from FULL: its own durable doc, never written to the SQLite
// learning store, so LITE evidence can never enter FULL learning. Removing Lite
// means deleting this file and its small call sites.

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import {
  LITE_MAX_CLOSED,
  emptyLiteBookState,
  stepLiteBook,
  type LiteBookState,
  type LiteOutcomeRecord
} from '../src/utils/marineDriveLiteBook.js';
import type { LiveTradeSignal } from '../src/types.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'lite_book',
  fileName: 'marinedrive_lite_book.json'
};

export interface LiteBookDoc {
  state: LiteBookState;
  closed: LiteOutcomeRecord[];
  updatedAtMs: number;
}

let cache: LiteBookDoc | null = null;

export function emptyLiteBookDoc(): LiteBookDoc {
  return { state: emptyLiteBookState(), closed: [], updatedAtMs: 0 };
}

export async function loadLiteBook(): Promise<LiteBookDoc> {
  const parsed = await loadDurableJson<Partial<LiteBookDoc>>(REF);
  const state = parsed?.state as LiteBookState | undefined;
  if (!parsed || typeof parsed !== 'object' || !state || !Array.isArray(state.positions)) {
    cache = emptyLiteBookDoc();
    return cache;
  }
  cache = {
    state: { positions: state.positions, seq: Number(state.seq) || 0 },
    closed: (Array.isArray(parsed.closed) ? parsed.closed : [])
      .filter((c): c is LiteOutcomeRecord => Boolean(c) && typeof (c as LiteOutcomeRecord).id === 'string')
      .slice(-LITE_MAX_CLOSED),
    updatedAtMs: Number(parsed.updatedAtMs) || 0
  };
  return cache;
}

export async function saveLiteBook(doc: LiteBookDoc): Promise<boolean> {
  cache = doc;
  return saveDurableJson(REF, doc);
}

export function getCachedLiteBook(): LiteBookDoc | null {
  return cache;
}

export interface LiteCycleSummary {
  opened: number;
  closed: number;
  openCount: number;
  liteCandidates: number;
  rejections: Array<{ symbol: string; reason: string }>;
}

/**
 * Advance the isolated LITE book one cycle and persist it. Never throws into the
 * caller's trading path — the caller wraps this in try/catch.
 */
export async function runLiteBookCycle(
  candidates: readonly LiveTradeSignal[],
  quotes: Record<string, any>,
  nowMs: number
): Promise<LiteCycleSummary> {
  const doc = cache ?? await loadLiteBook();
  const result = stepLiteBook({ atMs: nowMs, state: doc.state, candidates, quotes });
  await saveLiteBook({
    state: result.state,
    closed: [...doc.closed, ...result.closed].slice(-LITE_MAX_CLOSED),
    updatedAtMs: nowMs
  });
  return {
    opened: result.opened.length,
    closed: result.closed.length,
    openCount: result.state.positions.length,
    liteCandidates: result.liteCandidates,
    rejections: result.rejections
  };
}
