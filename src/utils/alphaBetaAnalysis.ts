// src/utils/alphaBetaAnalysis.ts
// READ-ONLY alpha vs beta decomposition (the "is it skill or just the tape?" test).
//
// Regresses each trade's return on the UNDERLYING's favorable return over the
// same hold window. A high R^2 with a non-zero slope means the P&L is explained
// by market direction (beta = leverage), not by the entry/exit skill (alpha).
// Pure and deterministic. Never changes trading.

export interface AlphaBetaRow {
  instrumentType: string;
  direction: 'LONG' | 'SHORT';
  /** Trade return in % (net / notional, signed). */
  tradeReturnPct: number;
  /** Underlying return in % over the hold window, signed FAVORABLE to the trade. */
  underlyingReturnPct: number;
}

export interface AlphaBetaResult {
  n: number;
  beta: number;
  alpha: number;
  r2: number;
  verdict: 'BETA_DRIVEN' | 'ALPHA_PRESENT' | 'NO_RELATION' | 'INSUFFICIENT';
}

export interface ConditionalBucket {
  n: number;
  avgTradeReturnPct: number;
  netPnlUSD: number;
  winRatePct: number;
}

export interface ConditionalSplit {
  favorable: ConditionalBucket;
  adverse: ConditionalBucket;
  flat: ConditionalBucket;
}

const MIN_N = 20;
const BETA_R2_THRESHOLD = 0.25;
const FLAT_BAND_PCT = 0.1;

function mean(v: readonly number[]): number {
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}

export function alphaBetaRegression(rows: readonly AlphaBetaRow[]): AlphaBetaResult {
  const n = rows.length;
  if (n < MIN_N) return { n, beta: 0, alpha: 0, r2: 0, verdict: 'INSUFFICIENT' };
  const x = rows.map((r) => r.underlyingReturnPct);
  const y = rows.map((r) => r.tradeReturnPct);
  const xbar = mean(x);
  const ybar = mean(y);
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - xbar;
    const dy = y[i] - ybar;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (varX === 0) return { n, beta: 0, alpha: +ybar.toFixed(4), r2: 0, verdict: 'NO_RELATION' };
  const beta = cov / varX;
  const alpha = ybar - beta * xbar;
  const r2 = varY === 0 ? 0 : (cov * cov) / (varX * varY);
  let verdict: AlphaBetaResult['verdict'];
  if (r2 >= BETA_R2_THRESHOLD) verdict = 'BETA_DRIVEN';
  else if (alpha > 0) verdict = 'ALPHA_PRESENT';
  else verdict = 'NO_RELATION';
  return { n, beta: +beta.toFixed(4), alpha: +alpha.toFixed(4), r2: +r2.toFixed(4), verdict };
}

function bucket(rows: readonly AlphaBetaRow[]): ConditionalBucket {
  const nets = rows.map((r) => r.tradeReturnPct);
  const wins = nets.filter((v) => v > 0).length;
  return {
    n: rows.length,
    avgTradeReturnPct: +mean(nets).toFixed(4),
    netPnlUSD: 0, // caller fills if it has USD; pure module keeps it return-based
    winRatePct: rows.length ? +((100 * wins) / rows.length).toFixed(1) : 0
  };
}

export function conditionalByUnderlyingDirection(rows: readonly AlphaBetaRow[]): ConditionalSplit {
  return {
    favorable: bucket(rows.filter((r) => r.underlyingReturnPct > FLAT_BAND_PCT)),
    adverse: bucket(rows.filter((r) => r.underlyingReturnPct < -FLAT_BAND_PCT)),
    flat: bucket(rows.filter((r) => Math.abs(r.underlyingReturnPct) <= FLAT_BAND_PCT))
  };
}
