import { ActivePosition, LiveTradeSignal } from '../types.js';
import { normalizeQuantityToLot } from './shadowEvidence.js';
import { evaluateExecutionQuoteEligibility } from './executionEligibility.js';
import { validEntryLevels } from './signalActionLevels.js';
import { parseOCCSymbol } from './occOptionParser.js';

/**
 * US option detection (GGMD-05): OCC parser first, CE/PE suffix as a legacy
 * fallback. Never guesses option-ness from an arbitrary symbol.
 */
function isOptionSymbolLabel(symbol: string | undefined): boolean {
  const s = (symbol || '').replace(/\s+/g, '');
  if (!s) return false;
  if (parseOCCSymbol(s).isValid) return true;
  return /(?:CE|PE)$/i.test(s);
}

export interface PreparedShadowEntry {
  approved: boolean;
  blockReason?: string;
  fillPrice: number;
  currentLtp: number;
  bestBid?: number;
  bestAsk?: number;
  quantity: number;
  resolvedLotSize?: number;
  instrumentToken?: string | number;
  entryQuoteTimestampMs: number;
  executableDepth: number;
  slPrice: number;
  tgPrice: number;
  /**
   * Provenance of the execution quote, taken from the quote itself. Only a
   * genuine `ALPACA_LIVE` quote may be recorded as such; anything else fails
   * closed to `SHADOW_SIMULATED` so an unverified quote can never be relabelled
   * as trusted evidence.
   */
  quoteSource: 'ALPACA_LIVE' | 'SHADOW_SIMULATED';
}

export function prepareShadowPositionEntry(
  signal: LiveTradeSignal,
  quote: any,
  nowMs: number = Date.now()
): PreparedShadowEntry {
  const currentLtp = quote?.lastPrice || 0;
  const bestAsk = quote?.depth?.sell?.[0]?.price;
  const bestBid = quote?.depth?.buy?.[0]?.price;
  const entryQuoteTimestampMs = Number(quote?.timestampMs) || 0;
  const instrumentToken = quote?.instrumentToken;
  const resolvedLotSize = Number(quote?.lotSize);
  const requestedQuantity = Number(signal.zerodhaPayload?.quantity);
  const quoteSource = quote?.source === 'ALPACA_LIVE' ? ('ALPACA_LIVE' as const) : ('SHADOW_SIMULATED' as const);

  const quantity = Number.isInteger(resolvedLotSize) && resolvedLotSize > 0
    ? (normalizeQuantityToLot(requestedQuantity, resolvedLotSize) || resolvedLotSize)
    : (Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1);

  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT' || isOptionSymbolLabel(signal.zerodhaPayload?.tradingsymbol || signal.symbol);
  
  const eligibility = evaluateExecutionQuoteEligibility({
    quote,
    direction: signal.direction,
    quantity,
    requireOpenInterest: isOption,
    nowMs,
    tradingMode: 'SHADOW'
  });

  if (!eligibility.approved) {
    return {
      approved: false,
      blockReason: eligibility.reason,
      fillPrice: currentLtp,
      currentLtp,
      bestBid,
      bestAsk,
      quantity,
      resolvedLotSize: Number.isInteger(resolvedLotSize) && resolvedLotSize > 0 ? resolvedLotSize : undefined,
      instrumentToken,
      entryQuoteTimestampMs,
      executableDepth: eligibility.executableDepth,
      slPrice: 0,
      tgPrice: 0,
      quoteSource
    };
  }

  const realisticFillPrice = eligibility.fillPrice;
  const slPrice = signal.stopLossPrice > 0 ? signal.stopLossPrice : +(signal.direction === 'BUY' ? realisticFillPrice * 0.90 : realisticFillPrice * 1.10).toFixed(2);
  const tgPrice = signal.targetPrice > 0 ? signal.targetPrice : +(signal.direction === 'BUY' ? realisticFillPrice * 1.15 : realisticFillPrice * 0.85).toFixed(2);

  return {
    approved: validEntryLevels(signal.direction, realisticFillPrice, slPrice, tgPrice),
    blockReason: validEntryLevels(signal.direction, realisticFillPrice, slPrice, tgPrice)
      ? undefined : 'Invalid target/stop geometry for executable fill; refresh the setup.',
    fillPrice: realisticFillPrice,
    currentLtp,
    bestBid,
    bestAsk,
    quantity,
    resolvedLotSize: Number.isInteger(resolvedLotSize) && resolvedLotSize > 0 ? resolvedLotSize : undefined,
    instrumentToken,
    entryQuoteTimestampMs,
    executableDepth: eligibility.executableDepth,
    slPrice,
    tgPrice,
    quoteSource
  };
}

