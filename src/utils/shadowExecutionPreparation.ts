import { ActivePosition, LiveTradeSignal } from '../types.js';
import { normalizeQuantityToLot } from './shadowEvidence.js';
import { evaluateExecutionQuoteEligibility } from './executionEligibility.js';
import { validEntryLevels } from './signalActionLevels.js';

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

  const quantity = Number.isInteger(resolvedLotSize) && resolvedLotSize > 0
    ? (normalizeQuantityToLot(requestedQuantity, resolvedLotSize) || resolvedLotSize)
    : (Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1);

  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT' || /(?:CE|PE)$/i.test((signal.zerodhaPayload?.tradingsymbol || signal.symbol).replace(/\s+/g, ''));
  
  const eligibility = evaluateExecutionQuoteEligibility({
    quote,
    direction: signal.direction,
    quantity,
    requireOpenInterest: isOption,
    nowMs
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
      tgPrice: 0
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
    tgPrice
  };
}

export interface PreparedShadowExit {
  hasVerifiedExitEvidence: boolean;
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
  const isOption = /(?:CE|PE)$/i.test((pos.tradingsymbol || pos.symbol).replace(/\s+/g, ''));

  const exitEligibility = evaluateExecutionQuoteEligibility({
    quote,
    direction: exitDirection,
    quantity: pos.quantity,
    requireOpenInterest: isOption,
    nowMs
  });

  const hasVerifiedExitEvidence =
    exitEligibility.approved &&
    Boolean(exitInstrumentToken) &&
    String(exitInstrumentToken) === String(pos.instrumentToken);

  const executableExitPrice = hasVerifiedExitEvidence ? exitEligibility.fillPrice : pos.currentPrice;
  const resolvedReason = customReasonText || 'MANUAL_SQUAREOFF';
  const exitReason = hasVerifiedExitEvidence ? resolvedReason : `${resolvedReason} [EXECUTION_UNVERIFIED]`;

  return {
    hasVerifiedExitEvidence,
    executableExitPrice,
    exitReason,
    exitInstrumentToken,
    bidPriceAtExit: Number(bestBid) > 0 ? Number(bestBid) : undefined,
    askPriceAtExit: Number(bestAsk) > 0 ? Number(bestAsk) : undefined,
    executableDepthAtExit: hasVerifiedExitEvidence ? exitEligibility.executableDepth : 0,
    exitQuoteTimestampMs
  };
}
