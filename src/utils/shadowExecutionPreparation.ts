import { ActivePosition, LiveTradeSignal } from '../types.js';
import { normalizeQuantityToLot } from './shadowEvidence.js';
import { evaluateExecutionQuoteEligibility } from './executionEligibility.js';
import { validEntryLevels } from './signalActionLevels.js';
import { parseOCCSymbol, US_OPTION_LOT_SIZE } from './occOptionParser.js';

/** MD-XSECT-EXIT-01: NBBO exit evidence must be at most this old. */
const NBBO_EXIT_MAX_AGE_MS = 10_000;

/**
 * Equity SHADOW position sizing (SHADOW-only). The equity signal carries lot=1, so
 * the previous logic opened a SINGLE share — making equity evidence near-meaningless
 * (1 share of a $900 stock vs a $10 stock) and its R multiples meaningless. Size
 * equities by a bounded target notional so equity evidence is comparable to options
 * in capital terms. Options are unchanged (canonical shares = contracts × 100).
 */
const SHADOW_EQUITY_NOTIONAL_USD = 1000;
const SHADOW_EQUITY_MAX_SHARES = 1000;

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

  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT' || isOptionSymbolLabel(signal.zerodhaPayload?.tradingsymbol || signal.symbol);

  let quantity: number;
  if (!isOption && (!Number.isInteger(resolvedLotSize) || resolvedLotSize <= 1)) {
    // Equity SHADOW: bounded target-notional sizing (was a single share).
    const px = Number(quote?.lastPrice) || 0;
    quantity = px > 0
      ? Math.max(1, Math.min(SHADOW_EQUITY_MAX_SHARES, Math.floor(SHADOW_EQUITY_NOTIONAL_USD / px)))
      : (Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1);
  } else {
    quantity = Number.isInteger(resolvedLotSize) && resolvedLotSize > 0
      ? (normalizeQuantityToLot(requestedQuantity, resolvedLotSize) || resolvedLotSize)
      : (Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1);
  }
  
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
  /** MD-XSECT-EXIT-01: which quote class verified the exit (observability). */
  exitQuoteProvenance?: 'TRADE' | 'NBBO';
}

export function prepareShadowPositionExit(
  pos: ActivePosition,
  quote: any,
  customReasonText?: string,
  nowMs: number = Date.now(),
  opts: { allowNbboExit?: boolean } = {}
): PreparedShadowExit {
  const bestBid = quote?.depth?.buy?.[0]?.price;
  const bestAsk = quote?.depth?.sell?.[0]?.price;
  let exitQuoteTimestampMs = Number(quote?.timestampMs) || 0;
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

  let verifiedByNbbo = false;
  let nbboExitPrice = 0;
  let nbboExitDepth = 0;

  // MD-XSECT-EXIT-01: an illiquid option often has a fresh, two-sided, size-backed
  // OPRA NBBO while its last trade is stale, so the trade-based gate blocks an
  // exit forever. When the caller explicitly allows it, a fresh NBBO may serve as
  // EXIT evidence: the position is closed at the executable side (sell a long at
  // the bid, buy back a short at the ask) and the exit is stamped with the NBBO
  // timestamp so it can be verified. Entry trust is untouched.
  if (!exitEligibility.approved && opts.allowNbboExit === true && quote?.nbboTrusted === true && tokenMatches) {
    const level = exitDirection === 'SELL' ? quote?.depth?.buy?.[0] : quote?.depth?.sell?.[0];
    const lotMultiplier = isOption && Number(quote?.lotSize) === US_OPTION_LOT_SIZE ? US_OPTION_LOT_SIZE : 1;
    const levelPrice = Number(level?.price) || 0;
    const levelDepth = (Number(level?.quantity) || 0) * lotMultiplier;
    const nbboTs = Number(quote?.nbboTimestampMs) || Number(quote?.timestampMs) || 0;
    if (levelPrice > 0 && levelDepth >= pos.quantity && nbboTs > 0 && nowMs - nbboTs <= NBBO_EXIT_MAX_AGE_MS) {
      verifiedByNbbo = true;
      nbboExitPrice = levelPrice;
      nbboExitDepth = levelDepth;
      exitQuoteTimestampMs = nbboTs;
    }
  }

  const hasVerifiedExitEvidence = (exitEligibility.approved || verifiedByNbbo) && tokenMatches;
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
    executableExitPrice: verifiedByNbbo ? nbboExitPrice : exitEligibility.fillPrice,
    exitReason: resolvedReason,
    exitInstrumentToken,
    bidPriceAtExit: Number(bestBid) > 0 ? Number(bestBid) : undefined,
    askPriceAtExit: Number(bestAsk) > 0 ? Number(bestAsk) : undefined,
    executableDepthAtExit: verifiedByNbbo ? nbboExitDepth : exitEligibility.executableDepth,
    exitQuoteTimestampMs,
    exitQuoteProvenance: verifiedByNbbo ? 'NBBO' : 'TRADE'
  };
}
