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
