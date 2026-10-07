import type { CandleData, LiveTradeSignal } from '../types';
import { evaluateCasClosingFlowPortfolio } from './casStrategy';
import { calculateVerifiedKeyMarketLevels } from './keyMarketLevels';
import { lookupLiveQuote } from './quoteLookup';
import { isOptionSymbol } from './occOptionParser';

/** Shared browser/server wiring; the canonical CAS evaluator owns all formulas and gates. */
export function produceCasCandidates(
  seeds: LiveTradeSignal[], quotes: Record<string, any>, candlesCache: Record<string, CandleData[]>, nowMs: number
) {
  const symbols = [...new Map(seeds.map((s) => [s.symbol, s])).values()].map((s) => ({
    symbol: s.symbol, tradingsymbol: s.zerodhaPayload?.tradingsymbol || s.symbol,
    underlyingSymbol: s.underlyingSymbol || s.symbol,
    isOption: isOptionSymbol(s.zerodhaPayload?.tradingsymbol || s.symbol),
    optionStyle: s.optionStyle, quantity: Number(s.zerodhaPayload?.quantity) || 1,
    instrumentToken: s.instrumentToken
  }));
  return evaluateCasClosingFlowPortfolio(symbols, (symbol) => {
    const q = lookupLiveQuote(symbol, symbol, quotes) as any;
    const candles = candlesCache[symbol];
    return {
      candles, levels: q?.keyMarketLevels ?? (candles ? calculateVerifiedKeyMarketLevels(candles) : undefined),
      lastPrice: Number(q?.lastPrice) || 0, bid: q?.depth?.buy?.[0]?.price,
      ask: q?.depth?.sell?.[0]?.price, depth: q?.depth, nowMs
    };
  }, nowMs);
}
