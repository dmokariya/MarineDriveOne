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

export async function saveSelectionLedger(records: SelectionDecisionRecord[]): Promise<boolean> {
  cache = records;
  return saveDurableJson(REF, records);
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
    if (!(price > 0)) return r;
    const updated = updateSelectionRecord(r, price, nowMs);
    if (updated.status === 'COMPLETED') completed += 1;
    return updated;
  });

  const bounded = boundSelectionRecords(next);
  cache = bounded;
  if ((decisions?.length ?? 0) > 0 || completed > 0) await saveSelectionLedger(bounded);
  return { observing: bounded.filter((r) => r.status === 'OBSERVING').length, completed };
}

export async function getSelectionFilterDecisions(): Promise<BrainFilterDecision[]> {
  const records = cache ?? await loadSelectionLedger();
  return selectionRecordsToBrainFilterDecisions(records);
}
