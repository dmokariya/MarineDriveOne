// src/utils/serverEvidenceJournal.ts
// Shared bridge from the server evidence store (SQLite, `/api/trade-evidence/outcomes`)
// to the browser's `QuantTradeRecord` journal shape. The server-side Shadow
// executor writes closed trades ONLY to the evidence store, so display surfaces
// that read `getQuantTradeJournal()` (localStorage) would otherwise never show
// those trades. These helpers fetch + map + merge server outcomes so any journal
// consumer can include them without writing back to localStorage or the learning
// store.
import { getTerminalAuthHeaders } from './authSession';
import { QuantTradeRecord, getISTDateStr } from './quantMemory';

export function mapServerOutcomeToJournalRecord(o: any): QuantTradeRecord {
  const direction = o.positionSide === 'SELL' || o.evidenceProof?.direction === 'SELL' ? 'SELL' : 'BUY';
  const entryPrice = Number(o.entryPrice) || 0;
  const exitPrice = Number(o.exitPrice) || 0;
  const realizedPnLPct = entryPrice > 0
    ? +((((exitPrice - entryPrice) / entryPrice) * 100) * (direction === 'SELL' ? -1 : 1)).toFixed(2)
    : 0;
  return {
    id: String(o.id || ''),
    tradingMode: o.tradingMode === 'LIVE' ? 'LIVE' : 'SHADOW',
    symbol: String(o.symbol || ''),
    category: String(o.category || 'EQUITY_INTRADAY'),
    strategyVersion: String(o.strategyVersion || 'UNKNOWN'),
    direction,
    entryPrice,
    exitPrice,
    quantity: Number(o.quantity) || 0,
    grossPnL: Number(o.grossPnlUSD ?? 0) || 0,
    transactionCosts: Number(o.costsUSD ?? 0) || 0,
    slippageIncurred: 0,
    realizedPnL: Number(o.netPnlUSD ?? 0) || 0,
    realizedPnLPct,
    result: o.result === 'WIN' || o.result === 'LOSS' || o.result === 'BREAKEVEN' ? o.result : 'BREAKEVEN',
    exitReason: String(o.evidenceProof?.exitReason || 'SQUAREOFF'),
    openedAtTime: new Date(Number(o.evidenceProof?.openedAtMs ?? o.timestampMs) || Date.now()).toISOString(),
    closedAtTime: new Date(Number(o.timestampMs) || Date.now()).toISOString(),
    closedAtMs: Number(o.timestampMs) || 0,
    dateStr: Number(o.timestampMs) ? getISTDateStr(Number(o.timestampMs)) : 'UNKNOWN_DATE',
    holdingTimeMins: 0,
    winProbabilityPctAtEntry: 0,
    lessonLearned: '',
    verificationStatus: o.executionQuality === 'VERIFIED_SHADOW' ? 'ESTIMATED' : 'UNVERIFIED'
  };
}

/** Fetch server evidence outcomes, mapped to `QuantTradeRecord` (empty on any failure). */
export async function fetchServerOutcomeJournal(limit = 1000): Promise<QuantTradeRecord[]> {
  try {
    const res = await fetch(`/api/trade-evidence/outcomes?limit=${limit}`, { headers: { ...getTerminalAuthHeaders() } });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success || !Array.isArray(body.outcomes)) return [];
    return body.outcomes.map(mapServerOutcomeToJournalRecord);
  } catch {
    return [];
  }
}

/** Merge server outcomes into a local journal, deduplicated by id (local wins). */
export function mergeJournalWithServerOutcomes(
  local: QuantTradeRecord[],
  server: QuantTradeRecord[]
): QuantTradeRecord[] {
  const ids = new Set(local.map((t) => t.id));
  return [...local, ...server.filter((o) => !ids.has(o.id))];
}
