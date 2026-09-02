// src/utils/sessionExport.ts
// GG-026 Session CSV/JSON Export (research-only, monitoring-independent)
//
// Scope & safety contract:
// - This module is a PURE transform: it derives a date-scoped "session"
//   (IST date, YYYY-MM-DD) from row arrays passed in by the caller and renders
//   them as CSV and JSON payloads. It NEVER reads storage, NEVER calls an
//   exporter/telemetry sink, and can NEVER alter trading.
// - Honesty: repeatable win/loss/PnL summary is computed ONLY over
//   verified-eligible outcomes; unverified rows are exported as rows but are
//   never counted toward the summary and never relabeled as verified.
// - The caller decides how/whether to trigger a download (e.g. Blob -> anchor).
//
// Governance flags mirror the other research modules (coverageFunnelMetrics,
// exitLearningResearch, shadowExplorationBuckets): registration as a
// monitoring-independent research surface only.

export const SESSION_EXPORT_VERSION = 'SESSION_EXPORT_V1_2026_09_01';

export type SessionExportDelimiter = ',' | '\t' | ';';
export type SessionExportRowKind = 'SIGNAL' | 'EXECUTED_TRADE' | 'VERIFIED_OUTCOME';

/** A single exportable row. `kind` tags its source class; extra keys are payload. */
export interface SessionExportRow {
  kind: SessionExportRowKind;
  [key: string]: unknown;
}

/** Minimal verified outcome fields needed to build an honest session summary. */
export interface SessionVerifiedOutcome {
  id: string;
  symbol: string;
  strategyVersion: string;
  marketRegime: string;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  netPnlINR: number;
  costsINR: number;
  timestampMs: number;
  tradingMode?: 'SHADOW' | 'LIVE';
  origin?: 'MANUAL' | 'AUTO';
  isExecutionVerified?: boolean | number;
}

export interface SessionExportInput {
  /** IST session date key, YYYY-MM-DD. */
  dateKey: string;
  /** Flattened export rows (signals, executed trades, verified outcomes). */
  rows?: SessionExportRow[];
  /** Verified outcomes used ONLY for the honest summary (never renamed). */
  verifiedOutcomes?: SessionVerifiedOutcome[];
  delimiter?: SessionExportDelimiter;
  /** Ordered CSV columns. Derived from the rows when omitted. */
  columns?: string[];
}

export interface SessionExportSummary {
  sessionDate: string;
  generatedAt: string;
  rowCount: number;
  signalCount: number;
  executedTradeCount: number;
  verifiedOutcomeCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  totalNetPnlINR: number;
  totalCostsINR: number;
  /** Summary counts are computed only over verified-eligible outcomes. */
  verifiedOnly: true;
}

export interface SessionExportReport {
  summary: SessionExportSummary;
  csv: string;
  json: string;
  // Honesty / research contract.
  researchOnly: true;
  monitoringIndependent: true;
  mayAlterTrading: false;
  version: typeof SESSION_EXPORT_VERSION;
}

const PREFERRED_COLUMNS: string[] = [
  'kind',
  'symbol',
  'strategyVersion',
  'marketRegime',
  'tradingMode',
  'result',
  'netPnlINR',
  'costsINR',
  'entryPrice',
  'exitPrice',
  'quantity',
  'winProbabilityPct',
  'netExpectedValueINR',
  'timestampMs'
];

/** IST date key (YYYY-MM-DD); canonical implementation lives in ../utils/istClock. */
export { istDateKey } from './istClock.js';

function isStringValue(v: unknown): v is string {
  return typeof v === 'string';
}

