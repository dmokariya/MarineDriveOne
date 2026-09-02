import type { QuoteDepth } from './executionModel';
import { depthFill } from './depthFill.js';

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
}): ExecutionQuoteEligibility {
  const { quote, direction, requireOpenInterest } = params;
  const quantity = Number(params.quantity);
  const nowMs = params.nowMs ?? Date.now();
  const maxQuoteAgeMs = params.maxQuoteAgeMs ?? 10_000;
  const bestBid = Number(quote?.depth?.buy?.[0]?.price) || 0;
  const bestAsk = Number(quote?.depth?.sell?.[0]?.price) || 0;
  const bidDepth = (quote?.depth?.buy || []).slice(0, 5).reduce((sum, level) => sum + Math.max(0, Number(level.quantity) || 0), 0);
  const askDepth = (quote?.depth?.sell || []).slice(0, 5).reduce((sum, level) => sum + Math.max(0, Number(level.quantity) || 0), 0);
  const executableDepth = direction === 'BUY' ? askDepth : bidDepth;
  const timestampMs = Number(quote?.timestampMs) || 0;
  const quoteAgeMs = nowMs - timestampMs;
  const volume = Number(quote?.volume) || 0;
  const oi = Number(quote?.oi) || 0;
  const lotSize = Number(quote?.lotSize) || 0;

  const reject = (reason: string): ExecutionQuoteEligibility => ({
    approved: false,
    verificationStatus: 'UNVERIFIED_NO_TRADE',
    reason,
    fillPrice: 0,
    bestBid,
    bestAsk,
    executableDepth
  });

  if (quote?.source !== 'ZERODHA_KITE_LIVE') return reject('Verified Zerodha quote source is required.');
  if (!quote?.instrumentToken) return reject('Verified instrument token is missing.');
  if (!Number.isInteger(lotSize) || lotSize <= 0) return reject('Verified instrument lot size is missing.');
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity % lotSize !== 0) return reject('Order quantity is not a positive whole-lot multiple.');
  if (timestampMs <= 0 || quoteAgeMs < 0 || quoteAgeMs > maxQuoteAgeMs) return reject('Verified quote is missing, future-dated, or stale.');
  if (Number(quote.lastPrice) <= 0) return reject('Verified last price is missing or zero.');
  if (bestBid <= 0 || bestAsk <= 0 || bestAsk < bestBid) return reject('Verified two-sided bid/ask depth is missing or malformed.');
  if (executableDepth < quantity) return reject(`Executable depth ${executableDepth} is below required quantity ${quantity}.`);
  if (volume <= 0) return reject('Verified market volume is missing or zero.');
  if (requireOpenInterest && oi <= 0) return reject('Verified option open interest is missing or zero.');
  const fillPrice = depthFill(direction === 'BUY' ? quote?.depth?.sell : quote?.depth?.buy, quantity, direction);
  if (fillPrice === null) return reject('No full-quantity fill in verified depth.');

  return {
    approved: true,
    verificationStatus: 'VERIFIED_REAL_DEPTH',
    reason: 'Fresh Zerodha quote, instrument, liquidity, and executable depth verified.',
    fillPrice,
    bestBid,
    bestAsk,
    executableDepth
  };
}
