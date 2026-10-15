import type { QuoteDepth } from './executionModel';
import { depthFill } from './depthFill.js';
import { US_OPTION_LOT_SIZE } from './occOptionParser.js';
import { ABSOLUTE_MAX_BID_ASK_SPREAD_PCT, SHADOW_MAX_BID_ASK_SPREAD_PCT } from '../config/riskPolicy';

export interface ExecutionQuoteInput {
  lastPrice?: number;
  source?: string;
  instrumentToken?: number | string;
  lotSize?: number;
  timestampMs?: number;
  volume?: number;
  oi?: number;
  depth?: QuoteDepth;
}

export interface ExecutionQuoteEligibility {
  approved: boolean;
  verificationStatus: 'VERIFIED_REAL_DEPTH' | 'UNVERIFIED_NO_TRADE';
  reason: string;
  fillPrice: number;
  bestBid: number;
  bestAsk: number;
  executableDepth: number;
}

export function evaluateExecutionQuoteEligibility(params: {
  quote?: ExecutionQuoteInput;
  direction: 'BUY' | 'SELL';
  quantity: number;
  requireOpenInterest: boolean;
  nowMs?: number;
  maxQuoteAgeMs?: number;
  tradingMode?: 'SHADOW' | 'LIVE';
}): ExecutionQuoteEligibility {
  const { quote, direction, requireOpenInterest, tradingMode = 'LIVE' } = params;
  const quantity = Number(params.quantity);
  const nowMs = params.nowMs ?? Date.now();
  const maxQuoteAgeMs = params.maxQuoteAgeMs ?? 10_000;
  const lotSize = Number(quote?.lotSize) || 0;
  // Alpaca US option bid/ask sizes (`bs`/`as`) are in CONTRACTS, while `quantity`
  // is canonical SHARES (100 per US option contract). Scale option depth levels
  // into shares so the executable-depth check and depthFill compare like-for-like
  // units. Only the US option lot (100) is scaled; equities (lot 1) are unchanged.
  const lotMultiplier = lotSize === US_OPTION_LOT_SIZE ? US_OPTION_LOT_SIZE : 1;
  const scaleLevels = (levels: unknown): Array<{ price: number; quantity: number }> =>
    (Array.isArray(levels) ? levels : []).slice(0, 5).map((level: any) => ({
      price: Number(level?.price),
      quantity: Math.max(0, Number(level?.quantity) || 0) * lotMultiplier
    }));
  const buyLevels = scaleLevels(quote?.depth?.buy);
  const sellLevels = scaleLevels(quote?.depth?.sell);
  const bestBid = buyLevels[0]?.price || 0;
  const bestAsk = sellLevels[0]?.price || 0;
  const bidDepth = buyLevels.reduce((sum, level) => sum + level.quantity, 0);
  const askDepth = sellLevels.reduce((sum, level) => sum + level.quantity, 0);
  const executableDepth = direction === 'BUY' ? askDepth : bidDepth;
  const timestampMs = Number(quote?.timestampMs) || 0;
  const quoteAgeMs = nowMs - timestampMs;
  const volume = Number(quote?.volume) || 0;
  const oi = Number(quote?.oi) || 0;

  const reject = (reason: string): ExecutionQuoteEligibility => ({
    approved: false,
    verificationStatus: 'UNVERIFIED_NO_TRADE',
    reason,
    fillPrice: 0,
    bestBid,
    bestAsk,
    executableDepth
  });

  if (quote?.source !== 'ALPACA_LIVE') return reject('Verified quote source is required (ALPACA_LIVE).');
  if (!quote?.instrumentToken) return reject('Verified instrument token is missing.');
  if (!Number.isInteger(lotSize) || lotSize <= 0) return reject('Verified instrument lot size is missing.');
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity % lotSize !== 0) return reject('Order quantity is not a positive whole-lot multiple.');
  if (timestampMs <= 0 || quoteAgeMs < 0 || quoteAgeMs > maxQuoteAgeMs) return reject('Verified quote is missing, future-dated, or stale.');
  if (Number(quote.lastPrice) <= 0) return reject('Verified last price is missing or zero.');
  if (bestBid <= 0 || bestAsk <= 0 || bestAsk < bestBid) return reject('Verified two-sided bid/ask depth is missing or malformed.');
  if (executableDepth < quantity) return reject(`Executable depth ${executableDepth} is below required quantity ${quantity}.`);
  if (volume <= 0) return reject('Verified market volume is missing or zero.');
  if (tradingMode !== 'SHADOW' && requireOpenInterest && oi <= 0) return reject('Verified option open interest is missing or zero.');

  // P1 Data Gate: spread check - mode aware. A SHADOW *equity* quote must still be
  // genuinely executable market data: IEX snapshot quotes for NYSE names can carry
  // a stale one-sided bid (e.g. bid 249 vs last 258), producing a phantom multi-%
  // "spread" that is not a real book. Equity SHADOW therefore uses the same
  // absolute ceiling as LIVE; options keep the wider SHADOW ceiling (their genuine
  // spreads really are wider). Data-integrity gate, not a profitability/opinion
  // restriction on Shadow exploration (AGENTS: genuine fresh quotes only).
  const spreadUSD = +(bestAsk - bestBid).toFixed(2);
  const signalPrice = Number(quote.lastPrice);
  const spreadPct = signalPrice > 0 ? +((spreadUSD / signalPrice) * 100).toFixed(2) : 0;
  const maxSpreadPct = tradingMode === 'SHADOW'
    ? (requireOpenInterest ? SHADOW_MAX_BID_ASK_SPREAD_PCT : ABSOLUTE_MAX_BID_ASK_SPREAD_PCT)
    : ABSOLUTE_MAX_BID_ASK_SPREAD_PCT;
  if (spreadPct > maxSpreadPct) {
    return reject(`Spread ${spreadPct}% exceeds ${tradingMode} limit of ${maxSpreadPct}% (P1 data gate).`);
  }

  const fillPrice = depthFill(direction === 'BUY' ? sellLevels : buyLevels, quantity, direction);
  if (fillPrice === null) return reject('No full-quantity fill in verified depth.');

  return {
    approved: true,
    verificationStatus: 'VERIFIED_REAL_DEPTH',
    reason: `Fresh ${tradingMode} quote, instrument, liquidity, and executable depth verified (spread ${spreadPct}% <= ${maxSpreadPct}%).`,
    fillPrice,
    bestBid,
    bestAsk,
    executableDepth
  };
}
