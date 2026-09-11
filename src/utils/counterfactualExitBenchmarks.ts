// src/utils/counterfactualExitBenchmarks.ts
// GG-070: Fixed canonical exit-benchmark evaluators.
//
// Given the post-exit tick stream and the position's retained entry risk basis,
// compute the hypothetical exit each canonical policy would have produced:
//   FIXED_1R      — first tick where price reaches entry ± 1.0R
//   FIXED_2R      — first tick where price reaches entry ± 2.0R
//   TRAILING_ATR  — chandelier trail from the entry basis using retained entry ATR
//
// PURE + strictly observational. These NEVER feed live exits, Risk Guardian,
// stop-loss orders, or Shadow exit behavior. A missing/ambiguous risk basis
// yields `reached: false` (safe-fail), never a fabricated exit.

export interface BenchmarkTick {
  timestampMs: number;
  price: number;
}

export interface BenchmarkRiskBasis {
  entryPrice: number;
  direction: 'BUY' | 'SELL';
  initialStopLossPrice?: number;
  atr?: number;
}

// Local mirror of the upstream CounterfactualExitBenchmarkSet shape. The
// protected opportunityReplay module does not export it in the US fork, so the
// canonical benchmark result types live here and are exported for consumers.
export interface CounterfactualExitBenchmarkResult {
  simulatedExitPrice: number | null;
  exitTimestampMs: number | null;
  simulatedR: number | null;
  reached: boolean;
}

export interface CounterfactualExitBenchmarkSet {
  fixed1R: CounterfactualExitBenchmarkResult;
  fixed2R: CounterfactualExitBenchmarkResult;
  trailingAtr: CounterfactualExitBenchmarkResult;
}

export const TRAILING_ATR_MULTIPLIER = 3.0;

/** R (risk per unit) = |entry − initialStop|. Returns null when stop is missing/zero. */
export function riskPerUnit(basis: Pick<BenchmarkRiskBasis, 'entryPrice' | 'initialStopLossPrice'>): number | null {
  const stop = basis.initialStopLossPrice;
  if (typeof stop !== 'number' || !Number.isFinite(stop) || stop === 0) return null;
  const r = Math.abs(basis.entryPrice - stop);
  return Number.isFinite(r) && r > 0 ? r : null;
}

/** Signed price change from entry expressed in R units (positive = favorable for direction). */
function priceChangeInR(price: number, basis: BenchmarkRiskBasis, r: number): number {
  const raw = directionAwareDelta(price, basis.entryPrice, basis.direction);
  return raw / r;
}

function directionAwareDelta(price: number, entry: number, direction: 'BUY' | 'SELL'): number {
  return direction === 'BUY' ? price - entry : entry - price;
}

function noResult(): { reached: false; simulatedExitPrice: null; exitTimestampMs: null; simulatedR: null } {
  return { reached: false, simulatedExitPrice: null, exitTimestampMs: null, simulatedR: null };
}

function reachedResult(price: number, ts: number | null, rMultiple: number) {
  return { reached: true as const, simulatedExitPrice: price, exitTimestampMs: ts, simulatedR: rMultiple };
}

/** FIXED_1R / FIXED_2R: first tick crossing the fixed R-multiple reward target. */
function fixedTarget(basis: BenchmarkRiskBasis, r: number, targetR: number, ticks: BenchmarkTick[]): CounterfactualExitBenchmarkSet['fixed1R'] {
  const targetPrice = basis.direction === 'BUY' ? basis.entryPrice + targetR * r : basis.entryPrice - targetR * r;
  for (const t of ticks) {
    if (basis.direction === 'BUY' && t.price >= targetPrice) return reachedResult(t.price, t.timestampMs, targetR);
    if (basis.direction === 'SELL' && t.price <= targetPrice) return reachedResult(t.price, t.timestampMs, targetR);
  }
  return noResult();
}

/** TRAILING_ATR: chandelier trail from the best favorable excursion minus k·ATR. */
function trailingAtr(basis: BenchmarkRiskBasis, r: number, ticks: BenchmarkTick[], multiplier: number): CounterfactualExitBenchmarkSet['trailingAtr'] {
  const atr = typeof basis.atr === 'number' && Number.isFinite(basis.atr) && basis.atr > 0 ? basis.atr : null;
  if (!atr) return noResult(); // No ATR basis -> cannot trail (safe-fail, not fabricated).

  let extreme = basis.entryPrice; // best (most favorable) price seen since entry
  let stop = basis.direction === 'BUY' ? basis.entryPrice - multiplier * atr : basis.entryPrice + multiplier * atr;

  for (const t of ticks) {
    // For BUY: raise the trail when the price pushes higher; buy stop = extreme − k·ATR.
    // For SELL: lower the trail when the price pushes lower; sell stop = extreme + k·ATR.
    if (basis.direction === 'BUY') {
      if (t.price > extreme) {
        extreme = t.price;
        stop = extreme - multiplier * atr;
      }
    } else {
      if (t.price < extreme) {
        extreme = t.price;
        stop = extreme + multiplier * atr;
      }
    }
    const hit = basis.direction === 'BUY' ? t.price <= stop : t.price >= stop;
    if (hit) {
      const exitPrice = t.price;
      const rMultiple = priceChangeInR(exitPrice, basis, r);
      return { reached: true, simulatedExitPrice: exitPrice, exitTimestampMs: t.timestampMs, simulatedR: rMultiple };
    }
  }
  return noResult();
}

/**
 * Evaluate all three canonical exit benchmarks over the post-exit tick stream.
 *
 * `ticks` is expected in chronological order, starting at the actual exit tick.
 * Returns a safe-fail set when the risk basis is missing (R undefined) or the tick
 * stream is empty. Never throws.
 */
export function evaluateCounterfactualExitBenchmarks(
  basis: BenchmarkRiskBasis,
  ticks: BenchmarkTick[]
): CounterfactualExitBenchmarkSet {
  const r = riskPerUnit(basis);
  const ordered = Array.isArray(ticks) ? ticks : [];
  if (!r) {
    return { fixed1R: noResult(), fixed2R: noResult(), trailingAtr: noResult() };
  }
  return {
    fixed1R: fixedTarget(basis, r, 1.0, ordered),
    fixed2R: fixedTarget(basis, r, 2.0, ordered),
    trailingAtr: trailingAtr(basis, r, ordered, TRAILING_ATR_MULTIPLIER)
  };
}