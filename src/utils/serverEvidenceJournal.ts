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
  const openedAtMs = Number(o.evidenceProof?.openedAtMs ?? 0);
  const closedAtMs = Number(o.timestampMs) || 0;
  const holdingTimeMins = openedAtMs > 0 && closedAtMs > openedAtMs ? Math.round((closedAtMs - openedAtMs) / 60000) : 0;
  const isVerifiedShadow = o.tradingMode !== 'LIVE' && o.executionQuality === 'VERIFIED_SHADOW';
  const verificationStatus: QuantTradeRecord['verificationStatus'] = isVerifiedShadow
    ? 'VERIFIED_SHADOW'
    : o.tradingMode === 'LIVE' && (o.brokerOrderId || o.brokerExitId)
    ? 'BROKER_CONFIRMED'
    : 'ESTIMATED';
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
    exitReason: String(o.evidenceProof?.exitReason || o.exitReason || 'SQUAREOFF'),
    openedAtTime: openedAtMs ? new Date(openedAtMs).toISOString() : new Date(closedAtMs || Date.now()).toISOString(),
    closedAtTime: new Date(closedAtMs || Date.now()).toISOString(),
    closedAtMs,
    dateStr: closedAtMs ? getISTDateStr(closedAtMs) : 'UNKNOWN_DATE',
    holdingTimeMins,
    winProbabilityPctAtEntry: 0,
    lessonLearned: '',
    verificationStatus,
    origin: o.origin || 'AUTO',
    // Server outcomes are this app's own executor evidence unless explicitly
    // tagged otherwise. EXTERNAL rows stay visible but are never learning input.
    ownership: o.ownership === 'EXTERNAL' ? 'EXTERNAL' : 'MD',
    quoteSource: typeof o.quoteSource === 'string' ? o.quoteSource : undefined,
    // Prediction version is a MODEL version, not the evidence-config generation.
    // Server outcomes do not persist a prediction version, so this stays undefined
    // (honest) rather than stamping the unrelated evidence-config generation.
    predictionVersion: typeof (o as { predictionVersion?: unknown }).predictionVersion === 'string'
      ? (o as { predictionVersion: string }).predictionVersion
      : undefined,
    entryTimeContext: o.marketRegime ? { marketRegime: String(o.marketRegime) } : undefined,
    capitalProductivityMetrics: o.capitalProductivityMetrics
  };
}

/** Fetch server evidence outcomes, mapped to `QuantTradeRecord` (empty on any failure). */
export async function fetchServerOutcomeJournal(limit = 3000): Promise<QuantTradeRecord[]> {
  try {
    const res = await fetch(`/api/trade-evidence/outcomes?scope=canonical&limit=${limit}`, { headers: { ...getTerminalAuthHeaders() } });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success || !Array.isArray(body.outcomes)) return [];
    return body.outcomes.map(mapServerOutcomeToJournalRecord);
  } catch {
    return [];
  }
}

// Canonical raw-evidence cache shared by every display surface. The server-owned
// executor writes under `default_user`; the operator uid alone only has its own
// rows. `scope=canonical` unions both so the UI cannot show a 3-row shadow of a
// 5,000-row evidence store. Bounded TTL + in-flight dedupe; read-only.
let canonicalEvidenceCache: { atMs: number; rows: any[] } | null = null;
let canonicalEvidenceInFlight: Promise<any[]> | null = null;

export async function fetchCanonicalEvidenceOutcomes(limit = 6000, maxAgeMs = 30_000): Promise<any[]> {
  if (canonicalEvidenceCache
    && Date.now() - canonicalEvidenceCache.atMs < maxAgeMs
    && canonicalEvidenceCache.rows.length >= limit) {
    return canonicalEvidenceCache.rows.slice(0, limit);
  }
  if (canonicalEvidenceInFlight) return canonicalEvidenceInFlight;
  canonicalEvidenceInFlight = (async () => {
    try {
      const res = await fetch(`/api/trade-evidence/outcomes?scope=canonical&limit=${limit}`, {
        headers: { ...getTerminalAuthHeaders() }
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !Array.isArray(body.outcomes)) {
        return canonicalEvidenceCache?.rows.slice(0, limit) ?? [];
      }
      canonicalEvidenceCache = { atMs: Date.now(), rows: body.outcomes };
      return body.outcomes;
    } catch {
      return canonicalEvidenceCache?.rows.slice(0, limit) ?? [];
    } finally {
      canonicalEvidenceInFlight = null;
    }
  })();
  return canonicalEvidenceInFlight;
}

/** Merge server outcomes into a local journal, deduplicated by id (local wins). */
export function mergeJournalWithServerOutcomes(
  local: QuantTradeRecord[],
  server: QuantTradeRecord[]
): QuantTradeRecord[] {
  const ids = new Set(local.map((t) => t.id));
  return [...local, ...server.filter((o) => !ids.has(o.id))];
}

function csvField(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmtMoney(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '';
}

function fmtPct(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? `${v.toFixed(2)}%` : '';
}

function fmtR(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? `${v.toFixed(2)}R` : '';
}

/** Pure CSV builder over raw evidence outcomes (server `/api/trade-evidence/outcomes`). */
export function buildTradeEvidenceCsv(outcomes: any[]): string {
  const header = [
    'Symbol', 'Strategy', 'Side', 'Entry', 'Qty', 'Exit', 'Exit Reason', 'Hold',
    'Gross P&L', 'Costs', 'Net P&L', 'Net %',
    'MFE $', 'MFE %', 'MFE R', 'MAE $', 'MAE %', 'MAE R',
    'Verification', 'Learning Eligible', 'Origin', 'Regime', 'Session', 'Prediction'
  ];
  const rows = outcomes.map((o: any) => {
    const cpm = o.capitalProductivityMetrics;
    const side = o.positionSide === 'SELL' || o.evidenceProof?.direction === 'SELL' ? 'SHORT' : 'LONG';
    const openedAtMs = Number(o.evidenceProof?.openedAtMs ?? 0);
    const closedAtMs = Number(o.timestampMs) || 0;
    const holdMins = openedAtMs > 0 && closedAtMs > openedAtMs ? Math.round((closedAtMs - openedAtMs) / 60000) : 0;
    const entry = Number(o.entryPrice) || 0;
    const qty = Number(o.quantity) || 0;
    const net = Number(o.netPnlUSD ?? 0) || 0;
    const netPct = entry > 0 && qty > 0 ? (net / (entry * qty)) * 100 : 0;
    const isEligible = o.executionQuality === 'VERIFIED_SHADOW' && o.quoteSource === 'ALPACA_LIVE';
    return [
      o.symbol, o.strategyVersion, side, fmtMoney(o.entryPrice), o.quantity, fmtMoney(o.exitPrice),
      o.evidenceProof?.exitReason || o.exitReason || 'SQUAREOFF', `${holdMins}m`,
      fmtMoney(o.grossPnlUSD), fmtMoney(o.costsUSD), fmtMoney(o.netPnlUSD), fmtPct(netPct),
      fmtMoney(cpm?.MFE_INR), fmtPct(cpm?.MFE_PCT), fmtR(cpm?.MFE_R),
      fmtMoney(cpm?.MAE_INR), fmtPct(cpm?.MAE_PCT), fmtR(cpm?.MAE_R),
      o.executionQuality, isEligible ? 'ELIGIBLE' : '', o.origin || 'AUTO',
      o.marketRegime, o.timeBucket, o.evidenceConfigVersion
    ].map(csvField).join(',');
  });
  return [header.map(csvField).join(','), ...rows].join('\n');
}
