// src/utils/marineDriveSelectionLedger.ts
// MD-BRAIN-Q4: server-side selection-decision ledger (US/Alpaca, research only).
//
// Records, for every ELIGIBLE AutoTrader candidate, whether the filter ACCEPTED
// (opened) or REJECTED it, then attaches a bounded forward counterfactual so the
// Brain's Q4 ("did the filter improve on rejected opportunities?") can compare
// accepted vs rejected expectancy honestly.
//
// No-lookahead invariant: decision-time fields are frozen at build time; the
// counterfactual is attached later by `updateSelectionRecord`, which never mutates
// a decision-time field. PURE: no I/O, deterministic, bounded.

import { calculateTransactionCosts } from './riskGate.js';
import { parseOCCSymbol } from './occOptionParser.js';
import { classifyTradeResult } from './tradeResult.js';
import type { BrainFilterDecision } from './marineDriveBrainDiagnostics.js';

export const SELECTION_LEDGER_VERSION = 'MD_SELECTION_LEDGER_V1';
export const SELECTION_MAX_RECORDS = 500;
export const SELECTION_MAX_OBSERVING = 200;

export type SelectionOutcome = 'ACCEPTED' | 'REJECTED';
export type SelectionTouch = 'TARGET' | 'STOP' | null;
export type SelectionLabel =
  | 'CORRECT_ACCEPTANCE'
  | 'BAD_ACCEPTANCE'
  | 'GOOD_REJECTION'
  | 'MISSED_WINNER'
  | 'NEUTRAL';

export interface SelectionCounterfactual {
  paperNetPnlUSD: number;
  paperResult: 'WIN' | 'LOSS' | 'BREAKEVEN';
  label: SelectionLabel;
  labeledAtMs: number;
}

export interface SelectionDecisionRecord {
  id: string;
  symbol: string;
  strategyVersion: string;
  direction: 'BUY' | 'SELL';
  decidedAtMs: number;
  outcome: SelectionOutcome;
  reasonCode: string;
  // Decision-time geometry (frozen at build time; never rewritten).
  entryRefPrice: number;
  stopPrice: number;
  targetPrice: number;
  quantity: number;
  horizonMs: number;
  // Bounded forward observation.
  mfePct: number;
  maePct: number;
  firstTouch: SelectionTouch;
  status: 'OBSERVING' | 'COMPLETED';
  counterfactual: SelectionCounterfactual | null;
}

export interface BuildSelectionDecisionInput {
  symbol: string;
  strategyVersion: string;
  direction: 'BUY' | 'SELL';
  decidedAtMs: number;
  outcome: SelectionOutcome;
  reasonCode: string;
  entryRefPrice: number;
  stopPrice?: number;
  targetPrice?: number;
  quantity: number;
  horizonMs: number;
}

