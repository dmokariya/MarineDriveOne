// src/utils/churnDiagnostic.ts
// READ-ONLY trade-frequency / churn diagnostic (founder request item 17) plus
// observational lifecycle-integrity tagging (item 16).
//
// It distinguishes BAD ENTRY STRATEGY from GOOD ENTRY + BAD ORCHESTRATION by
// reporting entries, re-entries, same-symbol/same-underlying concentration,
// opposing exposure, stop-outs vs time-stops, gross/costs/net, and the count of
// outcomes whose lifecycle looks corrupted. It NEVER changes learning
// eligibility, ranking, risk, or trading — corrupted rows are tagged for audit,
// never deleted or silently trusted.

export type ChurnResult = 'WIN' | 'LOSS' | 'BREAKEVEN';

export interface ChurnOutcomeRow {
  id?: string;
  symbol: string;
  underlying?: string;
  direction?: 'BUY' | 'SELL';
  strategyVersion?: string;
  result: ChurnResult;
  grossPnlINR: number;
  costsINR?: number;
  netPnlINR: number;
  exitReason?: string;
  timestampMs?: number;
  tradingMode?: 'SHADOW' | 'LIVE';
  isExecutionVerified?: boolean;
  quoteSource?: string;
  brokerExitId?: string | null;
  /** Optional expected edge captured at admission, if available. */
  expectedEdgeINR?: number;
}

export interface ChurnDecisionRow {
  symbol: string;
  verdict: string;
}

export interface LifecycleIntegrity {
  suspicious: boolean;
  reasons: string[];
}

const DEFAULT_MAX_ROWS = 5000;
const STOP_RE = /STOP|SL_|STOPLOSS|TRAIL/i;

/**
 * Observational integrity classifier. Flags records that must not be trusted as
 * clean strategy evidence (duplicate id, missing LIVE exit identity, non-finite
 * P&L, a stated exit reason with no price movement). It does not modify the row.
 */
export function classifyLifecycleIntegrity(row: ChurnOutcomeRow, seenIds?: ReadonlySet<string>): LifecycleIntegrity {
  const reasons: string[] = [];
  if (!row || typeof row !== 'object') return { suspicious: true, reasons: ['MALFORMED_ROW'] };
  if (!row.id || typeof row.id !== 'string') reasons.push('MISSING_ID');
  if (row.id && seenIds?.has(row.id)) reasons.push('DUPLICATE_ID');
  if (row.tradingMode === 'LIVE' && !row.brokerExitId) reasons.push('LIVE_MISSING_BROKER_EXIT_ID');
  if (!Number.isFinite(row.netPnlINR)) reasons.push('NON_FINITE_NET_PNL');
  if (!Number.isFinite(row.grossPnlINR)) reasons.push('NON_FINITE_GROSS_PNL');
  if (row.exitReason && Number(row.grossPnlINR) === 0 && Number(row.netPnlINR) === 0) {
    reasons.push('EXIT_REASON_WITHOUT_MOVEMENT');
  }
  return { suspicious: reasons.length > 0, reasons };
}

export interface ChurnDiagnosticReport {
  researchOnly: true;
  mayAlterTrading: false;
  considered: number;
  qualified: number;
  rejected: number;
  entries: number;
  uniqueSymbols: number;
  reEntries: number;
  sameSymbolEntries: number;
  sameUnderlyingEntries: number;
  opposingExposurePairs: number;
  stopOuts: number;
  timeStops: number;
  grossPnl: number;
  costs: number;
  netPnl: number;
  tinyGrossNetLosers: number;
  avgExpectedEdgeAtAdmission: number | null;
  suspiciousLifecycleCount: number;
  suspiciousReasons: Record<string, number>;
  verdictCounts: Record<string, number>;
  note: string;
}

