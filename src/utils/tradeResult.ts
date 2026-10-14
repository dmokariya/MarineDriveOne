// src/utils/tradeResult.ts
// Canonical WIN / LOSS / BREAKEVEN classification.
//
// Historically this used an ABSOLUTE band (`|net P&L| <= $10`), which is wrong for
// both cheap and expensive instruments: a $900 stock and a $5 option both called
// any move under $10 "breakeven", so ~46% of trades were labelled BREAKEVEN even
// when their risk-adjusted result was a real loss/win. Classification is now
// RISK-RELATIVE (R = net P&L ÷ entry risk) with a notional-relative fallback when
// R is unavailable. Pure; observational (reporting/labels only).

/** |R| within this band counts as BREAKEVEN (no meaningful risk-adjusted move). */
export const BREAKEVEN_R_BAND = 0.1;
/** Fallback when R is unavailable: |net| within this fraction of notional is BREAKEVEN. */
export const BREAKEVEN_NET_PCT_BAND = 0.001;

export type TradeResult = 'WIN' | 'LOSS' | 'BREAKEVEN';

/**
 * Which method produced a stored `result` label. Recorded per outcome so reports
 * and metrics can SEGMENT old vs new instead of comparing incomparable cohorts:
 *  - `ABSOLUTE_USD_V0`: legacy `|net P&L| <= $10` band (inflated BREAKEVEN).
 *  - `RISK_RELATIVE_V1`: current `|R| <= BREAKEVEN_R_BAND` band + notional fallback.
 * This is provenance only — it never changes a stored price, P&L, or label.
 */
export type TradeResultLabelVersion = 'ABSOLUTE_USD_V0' | 'RISK_RELATIVE_V1';

/**
 * Instant the risk-relative band replaced the absolute ±$10 band (MD-RESULT-CEILING,
 * 2026-10-12). Rows before this boundary were labelled with the legacy method.
 * Documents the boundary only; existing labels are never rewritten.
 */
export const RESULT_LABEL_CUTOVER_MS = Date.UTC(2026, 9, 12, 0, 0, 0);

export const CURRENT_RESULT_LABEL_VERSION: TradeResultLabelVersion = 'RISK_RELATIVE_V1';

/** Which result-labelling method was in force for an outcome at `timestampMs`. */
export function resultLabelVersionFor(timestampMs: number): TradeResultLabelVersion {
  return Number.isFinite(timestampMs) && timestampMs >= RESULT_LABEL_CUTOVER_MS
    ? 'RISK_RELATIVE_V1'
    : 'ABSOLUTE_USD_V0';
}

export function classifyTradeResult(input: {
  rMultiple?: number | null;
  netPnl?: number | null;
  notional?: number | null;
}): TradeResult {
  const r = Number(input.rMultiple);
  if (Number.isFinite(r)) {
    return Math.abs(r) <= BREAKEVEN_R_BAND ? 'BREAKEVEN' : r > 0 ? 'WIN' : 'LOSS';
  }
  const net = Number(input.netPnl);
  const notional = Number(input.notional);
  if (Number.isFinite(net) && Number.isFinite(notional) && notional > 0) {
    const pct = Math.abs(net) / notional;
    return pct <= BREAKEVEN_NET_PCT_BAND ? 'BREAKEVEN' : net > 0 ? 'WIN' : 'LOSS';
  }
  if (!Number.isFinite(net)) return 'BREAKEVEN';
  return net > 0 ? 'WIN' : net < 0 ? 'LOSS' : 'BREAKEVEN';
}