/** Escape a single cell for a delimited file (double-quote + embedded-quote safe). */
export function csvEscapeCell(value: unknown, delimiter: SessionExportDelimiter): string {
  if (value === undefined || value === null) return '';
  let str: string;
  if (typeof value === 'object') {
    str = JSON.stringify(value);
  } else {
    str = String(value);
  }
  const needsQuote = str.indexOf(delimiter) >= 0 || str.indexOf('"') >= 0 || /[\r\n]/.test(str);
  if (!needsQuote) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

/** Resolve a deterministic ordered column set from the rows. */
function resolveColumns(rows: SessionExportRow[], columns?: string[]): string[] {
  if (columns && columns.length > 0) {
    const present = columns.filter((c) => rows.some((r) => r[c] !== undefined));
    return present.length > 0 ? present : columns;
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const col of PREFERRED_COLUMNS) {
    if (rows.some((r) => r[col] !== undefined) && !seen.has(col)) {
      ordered.push(col);
      seen.add(col);
    }
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (key !== 'kind' && row[key] !== undefined && !seen.has(key)) {
        ordered.push(key);
        seen.add(key);
      }
    }
  }
  return ordered;
}

/** Render rows to a delimited string with a header. Pure and side-effect free. */
export function serializeToCsv(
  rows: SessionExportRow[],
  delimiter: SessionExportDelimiter = ','
): { csv: string; columns: string[] } {
  const columns = resolveColumns(rows, undefined);
  if (columns.length === 0) return { csv: '', columns };
  const header = columns.map((c) => csvEscapeCell(c, delimiter)).join(delimiter);
  const body = rows.map((row) =>
    columns.map((c) => csvEscapeCell(row[c], delimiter)).join(delimiter)
  );
  return { csv: [header, ...body].filter((line) => line.length > 0).join('\n'), columns };
}

/** Render the whole session (summary + rows) as a JSON string. */
export function buildSessionJson(
  dateKey: string,
  rows: SessionExportRow[],
  verifiedOutcomes: SessionVerifiedOutcome[]
): string {
  return JSON.stringify(
    {
      sessionDate: dateKey,
      generatedAt: new Date().toISOString(),
      rows,
      verifiedSummarySource: verifiedOutcomes
    },
    null,
    2
  );
}

/**
 * Build the complete GG-026 session export: honest summary + CSV + JSON payloads.
 * Pure: takes data as arguments, never reads storage and never exports to a sink.
 */
export function buildSessionExport(input: SessionExportInput): SessionExportReport {
  const { dateKey, delimiter = ',' } = input;
  const rows = (input.rows || []).slice();
  const verifiedOutcomes = (input.verifiedOutcomes || []).slice();

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let totalNetPnlINR = 0;
  let totalCostsINR = 0;
  for (const o of verifiedOutcomes) {
    const net = typeof o.netPnlINR === 'number' ? o.netPnlINR : 0;
    const cost = typeof o.costsINR === 'number' ? o.costsINR : 0;
    totalNetPnlINR += net;
    totalCostsINR += cost;
    if (o.result === 'WIN') wins++;
    else if (o.result === 'LOSS') losses++;
    else breakevens++;
  }

  const signalCount = rows.filter((r) => r.kind === 'SIGNAL').length;
  const executedTradeCount = rows.filter((r) => r.kind === 'EXECUTED_TRADE').length;
  const verifiedOutcomeCount = rows.filter((r) => r.kind === 'VERIFIED_OUTCOME').length;

  const summary: SessionExportSummary = {
    sessionDate: dateKey,
    generatedAt: new Date().toISOString(),
    rowCount: rows.length,
    signalCount,
    executedTradeCount,
    verifiedOutcomeCount,
    wins,
    losses,
    breakevens,
    winRatePct: (wins + losses) > 0 ? +((wins / (wins + losses)) * 100).toFixed(1) : 0,
    totalNetPnlINR: +totalNetPnlINR.toFixed(2),
    totalCostsINR: +totalCostsINR.toFixed(2),
    verifiedOnly: true
  };

  const { csv } = serializeToCsv(rows, delimiter);
  const json = buildSessionJson(dateKey, rows, verifiedOutcomes);

  return {
    summary,
    csv,
    json,
    researchOnly: true,
    monitoringIndependent: true,
    mayAlterTrading: false,
    version: SESSION_EXPORT_VERSION
  };
}