export function buildChurnDiagnostic(input: {
  outcomes: ChurnOutcomeRow[];
  decisions?: ChurnDecisionRow[];
  openPositions?: Array<{ symbol: string; underlying?: string; direction?: 'BUY' | 'SELL' }>;
  maxRows?: number;
}): ChurnDiagnosticReport {
  const cap = Number.isFinite(input.maxRows as number) ? Math.max(1, Math.floor(input.maxRows as number)) : DEFAULT_MAX_ROWS;
  const outcomes = Array.isArray(input.outcomes) ? input.outcomes.slice(0, cap) : [];
  const decisions = Array.isArray(input.decisions) ? input.decisions.slice(0, cap) : [];

  const symbolCounts = new Map<string, number>();
  const underlyingCounts = new Map<string, number>();
  const seenIds = new Set<string>();
  const suspiciousReasons: Record<string, number> = {};

  let grossPnl = 0;
  let costs = 0;
  let netPnl = 0;
  let stopOuts = 0;
  let timeStops = 0;
  let tinyGrossNetLosers = 0;
  let suspiciousLifecycleCount = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  for (const row of outcomes) {
    const sym = String(row.symbol || '').toUpperCase();
    symbolCounts.set(sym, (symbolCounts.get(sym) || 0) + 1);
    const und = String(row.underlying || sym).toUpperCase();
    underlyingCounts.set(und, (underlyingCounts.get(und) || 0) + 1);

    const integrity = classifyLifecycleIntegrity(row, seenIds);
    if (integrity.suspicious) {
      suspiciousLifecycleCount += 1;
      for (const r of integrity.reasons) suspiciousReasons[r] = (suspiciousReasons[r] || 0) + 1;
    }
    if (row.id) seenIds.add(row.id);

    const gross = Number(row.grossPnlINR) || 0;
    const cost = Number(row.costsINR) || 0;
    const net = Number(row.netPnlINR) || 0;
    grossPnl += gross;
    costs += cost;
    netPnl += net;
    if (gross > 0 && net <= 0) tinyGrossNetLosers += 1;
    if (STOP_RE.test(String(row.exitReason || '')) && !/TIME_STOP/i.test(String(row.exitReason || ''))) stopOuts += 1;
    if (/TIME_STOP/i.test(String(row.exitReason || ''))) timeStops += 1;
    if (Number.isFinite(row.expectedEdgeINR as number)) { edgeSum += Number(row.expectedEdgeINR); edgeCount += 1; }
  }

  const verdictCounts: Record<string, number> = {};
  for (const d of decisions) {
    const v = String(d.verdict || 'UNKNOWN');
    verdictCounts[v] = (verdictCounts[v] || 0) + 1;
  }

  const uniqueSymbols = symbolCounts.size;
  const entries = outcomes.length;
  const reEntries = [...symbolCounts.values()].filter((c) => c > 1).reduce((sum, c) => sum + (c - 1), 0);
  const sameSymbolEntries = entries - uniqueSymbols;
  const sameUnderlyingEntries = entries - underlyingCounts.size;

  // Opposing exposure pairs among open positions on the same underlying.
  let opposingExposurePairs = 0;
  const openByUnderlying = new Map<string, { BUY: number; SELL: number }>();
  for (const p of input.openPositions || []) {
    const und = String(p.underlying || p.symbol || '').toUpperCase();
    const entry = openByUnderlying.get(und) || { BUY: 0, SELL: 0 };
    if (p.direction === 'BUY') entry.BUY += 1; else if (p.direction === 'SELL') entry.SELL += 1;
    openByUnderlying.set(und, entry);
  }
  for (const { BUY, SELL } of openByUnderlying.values()) opposingExposurePairs += Math.min(BUY, SELL);

  const rejected = decisions.filter((d) => /REJECT/i.test(String(d.verdict))).length;
  const qualified = decisions.filter((d) => /QUALIF|EXECUT|ACCEPT|APPROV/i.test(String(d.verdict))).length;

  return {
    researchOnly: true,
    mayAlterTrading: false,
    considered: decisions.length,
    qualified,
    rejected,
    entries,
    uniqueSymbols,
    reEntries,
    sameSymbolEntries,
    sameUnderlyingEntries,
    opposingExposurePairs,
    stopOuts,
    timeStops,
    grossPnl: +grossPnl.toFixed(2),
    costs: +costs.toFixed(2),
    netPnl: +netPnl.toFixed(2),
    tinyGrossNetLosers,
    avgExpectedEdgeAtAdmission: edgeCount > 0 ? +(edgeSum / edgeCount).toFixed(2) : null,
    suspiciousLifecycleCount,
    suspiciousReasons,
    verdictCounts,
    note: tinyGrossNetLosers > 0
      ? 'Some gross winners became net losers after costs — inspect admission edge vs friction.'
      : 'No gross-winner/net-loser pattern detected in this sample.'
  };
}