function finitePositive(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export function buildSelectionDecisionRecord(input: BuildSelectionDecisionInput): SelectionDecisionRecord {
  const entry = finitePositive(input.entryRefPrice);
  const stop = finitePositive(input.stopPrice) || (input.direction === 'BUY' ? entry * 0.90 : entry * 1.10);
  const target = finitePositive(input.targetPrice) || (input.direction === 'BUY' ? entry * 1.15 : entry * 0.85);
  const quantity = Math.max(1, Math.floor(finitePositive(input.quantity) || 1));
  return {
    id: `${input.outcome}_${input.symbol}_${input.decidedAtMs}_${Math.floor(Math.random() * 1000)}`,
    symbol: input.symbol,
    strategyVersion: input.strategyVersion,
    direction: input.direction,
    decidedAtMs: input.decidedAtMs,
    outcome: input.outcome,
    reasonCode: input.reasonCode,
    entryRefPrice: +entry.toFixed(4),
    stopPrice: +stop.toFixed(4),
    targetPrice: +target.toFixed(4),
    quantity,
    horizonMs: Math.max(60_000, Number(input.horizonMs) || 30 * 60_000),
    mfePct: 0,
    maePct: 0,
    firstTouch: null,
    status: 'OBSERVING',
    counterfactual: null
  };
}

function labelFor(outcome: SelectionOutcome, result: 'WIN' | 'LOSS' | 'BREAKEVEN'): SelectionLabel {
  if (outcome === 'ACCEPTED') {
    if (result === 'WIN') return 'CORRECT_ACCEPTANCE';
    if (result === 'LOSS') return 'BAD_ACCEPTANCE';
    return 'NEUTRAL';
  }
  if (result === 'WIN') return 'MISSED_WINNER';
  if (result === 'LOSS') return 'GOOD_REJECTION';
  return 'NEUTRAL';
}

/**
 * Advance one record with a fresh price. Returns the same object when nothing
 * changed or the record is already COMPLETED. Never mutates decision-time fields.
 */
export function updateSelectionRecord(
  record: SelectionDecisionRecord,
  price: number,
  nowMs: number
): SelectionDecisionRecord {
  if (record.status === 'COMPLETED' || !Number.isFinite(price) || price <= 0) return record;
  const entry = record.entryRefPrice;
  if (!(entry > 0)) return record;

  const movePct = record.direction === 'BUY' ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
  const mfePct = Math.max(record.mfePct, +movePct.toFixed(4));
  const maePct = Math.min(record.maePct, +movePct.toFixed(4));

  const targetPct = Math.abs((record.targetPrice - entry) / entry) * 100;
  const stopPct = Math.abs((entry - record.stopPrice) / entry) * 100;
  let firstTouch: SelectionTouch = record.firstTouch;
  if (!firstTouch) {
    if (movePct >= targetPct) firstTouch = 'TARGET';
    else if (movePct <= -stopPct) firstTouch = 'STOP';
  }

  const horizonElapsed = nowMs - record.decidedAtMs >= record.horizonMs;
  const base = { ...record, mfePct, maePct, firstTouch };
  if (!firstTouch && !horizonElapsed) return base;

  const exitPrice = firstTouch === 'TARGET' ? record.targetPrice : firstTouch === 'STOP' ? record.stopPrice : price;
  const isOption = parseOCCSymbol(String(record.symbol)).isValid;
  const gross = (record.direction === 'BUY' ? exitPrice - entry : entry - exitPrice) * record.quantity;
  const costs = calculateTransactionCosts(entry, exitPrice, record.quantity, isOption ? 'OPTION' : 'EQUITY_INTRADAY', 'OPRA').totalCostUSD;
  const net = +(gross - costs).toFixed(2);
  // Risk-relative result with a notional-relative fallback (was an absolute ±$10 band).
  const paperResult: 'WIN' | 'LOSS' | 'BREAKEVEN' = classifyTradeResult({ netPnl: net, notional: Math.abs(entry * record.quantity) });

  return {
    ...base,
    status: 'COMPLETED',
    counterfactual: {
      paperNetPnlUSD: net,
      paperResult,
      label: labelFor(record.outcome, paperResult),
      labeledAtMs: nowMs
    }
  };
}

/**
 * Bounded, deterministic cap. Completed records (labeled counterfactuals) are
 * always kept. ACCEPTED observing records are retained until they complete so
 * the accepted side of the Q4 filter comparison can never be starved by the
 * flood of REJECTED observing rows (ACCEPTED records are naturally bounded by
 * concurrent open positions, so keeping them all is safe). The remaining
 * observing budget is filled with the newest REJECTED records.
 */
export function boundSelectionRecords(records: readonly SelectionDecisionRecord[]): SelectionDecisionRecord[] {
  const completed = records.filter((r) => r.status === 'COMPLETED');
  const observingAccepted = records.filter((r) => r.status === 'OBSERVING' && r.outcome === 'ACCEPTED');
  const observingRejected = records
    .filter((r) => r.status === 'OBSERVING' && r.outcome !== 'ACCEPTED')
    .slice(-Math.max(0, SELECTION_MAX_OBSERVING - observingAccepted.length));
  return [...completed, ...observingAccepted, ...observingRejected].slice(-SELECTION_MAX_RECORDS);
}

/** Feed the Brain Q4 filter comparison with labeled decisions only. */
export function selectionRecordsToBrainFilterDecisions(
  records: readonly SelectionDecisionRecord[]
): BrainFilterDecision[] {
  const out: BrainFilterDecision[] = [];
  for (const r of records) {
    if (r.status !== 'COMPLETED' || !r.counterfactual) continue;
    out.push({ outcome: r.outcome, counterfactualNetPnlUSD: r.counterfactual.paperNetPnlUSD });
  }
  return out;
}
