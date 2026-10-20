// server/marineDriveLiteStore.ts
// MD-LITE-01: durable state + bounded evidence for the isolated LITE_V1 book.
//
// Completely separate from FULL: its own durable doc, never written to the SQLite
// learning store, so LITE evidence can never enter FULL learning.
//
// REMOVAL: delete this file, src/utils/marineDriveLiteBook.ts,
// src/utils/marineDriveLitePolicy.ts, src/utils/marineDriveLiteComparison.ts, the
// LITE block in server/autoTraderExecutor.ts, and the LITE sections of
// BrainScreen/marineDriveBrainStore — FULL is untouched.

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import {
  LITE_MAX_CLOSED,
  LITE_MAX_POSITIONS,
  emptyLiteBookState,
  isExpiredLitePosition,
  stepLiteBook,
  type LiteBookState,
  type LiteOutcomeRecord
} from '../src/utils/marineDriveLiteBook.js';
import {
  candidateThesisKey,
  classifyPolicyOverlap,
  emptyCompareBuckets,
  type PolicyCompareBuckets
} from '../src/utils/marineDriveLitePolicy.js';
import type { LiveTradeSignal } from '../src/types.js';
import { emptyDispositionFunnel, type DispositionFunnel } from '../src/utils/autoTraderDisposition.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'lite_book',
  fileName: 'marinedrive_lite_book.json'
};

export interface LiteBookDoc {
  state: LiteBookState;
  closed: LiteOutcomeRecord[];
  rejections: Array<{ symbol: string; reason: string }>;
  buckets: PolicyCompareBuckets;
  /** Phase 1: normalized LITE-book disposition funnel from the last cycle. */
  disposition: DispositionFunnel;
  updatedAtMs: number;
}

let cache: LiteBookDoc | null = null;

export function emptyLiteBookDoc(): LiteBookDoc {
  return { state: emptyLiteBookState(), closed: [], rejections: [], buckets: emptyCompareBuckets(), disposition: emptyDispositionFunnel(), updatedAtMs: 0 };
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
    rejections: (Array.isArray(parsed.rejections) ? parsed.rejections : []).slice(0, 20),
    buckets: { ...emptyCompareBuckets(), ...(parsed.buckets || {}) },
    disposition: (parsed.disposition && typeof parsed.disposition === 'object')
      ? { ...emptyDispositionFunnel(), ...parsed.disposition }
      : emptyDispositionFunnel(),
    updatedAtMs: Number(parsed.updatedAtMs) || 0
  };
  return cache;
}

export async function saveLiteBook(doc: LiteBookDoc, forceFirestore = false): Promise<boolean> {
  cache = doc;
  return saveDurableJson(REF, doc, { forceFirestore, minIntervalMs: 5 * 60_000 });
}

export function getCachedLiteBook(): LiteBookDoc | null {
  return cache;
}

/**
 * Maintenance-only: remove expired OCC contracts from the LITE open book.
 *
 * Runs independently of FULL entry admission/quota (the LITE advance lives inside
 * the FULL entry branch, so a reached session quota otherwise froze dead
 * contracts for the rest of the day). No exit price or P&L is fabricated.
 */
export async function reapExpiredLiteBookPositions(nowMs: number = Date.now()): Promise<number> {
  const doc = cache ?? await loadLiteBook();
  const kept: LiteBookState['positions'] = [];
  const reaped: Array<{ symbol: string; reason: string }> = [];
  for (const pos of doc.state.positions) {
    if (pos.status === 'OPEN' && isExpiredLitePosition(pos, nowMs)) {
      reaped.push({ symbol: pos.symbol, reason: 'EXPIRED_CONTRACT_REAPED' });
    } else {
      kept.push(pos);
    }
  }
  if (reaped.length === 0) return 0;
  await saveLiteBook({
    ...doc,
    state: { ...doc.state, positions: kept },
    rejections: [...reaped, ...doc.rejections].slice(0, 20),
    updatedAtMs: nowMs
  }, true);
  return reaped.length;
}

/**
 * MD-LITE-02: the LITE_V1 book runs ALONGSIDE the FULL Shadow/Paper book whenever
 * evidence collection is running, using the same market snapshot. It is
 * SHADOW-only and never places LIVE orders. Default OFF (opt-in): enable
 * explicitly with MARINEDRIVE_LITE_BOOK=1.
 */
export function isLiteBookEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  // OPT-IN (default OFF): the LITE_V1 book runs alongside FULL only when the
  // operator explicitly sets MARINEDRIVE_LITE_BOOK=1. It is SHADOW-only and
  // never places LIVE orders.
  return String(env.MARINEDRIVE_LITE_BOOK ?? '').trim() === '1';
}

/** Operator-tunable, bounded to [1, LITE_MAX_POSITIONS]. Default = LITE_MAX_POSITIONS. */
export function liteMaxPositionsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.MARINEDRIVE_LITE_MAX_POSITIONS);
  if (!Number.isFinite(raw) || raw <= 0) return LITE_MAX_POSITIONS;
  return Math.max(1, Math.min(LITE_MAX_POSITIONS, Math.floor(raw)));
}

export interface LiteCycleSummary {
  opened: number;
  closed: number;
  openCount: number;
  liteCandidates: number;
  reapedExpired: number;
  rejections: Array<{ symbol: string; reason: string }>;
  /** Phase 1: normalized LITE-book disposition funnel (observability only). */
  disposition: DispositionFunnel;
}

/**
 * Advance the isolated LITE book one cycle and persist it. `fullOpenedTheses` are
 * the theses FULL opened this cycle (for overlap buckets). Never throws into the
 * caller's trading path — the caller wraps this in try/catch.
 */
export async function runLiteBookCycle(
  candidates: readonly LiveTradeSignal[],
  quotes: Record<string, any>,
  nowMs: number,
  fullOpenedTheses: readonly string[] = []
): Promise<LiteCycleSummary> {
  const doc = cache ?? await loadLiteBook();
  const result = stepLiteBook({
    atMs: nowMs,
    state: doc.state,
    candidates,
    quotes,
    maxPositions: liteMaxPositionsFromEnv()
  });

  const fullOpened = new Set(fullOpenedTheses);
  const liteOpened = new Set(
    result.opened.map((p) => candidateThesisKey({ strategyVersion: p.strategyVersion, symbol: p.symbol, direction: p.direction }))
  );
  const buckets: PolicyCompareBuckets = { ...doc.buckets };
  for (const c of candidates || []) {
    const key = classifyPolicyOverlap(candidateThesisKey(c), fullOpened, liteOpened);
    buckets[key] += 1;
  }

  const hasStructuralChange = result.opened.length > 0 || result.closed.length > 0;
  await saveLiteBook({
    state: result.state,
    closed: [...doc.closed, ...result.closed].slice(-LITE_MAX_CLOSED),
    rejections: result.rejections,
    buckets,
    disposition: result.disposition,
    updatedAtMs: nowMs
  }, hasStructuralChange);
  return {
    opened: result.opened.length,
    closed: result.closed.length,
    openCount: result.state.positions.length,
    liteCandidates: result.liteCandidates,
    reapedExpired: result.reapedExpired,
    rejections: result.rejections,
    disposition: result.disposition
  };
}
