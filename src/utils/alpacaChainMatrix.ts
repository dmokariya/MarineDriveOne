// src/utils/alpacaChainMatrix.ts
// GGMD-27: pure Alpaca option-chain → display-matrix mapping. The chain view
// renders ONLY what this module derives from real Alpaca contracts/snapshots:
// no synthetic contracts, no fabricated Greeks/IV/OI. Anything absent renders
// as an explicit no-data state downstream. Transport-free so it is unit-testable.

import type { OptionChainMatrixResult, OptionChainStrikeRow } from '../types';
import { etDateKey } from './etClock';

export interface AlpacaChainContract {
  id: string;
  tradingsymbol: string;
  optionType: 'call' | 'put';
  strikePrice: number;
  expirationDate: string;
  tradable: boolean;
  openInterest?: number;
}

export interface AlpacaChainQuote {
  symbol: string;
  tradingsymbol?: string;
  lastPrice: number;
  bid: number | null;
  ask: number | null;
  volume: number;
  source: string;
  greeks?: { delta?: number; theta?: number; iv?: number };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Display formatter: finite number → grouped string, else an explicit dash. */
export function fmtChainNum(v: unknown, digits = 0): string {
  if (!finite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Nearest expiration on/after today (ET). Null when nothing is tradable. */
export function selectChainExpiration(
  calls: AlpacaChainContract[],
  puts: AlpacaChainContract[],
  todayKey: string = etDateKey(Date.now())
): string | null {
  const dates = new Set<string>();
  for (const c of [...calls, ...puts]) {
    if (c.tradable && typeof c.expirationDate === 'string' && c.expirationDate >= todayKey) {
      dates.add(c.expirationDate);
    }
  }
  const sorted = Array.from(dates).sort();
  return sorted.length > 0 ? sorted[0] : null;
}

/** Strikes centered on ATM, clamped at the edges. */
export function selectAtmStrikes(
  strikes: number[],
  spot: number,
  count: number
): number[] {
  const sorted = [...strikes].sort((a, b) => a - b);
  if (sorted.length === 0 || count <= 0) return [];
  let atmIdx = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    if (Math.abs(sorted[i] - spot) < Math.abs(sorted[atmIdx] - spot)) atmIdx = i;
  }
  const half = Math.floor(count / 2);
  let start = Math.min(Math.max(atmIdx - half, 0), Math.max(sorted.length - count, 0));
  return sorted.slice(start, start + count);
}

function toLeg(
  contract: AlpacaChainContract | undefined,
  quote: AlpacaChainQuote | undefined
): OptionChainStrikeRow['ce'] {
  const bid = quote && finite(quote.bid) && (quote.bid as number) > 0 ? (quote.bid as number) : 0;
  const ask = quote && finite(quote.ask) && (quote.ask as number) > 0 ? (quote.ask as number) : 0;
  const last = quote && finite(quote.lastPrice) && (quote.lastPrice as number) > 0 ? (quote.lastPrice as number) : 0;
  const live = (quote?.source === 'ALPACA_LIVE') && last > 0 && bid > 0 && ask > 0 && ask >= bid;
  const greeks = quote?.greeks || {};
  const oi = contract && finite(contract.openInterest) && (contract.openInterest as number) >= 0
    ? (contract.openInterest as number) : 0;
  return {
    symbol: contract?.id || quote?.symbol || '',
    tradingsymbol: contract?.tradingsymbol || quote?.tradingsymbol,
    expiry: contract?.expirationDate,
    ltp: live ? last : 0,
    bid: live ? bid : 0,
    ask: live ? ask : 0,
    volume: live && finite(quote?.volume) ? (quote?.volume as number) : 0,
    openInterest: oi,
    changeOi: 0, // Alpaca snapshots carry no change-in-OI; never fabricated.
    ivPct: live && finite(greeks.iv) ? (greeks.iv as number) * 100 : 0,
    delta: live && finite(greeks.delta) ? (greeks.delta as number) : 0,
    gamma: 0, // Not surfaced by the snapshot contract; explicit zero + unverified.
    theta: live && finite(greeks.theta) ? (greeks.theta as number) : 0,
    vega: 0, // Not surfaced by the snapshot contract; explicit zero + unverified.
    isLiveVerified: live
  };
}

/**
 * Build the display matrix for one expiration. PCR/max-pain derive ONLY from
 * present open interest; sentiment is display-only (never a trading signal).
 */
export function buildChainMatrix(
  underlying: string,
  spot: number,
  expiration: string,
  calls: AlpacaChainContract[],
  puts: AlpacaChainContract[],
  quotesBySymbol: Map<string, AlpacaChainQuote>,
  strikeCount: number
): OptionChainMatrixResult {
  const expCalls = calls.filter((c) => c.expirationDate === expiration);
  const expPuts = puts.filter((c) => c.expirationDate === expiration);
  const strikeSet = new Set<number>();
  for (const c of [...expCalls, ...expPuts]) {
    if (finite(c.strikePrice) && (c.strikePrice as number) > 0) strikeSet.add(c.strikePrice as number);
  }
  const strikes = selectAtmStrikes(Array.from(strikeSet), spot, strikeCount);
  const atm = strikes.length > 0
    ? strikes.reduce((a, b) => (Math.abs(b - spot) < Math.abs(a - spot) ? b : a), strikes[0])
    : 0;
  const rows: OptionChainStrikeRow[] = strikes.map((strike) => {
    const call = expCalls.find((c) => c.strikePrice === strike);
    const put = expPuts.find((c) => c.strikePrice === strike);
    return {
      strike,
      isAtm: strike === atm,
      ce: toLeg(call, call ? quotesBySymbol.get(call.id.toUpperCase()) : undefined),
      pe: toLeg(put, put ? quotesBySymbol.get(put.id.toUpperCase()) : undefined)
    };
  });
  let totalCeOi = 0;
  let totalPeOi = 0;
  for (const r of rows) {
    totalCeOi += r.ce.openInterest;
    totalPeOi += r.pe.openInterest;
  }
  const pcrRatio = totalCeOi > 0 ? totalPeOi / totalCeOi : 0;
  let maxPainStrike = atm;
  if (totalCeOi + totalPeOi > 0) {
    let best = Number.POSITIVE_INFINITY;
    for (const k of strikes) {
      let pain = 0;
      for (const r of rows) {
        pain += Math.max(0, r.strike - k) * r.ce.openInterest + Math.max(0, k - r.strike) * r.pe.openInterest;
      }
      if (pain < best) { best = pain; maxPainStrike = k; }
    }
  }
  const live = rows.some((r) => r.ce.isLiveVerified || r.pe.isLiveVerified);
  const sentiment: OptionChainMatrixResult['sentiment'] =
    pcrRatio >= 1.15 ? 'STRONG_BULLISH'
    : pcrRatio >= 1.0 ? 'MODERATE_BULLISH'
    : pcrRatio <= 0.7 && pcrRatio > 0 ? 'STRONG_BEARISH'
    : pcrRatio <= 0.85 && pcrRatio > 0 ? 'MODERATE_BEARISH'
    : 'NEUTRAL';
  return {
    underlying,
    spotPrice: spot,
    atmStrike: atm,
    stepSize: strikes.length > 1 ? strikes[1] - strikes[0] : 0,
    totalCeOi,
    totalPeOi,
    pcrRatio,
    maxPainStrike,
    sentiment,
    strikes: rows,
    timestamp: new Date().toISOString(),
    isLiveFeedActive: live
  };
}