export interface PreparedShadowExit {
  /** true only when a fresh, matching, executable opposite-side quote exists */
  approved: boolean;
  /** set when approved=false — why the exit was deferred */
  blockReason?: string;
  hasVerifiedExitEvidence: boolean;
  /** 0 when blocked — no invented close price */
  executableExitPrice: number;
  exitReason: string;
  exitInstrumentToken?: string | number;
  bidPriceAtExit?: number;
  askPriceAtExit?: number;
  executableDepthAtExit: number;
  exitQuoteTimestampMs: number;
}

export function prepareShadowPositionExit(
  pos: ActivePosition,
  quote: any,
  customReasonText?: string,
  nowMs: number = Date.now()
): PreparedShadowExit {
  const bestBid = quote?.depth?.buy?.[0]?.price;
  const bestAsk = quote?.depth?.sell?.[0]?.price;
  const exitQuoteTimestampMs = Number(quote?.timestampMs) || 0;
  const exitInstrumentToken = quote?.instrumentToken;
  const exitDirection = pos.direction === 'BUY' ? 'SELL' : 'BUY';
  const isOption = isOptionSymbolLabel(pos.tradingsymbol || pos.symbol);

  const exitEligibility = evaluateExecutionQuoteEligibility({
    quote,
    direction: exitDirection,
    quantity: pos.quantity,
    requireOpenInterest: isOption,
    nowMs,
    tradingMode: 'SHADOW'
  });

  const tokenMatches =
    Boolean(exitInstrumentToken) &&
    String(exitInstrumentToken) === String(pos.instrumentToken);

  const hasVerifiedExitEvidence = exitEligibility.approved && tokenMatches;
  const resolvedReason = customReasonText || 'MANUAL_SQUAREOFF';

  // GGMD-05: an unverified exit is a blocked/deferred exit, NOT a fallback
  // close at pos.currentPrice. No price is invented; the caller must keep the
  // position open and retry when a fresh executable quote arrives.
  if (!hasVerifiedExitEvidence) {
    const blockReason = !exitEligibility.approved
      ? (exitEligibility.reason || 'No fresh executable quote for exit')
      : 'Quote instrument token does not match the position token.';
    return {
      approved: false,
      blockReason,
      hasVerifiedExitEvidence: false,
      executableExitPrice: 0,
      exitReason: `${resolvedReason} [EXECUTION_DEFERRED]`,
      exitInstrumentToken,
      bidPriceAtExit: Number(bestBid) > 0 ? Number(bestBid) : undefined,
      askPriceAtExit: Number(bestAsk) > 0 ? Number(bestAsk) : undefined,
      executableDepthAtExit: 0,
      exitQuoteTimestampMs
    };
  }

  return {
    approved: true,
    hasVerifiedExitEvidence: true,
    executableExitPrice: exitEligibility.fillPrice,
    exitReason: resolvedReason,
    exitInstrumentToken,
    bidPriceAtExit: Number(bestBid) > 0 ? Number(bestBid) : undefined,
    askPriceAtExit: Number(bestAsk) > 0 ? Number(bestAsk) : undefined,
    executableDepthAtExit: exitEligibility.executableDepth,
    exitQuoteTimestampMs
  };
}
