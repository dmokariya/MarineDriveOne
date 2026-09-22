// src/utils/entryFriction.ts
// Round-trip execution friction used by net-edge admission.
//
// Net edge must reflect what a round trip actually costs, not just statutory
// fees. This reuses the canonical statutory cost model and adds the bid/ask
// spread that a round trip pays: entering and exiting each cross half the
// spread, so the net cost is one full spread per unit. No cost is invented when
// the book is unavailable (returns 0).

import {
  calculateUSFnoTransactionCosts,
  type USMarketSegment,
  type USExchange
} from './usTransactionCosts.js';

export interface RoundTripFriction {
  statutoryUSD: number;
  spreadUSD: number;
  totalUSD: number;
}

/** One full spread per unit (enter at ask + exit at bid = one spread crossed). */
export function roundTripSpreadCostUSD(bestBid: unknown, bestAsk: unknown, quantity: unknown): number {
  const bid = Number(bestBid);
  const ask = Number(bestAsk);
  const qty = Number(quantity);
  if (!(bid > 0) || !(ask > bid) || !(qty > 0)) return 0;
  return +((ask - bid) * qty).toFixed(4);
}

export function estimateRoundTripFrictionUSD(input: {
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  segment: USMarketSegment;
  exchange: USExchange;
  bestBid?: unknown;
  bestAsk?: unknown;
}): RoundTripFriction {
  const statutoryUSD = calculateUSFnoTransactionCosts(
    input.entryPrice,
    input.exitPrice,
    input.quantity,
    input.segment,
    input.exchange
  ).totalCostUSD;
  const spreadUSD = roundTripSpreadCostUSD(input.bestBid, input.bestAsk, input.quantity);
  return {
    statutoryUSD,
    spreadUSD,
    totalUSD: +(statutoryUSD + spreadUSD).toFixed(4)
  };
}

/**
 * A trade is economically unattractive when the expected favorable move (gross)
 * does not exceed the realistic round-trip friction. Fails open (false) only when
 * inputs are non-finite, so a missing estimate never silently blocks.
 */
export function isEconomicallyUnattractive(expectedMoveUSD: unknown, frictionUSD: unknown): boolean {
  const move = Number(expectedMoveUSD);
  const friction = Number(frictionUSD);
  if (!Number.isFinite(move) || !Number.isFinite(friction)) return false;
  return move <= friction;
}

/**
 * Computes relative bid/ask spread percentage against mid-price.
 * Mid price = (bestBid + bestAsk) / 2.
 * Returns 0 if bid/ask are missing, zero, or inverted.
 */
export function calculateRelativeSpreadPct(bestBid: unknown, bestAsk: unknown): number {
  const bid = Number(bestBid);
  const ask = Number(bestAsk);
  if (!(bid > 0) || !(ask > 0) || ask < bid) return 0;
  const mid = (ask + bid) / 2;
  if (mid <= 0) return 0;
  return +(((ask - bid) / mid) * 100).toFixed(2);
}

/**
 * Checks whether the relative spread exceeds the allowable ceiling.
 * Default allowable spread: 5.0% for options, 1.5% for cash equities.
 */
export function isExcessiveSpread(
  bestBid: unknown,
  bestAsk: unknown,
  isOption: boolean = false,
  customCeilingPct?: number
): { isExcessive: boolean; spreadPct: number; ceilingPct: number } {
  const spreadPct = calculateRelativeSpreadPct(bestBid, bestAsk);
  const ceilingPct = customCeilingPct ?? (isOption ? 5.0 : 1.5);
  return {
    isExcessive: spreadPct > ceilingPct,
    spreadPct,
    ceilingPct
  };
}

