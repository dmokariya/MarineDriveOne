// src/utils/quant/spreadGate.ts
// GGMD-14: canonical spread calculation for US quotes.
//
// One documented spread definition used across admission, estimation, and
// multi-leg preflight: spread as a percentage of the executable ASK side,
// with explicit finite/crossed/missing checks. This removes the previous
// divergence where the station divided by lastPrice and the strangle preflight
// divided by midpoint, producing materially different "spread %" values.
//
// Ask-denominator rationale: a BUY/SELL decision is bounded by the executable
// ask, so spread relative to ask expresses the cost of crossing the book.
// Missing/NaN/crossed/zero inputs fail closed to an UNAVAILABLE state — never a
// fabricated number.

export interface SpreadEvaluation {
  status: 'OK' | 'UNAVAILABLE';
  /** Absolute spread in quote units (ask - bid); 0 when unavailable. */
  spreadAbs: number;
  /** Spread as % of ask (0..∞); null when unavailable. */
  spreadPct: number | null;
  reason?: string;
}

export function evaluateSpread(
  bestBid: unknown,
  bestAsk: unknown
): SpreadEvaluation {
  const bid = Number(bestBid);
  const ask = Number(bestAsk);

  if (!Number.isFinite(bid) || !Number.isFinite(ask)) {
    return { status: 'UNAVAILABLE', spreadAbs: 0, spreadPct: null, reason: 'Non-finite bid/ask.' };
  }
  if (bid <= 0 || ask <= 0) {
    return { status: 'UNAVAILABLE', spreadAbs: 0, spreadPct: null, reason: 'Missing (non-positive) bid/ask.' };
  }
  if (ask < bid) {
    return { status: 'UNAVAILABLE', spreadAbs: 0, spreadPct: null, reason: 'Crossed book (ask < bid).' };
  }

  const spreadAbs = +(ask - bid).toFixed(4);
  const spreadPct = ask > 0 ? +((spreadAbs / ask) * 100).toFixed(4) : null;
  if (spreadPct === null) {
    return { status: 'UNAVAILABLE', spreadAbs, spreadPct: null, reason: 'Zero ask denominator.' };
  }
  return { status: 'OK', spreadAbs, spreadPct };
}

/** TRUE only when the spread is available and within the mode ceiling. */
export function isSpreadWithinLimit(evalSpread: SpreadEvaluation, maxSpreadPct: number): boolean {
  return evalSpread.status === 'OK' && evalSpread.spreadPct !== null && evalSpread.spreadPct <= maxSpreadPct;
}

/**
 * Combined spread across a multi-leg structure, computed per-leg with the
 * canonical ask-denominator then summed over total ask. Returns UNAVAILABLE if
 * any leg is unmeasurable (a wide leg must never be masked by the aggregate).
 */
export function evaluateCombinedSpread(legs: Array<{ bestBid: unknown; bestAsk: unknown }>): SpreadEvaluation {
  let totalSpread = 0;
  let totalAsk = 0;
  for (const leg of legs) {
    const s = evaluateSpread(leg.bestBid, leg.bestAsk);
    if (s.status !== 'OK' || s.spreadPct === null) {
      return { status: 'UNAVAILABLE', spreadAbs: 0, spreadPct: null, reason: s.reason || 'A leg has unmeasurable spread.' };
    }
    totalSpread += s.spreadAbs;
    totalAsk += Number(leg.bestAsk);
  }
  if (totalAsk <= 0) {
    return { status: 'UNAVAILABLE', spreadAbs: 0, spreadPct: null, reason: 'Zero combined ask.' };
  }
  return { status: 'OK', spreadAbs: +(totalSpread).toFixed(4), spreadPct: +((totalSpread / totalAsk) * 100).toFixed(4) };
}
