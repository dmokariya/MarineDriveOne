// server/marineDriveSelectionStore.ts
// MD-BRAIN-Q4: durable, bounded selection-decision ledger for the Brain's Q4.
//
// Records ACCEPTED/REJECTED AutoTrader selection decisions and attaches bounded
// forward counterfactuals. Research only: it observes execution, never changes it,
// and never enters the SQLite learning store. Persists only when a cycle appends
// decisions or completes a counterfactual (bounded writes).

import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import { lookupLiveQuote } from '../src/utils/quoteLookup.js';
import {
  boundSelectionRecords,
  selectionRecordsToBrainFilterDecisions,
  updateSelectionRecord,
  type SelectionDecisionRecord
} from '../src/utils/marineDriveSelectionLedger.js';
import type { BrainFilterDecision } from '../src/utils/marineDriveBrainDiagnostics.js';

const REF: DurableDocRef = {
  collection: 'marinedrive_server_state',
  docId: 'selection_ledger',
  fileName: 'marinedrive_selection_ledger.json'
};

let cache: SelectionDecisionRecord[] | null = null;

export async function loadSelectionLedger(): Promise<SelectionDecisionRecord[]> {
  const parsed = await loadDurableJson<SelectionDecisionRecord[]>(REF);
  cache = Array.isArray(parsed)
    ? parsed.filter((r): r is SelectionDecisionRecord => Boolean(r) && typeof r.id === 'string' && typeof r.symbol === 'string')
    : [];
  return cache;
}

export async function saveSelectionLedger(records: SelectionDecisionRecord[], forceFirestore = false): Promise<boolean> {
  cache = records;
  return saveDurableJson(REF, records, { forceFirestore, minIntervalMs: 10 * 60_000 });
}

export function getCachedSelectionLedger(): SelectionDecisionRecord[] | null {
  return cache;
}

/**
 * Append this cycle's decisions, advance every OBSERVING record with a fresh
 * quote, and persist when anything was appended or completed.
 */
export async function recordSelectionCycle(
  decisions: readonly SelectionDecisionRecord[],
  quotes: Record<string, any>,
  nowMs: number
): Promise<{ observing: number; completed: number }> {
  const previous = cache ?? await loadSelectionLedger();
  const byId = new Map(previous.map((r) => [r.id, r]));
  for (const d of decisions || []) byId.set(d.id, d);

  let completed = 0;
  const next = [...byId.values()].map((r) => {
    if (r.status === 'COMPLETED') return r;
    const q = lookupLiveQuote(r.symbol, r.symbol, quotes);
    const price = Number(q?.lastPrice);
    // Q4 integrity: only a trusted, fresh (ALPACA_LIVE) quote may label a paper
    // counterfactual. An off-hours/fallback/stale mark must not move the filter
    // verdict that damps the Brain's SHADOW ranking.
    const trustedQuote = price > 0 && q?.source === 'ALPACA_LIVE' && q?.isStale !== true;
    if (!trustedQuote) return r;
    const updated = updateSelectionRecord(r, price, nowMs);
    if (updated.status === 'COMPLETED') completed += 1;
    return updated;
  });

  const bounded = boundSelectionRecords(next);
  cache = bounded;
  if ((decisions?.length ?? 0) > 0 || completed > 0) {
    await saveSelectionLedger(bounded, completed > 0);
  }
  return { observing: bounded.filter((r) => r.status === 'OBSERVING').length, completed };
}

export async function getSelectionFilterDecisions(): Promise<BrainFilterDecision[]> {
  const records = cache ?? await loadSelectionLedger();
  return selectionRecordsToBrainFilterDecisions(records);
}

export interface SelectionLedgerSnapshot {
  counts: { total: number; accepted: number; rejected: number; observing: number; completed: number };
  decisions: Array<{
    atMs: number;
    symbol: string;
    strategyVersion: string;
    direction: string;
    outcome: 'ACCEPTED' | 'REJECTED';
    reasonCode: string;
    status: string;
    label: string | null;
    paperNetPnlUSD: number | null;
  }>;
}

/** Read-only decision trail for the operator UI: what the server considered and did. */
export async function getSelectionLedgerSnapshot(limit = 100): Promise<SelectionLedgerSnapshot> {
  const records = cache ?? await loadSelectionLedger();
  const counts = { total: records.length, accepted: 0, rejected: 0, observing: 0, completed: 0 };
  for (const r of records) {
    if (r.outcome === 'ACCEPTED') counts.accepted += 1;
    else counts.rejected += 1;
    if (r.status === 'OBSERVING') counts.observing += 1;
    else counts.completed += 1;
  }
  const decisions = [...records]
    .sort((a, b) => b.decidedAtMs - a.decidedAtMs)
    .slice(0, Math.max(1, Math.min(200, Math.floor(limit))))
    .map((r) => ({
      atMs: r.decidedAtMs,
      symbol: r.symbol,
      strategyVersion: r.strategyVersion,
      direction: r.direction,
      outcome: r.outcome,
      reasonCode: r.reasonCode,
      status: r.status,
      label: r.counterfactual?.label ?? null,
      paperNetPnlUSD: r.counterfactual?.paperNetPnlUSD ?? null
    }));
  return { counts, decisions };
}
