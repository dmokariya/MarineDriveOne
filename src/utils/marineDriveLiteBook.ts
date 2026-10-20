// src/utils/marineDriveLiteBook.ts
// MD-LITE-01: isolated LITE_V1 Shadow book stepper (US/Alpaca).
//
// Runs a SECOND, fully isolated book over the SAME market data, reusing the exact
// canonical helpers the FULL server executor uses (execution-eligibility gate,
// candidate policy, portfolio risk governor, risk guardian, shadow-evidence
// preparation). It differs only in the strategy universe (5 families) and its own
// bounded state. It NEVER touches FULL positions, LIVE, or the risk stores, and its
// evidence is tagged LITE_V1 in a separate store.
//
// PURE: no I/O, deterministic given (state, candidates, quotes, nowMs). The caller
// persists state/evidence.

import type { ActivePosition, LiveTradeSignal } from '../types.js';
import { lookupLiveQuote } from './quoteLookup.js';
import { evaluateExecutionQuoteEligibility } from './executionEligibility.js';
import { evaluateAutoTraderCandidatePolicy, isAutoTraderSignalLifecycleEligible } from './autoTraderCandidatePolicy.js';
import { prepareShadowPositionEntry, prepareShadowPositionExit } from './shadowExecutionPreparation.js';
import { evaluatePortfolioRiskGovernor } from './portfolioRiskGovernor.js';
import { evaluateAllOpenPositionsRisk } from './positionRiskGuardian.js';
import { normalizeQuantityToLot } from './shadowEvidence.js';
import { deriveEvidenceDimensions } from './evidenceDimensions.js';
import { EVIDENCE_CONFIG_FREEZE_VERSION } from './outcomeProvenance.js';
import { calculateTransactionCosts } from './riskGate.js';
import { etDateKey, etMinutesOfDay } from './etClock.js';
import { parseOCCSymbol } from './occOptionParser.js';
import { getStrategyMaxHoldingMins } from './strategyRegistry.js';
import { LITE_POLICY_VERSION, isLiteStrategy } from './marineDriveLitePolicy.js';
import {
  buildDispositionFunnel,
  classifyAutoTraderDisposition,
  type AutoTraderDisposition,
  type DispositionEntry,
  type DispositionFunnel
} from './autoTraderDisposition.js';

export const LITE_BOOK_VERSION = 'MD_LITE_BOOK_V1';
export const LITE_ID_PREFIX = 'POS_LITE_';
// Shadow-only LITE book capacity. Raised to match FULL so LITE also gathers
// broad evidence; bounded by the same free-tier guard.
export const LITE_MAX_POSITIONS = 100;
export const LITE_MAX_CLOSED = 500;

export interface LiteOutcomeRecord {
  id: string;
  book: 'LITE';
  decisionPolicy: 'LITE_V1';
  strategyVersion: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  grossPnlUSD: number;
  netPnlUSD: number;
  costsUSD: number;
  rMultiple: number;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  openedAtMs: number;
  closedAtMs: number;
  exitReason: string;
  quoteSource: string;
  evidenceProof: {
    direction: 'BUY' | 'SELL';
    openedAtMs: number;
    instrumentToken: string | number;
    exitInstrumentToken: string | number;
    lotSizeAtEntry: number;
    bidPriceAtEntry: number;
    askPriceAtEntry: number;
    executableDepthAtEntry: number;
    bidPriceAtExit: number;
    askPriceAtExit: number;
    executableDepthAtExit: number;
    entryQuoteTimestampMs: number;
    exitQuoteTimestampMs: number;
  };
}

export interface LiteBookState {
  positions: ActivePosition[];
  seq: number;
}

export interface LiteStepInput {
  atMs: number;
  state: LiteBookState;
  candidates: readonly LiveTradeSignal[];
  quotes: Record<string, any>;
  maxPositions?: number;
}

export interface LiteStepResult {
  state: LiteBookState;
  opened: ActivePosition[];
  closed: LiteOutcomeRecord[];
  rejections: Array<{ symbol: string; reason: string }>;
  liteCandidates: number;
  /** Expired option contracts removed from the open book (no fabricated P&L). */
  reapedExpired: number;
  /** Phase 1: normalized LITE-book disposition funnel (observability only). */
  disposition: DispositionFunnel;
}

export function emptyLiteBookState(): LiteBookState {
  return { positions: [], seq: 0 };
}

/**
 * True when an OPEN LITE position is an OCC option whose expiry instant has
 * passed. Expired contracts have no executable quote, so they can never take a
 * verified exit; they must be reaped from the open book (never priced).
 */
export function isExpiredLitePosition(pos: Partial<ActivePosition>, nowMs: number): boolean {
  const parsed = parseOCCSymbol(String(pos.tradingsymbol || pos.symbol || ''));
  if (!parsed.isValid) return false;
  const expiryMs = parsed.expirationDate.getTime();
  return Number.isFinite(expiryMs) && expiryMs < nowMs;
}

function isOptionSignal(signal: LiveTradeSignal): boolean {
  if (signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT') return true;
  return parseOCCSymbol(String(signal.zerodhaPayload?.tradingsymbol || signal.symbol)).isValid;
}

function buildLitePosition(
  signal: LiveTradeSignal,
  quote: any,
  prep: ReturnType<typeof prepareShadowPositionEntry>,
  quantity: number,
  nowMs: number,
  seq: number,
  risk: { decision: string; portfolioHeatPctAfter: number; candidateRiskUSD: number; reasonCodes: string[] }
): ActivePosition {
  const entryNonce = `${nowMs}_${seq}`;
  const timestamp = new Date(nowMs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  return {
    id: `${LITE_ID_PREFIX}${entryNonce}`,
    orderId: `LITE_${entryNonce}`,
    symbol: signal.symbol,
    tradingsymbol: signal.zerodhaPayload?.tradingsymbol || signal.symbol,
    exchange: (quote.exchange || signal.zerodhaPayload?.exchange || 'NASDAQ') as ActivePosition['exchange'],
    direction: signal.direction,
    quantity,
    lotSizeAtEntry: prep.resolvedLotSize || quantity,
    entryPrice: prep.fillPrice,
    currentPrice: prep.currentLtp,
    highestPriceReached: prep.fillPrice,
    lowestPriceReached: prep.fillPrice,
    stopLossPrice: prep.slPrice,
    initialStopLossPrice: prep.slPrice,
    isBreakevenLocked: false,
    targetPrice: prep.tgPrice,
    trailingStopLossPrice: prep.slPrice,
    trailingDistancePct: 5.0,
    status: 'OPEN',
    mode: 'SHADOW',
    isPaper: true,
    origin: 'AUTO',
    strategyVersion: signal.strategyVersion || 'SHADOW_EXPLORATION_V1',
    executionStrategyTag: signal.executionStrategyTag || 'SINGLE_DIRECTIONAL',
    legRoleTag: signal.legRoleTag,
    comboGroupId: signal.comboGroupId,
    isDualLeg: false,
    isOptionSell: signal.direction === 'SELL' && isOptionSignal(signal),
    underlyingSymbol: signal.underlyingSymbol,
    winProbabilityPct: Number.isFinite(signal.winProbabilityPct as number) ? (signal.winProbabilityPct as number) : 0,
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    pnlInR: 0,
    mfe: 0,
    mae: 0,
    mfePct: 0,
    maePct: 0,
    mfeR: 0,
    maeR: 0,
    distanceToSL: +(Math.abs(prep.currentLtp - prep.slPrice)).toFixed(2),
    distanceToTarget: +(Math.abs(prep.tgPrice - prep.currentLtp)).toFixed(2),
    timestamp,
    openedAtMs: nowMs,
    holdingTimeMins: 0,
    maxAllowedMins: getStrategyMaxHoldingMins(signal.strategyVersion),
    durationFormatted: '00:00',
    isLtpAvailable: true,
    isStale: false,
    instrumentToken: prep.instrumentToken,
    expiryDate: quote.expiry,
    bidPriceAtEntry: prep.bestBid,
    askPriceAtEntry: prep.bestAsk,
    executableDepthAtEntry: prep.executableDepth,
    entryQuoteTimestampMs: prep.entryQuoteTimestampMs,
    quoteSource: prep.quoteSource,
    signalId: signal.id,
    decisionId: `DEC_LITE_${entryNonce}_${signal.symbol}`,
    entryTimeContext: {
      predictionVersion: 'entry-model-2026-08-31',
      marketRegime: signal.marketRegime,
      spreadPct: signal.spreadPct,
      goldenGateScore: signal.goldenGateScore,
      confidenceLevel: signal.confidenceLevel,
      portfolioRiskGovernor: {
        decision: risk.decision,
        portfolioHeatPctAfter: risk.portfolioHeatPctAfter,
        candidateRiskUSD: risk.candidateRiskUSD,
        reasonCodes: risk.reasonCodes,
        learningOverrideAllowed: false
      }
    }
  } as ActivePosition;
}

function buildLiteOutcome(position: ActivePosition, exitPrice: number, exitReason: string, nowMs: number): LiteOutcomeRecord | null {
  const quantity = Number(position.quantity) || 0;
  const entryPrice = Number(position.entryPrice) || 0;
  if (quantity <= 0 || entryPrice <= 0 || exitPrice <= 0) return null;
  if (!position.exitInstrumentToken || !position.bidPriceAtExit || !position.askPriceAtExit) return null;

  const priceDiff = position.direction === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const grossPnl = +(priceDiff * quantity).toFixed(2);
  const isOption = parseOCCSymbol(String(position.tradingsymbol || position.symbol)).isValid;
  const costs = +calculateTransactionCosts(entryPrice, exitPrice, quantity, isOption ? 'OPTION' : 'EQUITY_INTRADAY', 'OPRA').totalCostUSD.toFixed(2);
  const netPnl = +(grossPnl - costs).toFixed(2);
  const stop = Number(position.stopLossPrice || position.initialStopLossPrice) || (position.direction === 'BUY' ? entryPrice * 0.95 : entryPrice * 1.05);
  const entryRisk = Math.max(0.1, Math.abs(entryPrice - stop)) * quantity;
  const rMultiple = entryRisk > 0 ? +(netPnl / entryRisk).toFixed(2) : 0;
  const result: LiteOutcomeRecord['result'] = Math.abs(netPnl) <= 10 ? 'BREAKEVEN' : netPnl > 10 ? 'WIN' : 'LOSS';
  const dims = deriveEvidenceDimensions({
    symbol: position.symbol,
    exchange: position.exchange,
    direction: position.direction,
    isOptionSell: position.isOptionSell,
    expiryDate: position.expiryDate
  });

  return {
    id: `lite-${position.id}`,
    book: 'LITE',
    decisionPolicy: 'LITE_V1',
    strategyVersion: position.strategyVersion || 'SHADOW_EXPLORATION_V1',
    symbol: position.symbol,
    direction: position.direction,
    quantity,
    entryPrice,
    exitPrice,
    grossPnlUSD: grossPnl,
    netPnlUSD: netPnl,
    costsUSD: costs,
    rMultiple,
    result,
    openedAtMs: Number(position.openedAtMs),
    closedAtMs: nowMs,
    exitReason,
    quoteSource: position.quoteSource || 'SHADOW_SIMULATED',
    evidenceProof: {
      direction: position.direction,
      openedAtMs: Number(position.openedAtMs),
      instrumentToken: position.instrumentToken!,
      exitInstrumentToken: position.exitInstrumentToken,
      lotSizeAtEntry: Number(position.lotSizeAtEntry),
      bidPriceAtEntry: Number(position.bidPriceAtEntry),
      askPriceAtEntry: Number(position.askPriceAtEntry),
      executableDepthAtEntry: Number(position.executableDepthAtEntry),
      bidPriceAtExit: Number(position.bidPriceAtExit),
      askPriceAtExit: Number(position.askPriceAtExit),
      executableDepthAtExit: Number(position.executableDepthAtExit),
      entryQuoteTimestampMs: Number(position.entryQuoteTimestampMs),
      exitQuoteTimestampMs: Number(position.exitQuoteTimestampMs)
    }
  };
}

/**
 * Advance the isolated LITE book one cycle. Entries use only LITE-universe
 * candidates; exits reuse the canonical risk guardian. Bounded by `maxPositions`.
 */
export function stepLiteBook(input: LiteStepInput): LiteStepResult {
  const { atMs, quotes } = input;
  const maxPositions = Math.max(1, Math.min(LITE_MAX_POSITIONS, input.maxPositions ?? LITE_MAX_POSITIONS));
  const positions = [...input.state.positions];
  const rejections: Array<{ symbol: string; reason: string }> = [];
  const opened: ActivePosition[] = [];
  const closed: LiteOutcomeRecord[] = [];
  // Reap expired OCC contracts BEFORE exits/entries. An expired contract has no
  // executable quote, so the exit path can never close it; without this it would
  // occupy a LITE slot forever (observed 49 dead slots / 22-day-old positions).
  // Removal is accounting-only: no exit price or P&L is invented.
  const reapedExpired: Array<{ symbol: string; reason: string }> = [];
  for (let i = positions.length - 1; i >= 0; i -= 1) {
    const pos = positions[i];
    if (pos.status !== 'OPEN' || !isExpiredLitePosition(pos, atMs)) continue;
    const parsed = parseOCCSymbol(String(pos.tradingsymbol || pos.symbol || ''));
    reapedExpired.push({
      symbol: pos.symbol,
      reason: `EXPIRED_CONTRACT_REAPED:${parsed.expirationDateStr || 'expired'}`
    });
    positions.splice(i, 1);
  }
  rejections.push(...reapedExpired);
  let seq = input.state.seq;

  const allCandidates = input.candidates || [];
  const liteCandidates = allCandidates.filter((c) => isLiteStrategy(c.strategyVersion));
  const nonLiteCandidates = allCandidates.filter((c) => !isLiteStrategy(c.strategyVersion));
  // Every candidate from the shared market snapshot gets an explicit disposition.
  // FULL-only strategies are outside the LITE_V1 universe, not silently dropped.
  const entryDispositions: DispositionEntry[] = nonLiteCandidates.map((c) => ({
    symbol: c.symbol,
    disposition: 'NOT_SELECTED_RANKING',
    reason: 'Outside LITE_V1 strategy universe (FULL-only candidate).',
    stage: 'ranking',
    strategyVersion: c.strategyVersion,
    direction: c.direction
  }));
  let liteEligibleCount = 0;

  // ── Exits first (free capacity), reusing the canonical risk guardian ─────────
  const openSymbolsBefore = new Set(positions.map((p) => p.symbol.toUpperCase()));
  const { updatedPositions, triggeredExits } = evaluateAllOpenPositionsRisk(positions, quotes);
  if (updatedPositions && updatedPositions.length > 0) {
    const updateMap = new Map(updatedPositions.map((u) => [u.id, u]));
    for (const pos of positions) {
      const update = updateMap.get(pos.id);
      if (!update) continue;
      pos.trailingStopLossPrice = update.trailingStopLossPrice || pos.trailingStopLossPrice;
      pos.isBreakevenLocked = update.isBreakevenLocked ?? pos.isBreakevenLocked;
      pos.breakevenLockedPrice = update.breakevenLockedPrice;
      pos.holdingTimeMins = update.holdingTimeMins ?? pos.holdingTimeMins;
    }
  }
  const closedIds = new Set<string>();
  for (const exit of triggeredExits) {
    const pos = positions.find((p) => p.id === exit.position.id);
    if (!pos || pos.status !== 'OPEN') continue;
    const quote = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    const prepExit = prepareShadowPositionExit(pos, quote, exit.exitReason, atMs);
    if (!prepExit.approved || !prepExit.hasVerifiedExitEvidence) {
      rejections.push({ symbol: pos.symbol, reason: `EXIT_DEFERRED:${prepExit.blockReason || 'no verified exit quote'}` });
      continue;
    }
    pos.currentPrice = prepExit.executableExitPrice;
    pos.exitInstrumentToken = prepExit.exitInstrumentToken;
    pos.bidPriceAtExit = prepExit.bidPriceAtExit;
    pos.askPriceAtExit = prepExit.askPriceAtExit;
    pos.executableDepthAtExit = prepExit.executableDepthAtExit;
    pos.exitQuoteTimestampMs = prepExit.exitQuoteTimestampMs;
    pos.status = 'CLOSED';
    pos.exitReason = prepExit.exitReason;
    const outcome = buildLiteOutcome(pos, prepExit.executableExitPrice, prepExit.exitReason, atMs);
    if (!outcome) {
      pos.status = 'OPEN';
      rejections.push({ symbol: pos.symbol, reason: 'OUTCOME_BUILD_FAILED' });
      continue;
    }
    closed.push(outcome);
    closedIds.add(pos.id);
  }
  const remaining = positions.filter((p) => !closedIds.has(p.id));

  // ── Entries: only LITE-universe candidates, canonical gates, bounded ─────────
  const pushEntry = (
    sig: LiveTradeSignal,
    disposition: AutoTraderDisposition,
    reason: string,
    stage: DispositionEntry['stage'],
    legacyReason?: string
  ) => {
    entryDispositions.push({ symbol: sig.symbol, disposition, reason, stage, strategyVersion: sig.strategyVersion, direction: sig.direction });
    if (legacyReason) rejections.push({ symbol: sig.symbol, reason: legacyReason });
  };
  let capacityReached = false;
  for (const sig of liteCandidates) {
    if (capacityReached || remaining.length >= maxPositions) {
      capacityReached = true;
      pushEntry(sig, 'REJECTED_CAPACITY', 'LITE book at maximum open positions.', 'capacity', 'CAPACITY:LITE book at max positions');
      continue;
    }
    const sym = sig.symbol.toUpperCase();
    if (remaining.some((p) => p.symbol.toUpperCase() === sym)) {
      pushEntry(sig, 'DUPLICATE_EXISTING_POSITION', 'Symbol already open in LITE book.', 'gate', 'DUPLICATE:already open');
      continue;
    }

    const expMs = sig.expiresAtMs || ((sig.generatedAtMs || (atMs - 180000)) + (sig.validDurationMins || 15) * 60000);
    if (!isAutoTraderSignalLifecycleEligible('SHADOW', sig.status, expMs, atMs)) {
      const disposition: AutoTraderDisposition = atMs >= expMs ? 'REJECTED_EXPIRED' : 'REJECTED_LIFECYCLE';
      pushEntry(sig, disposition, atMs >= expMs ? 'Signal expired.' : 'Signal lifecycle ineligible.', 'gate', 'LIFECYCLE_INELIGIBLE');
      continue;
    }

    const candidateQuote = lookupLiveQuote(sig.symbol, sig.zerodhaPayload?.tradingsymbol, quotes);
    const lotSize = Number(candidateQuote?.lotSize) || 0;
    const requestedQuantity = Number(sig.zerodhaPayload?.quantity) || lotSize || 1;
    const quantity = Number.isInteger(lotSize) && lotSize > 0
      ? (normalizeQuantityToLot(requestedQuantity, lotSize) || lotSize)
      : requestedQuantity;
    const isOption = isOptionSignal(sig);

    const executionEligibility = evaluateExecutionQuoteEligibility({
      quote: candidateQuote as any,
      direction: sig.direction,
      quantity,
      requireOpenInterest: isOption,
      nowMs: atMs,
      tradingMode: 'SHADOW'
    });
    if (!executionEligibility.approved) {
      const reason = executionEligibility.reason || 'not executable';
      pushEntry(sig, classifyAutoTraderDisposition(reason), reason, 'gate', `QUOTE:${reason}`);
      continue;
    }

    const candidatePolicy = evaluateAutoTraderCandidatePolicy({
      mode: 'SHADOW',
      executionQuoteApproved: executionEligibility.approved,
      signalExecutionApproved: sig.executionVerdict === 'EXECUTE_ORDER',
      strategyMatched: true,
      strategyQualified: sig.isStrategyQualified,
      isMustTakeTrade: sig.isMustTakeTrade,
      isBadTradeWarning: sig.isBadTradeWarning,
      economicallyUnattractive: sig.economicallyUnattractive,
      isCounterTrend: sig.isCounterTrend,
      netExpectedValueUSD: sig.netExpectedValueUSD ?? sig.likelihoodCalculation?.expectedValueUSD ?? 0,
      delta: sig.greeks?.delta,
      goldenGateScore: sig.goldenGateScore,
      winProbabilityPct: sig.winProbabilityPct,
      strategyVersion: sig.strategyVersion,
      etMinutes: etMinutesOfDay(atMs),
      isOption,
      spreadPct: sig.spreadPct
    });
    if (!candidatePolicy.qualified) {
      const reason = candidatePolicy.reason || 'not qualified';
      pushEntry(sig, classifyAutoTraderDisposition(reason), reason, 'gate', `POLICY:${reason}`);
      continue;
    }
    liteEligibleCount += 1;

    const prep = prepareShadowPositionEntry(sig, candidateQuote, atMs);
    if (!prep.approved) {
      pushEntry(sig, 'REJECTED_EXECUTION', prep.blockReason || 'Entry preparation not approved.', 'execution', `ENTRY:${prep.blockReason || 'not approved'}`);
      continue;
    }

    const riskResult = evaluatePortfolioRiskGovernor({
      mode: 'SHADOW',
      activePositions: remaining,
      candidate: {
        symbol: sig.symbol,
        underlying: sig.underlyingSymbol,
        direction: sig.direction,
        optionStyle: sig.optionStyle,
        entryPrice: prep.fillPrice,
        stopLossPrice: prep.slPrice,
        quantity: prep.quantity,
        lotSize: prep.resolvedLotSize,
        strategyVersion: sig.strategyVersion,
        eventState: sig.eventState,
        spreadPct: sig.spreadPct,
        liquidityVerified: prep.executableDepth >= prep.quantity
      }
    });
    if (!riskResult.approved) {
      pushEntry(sig, 'REJECTED_RISK', riskResult.decision || 'Portfolio Risk Governor rejected entry.', 'execution', `RISK:${riskResult.decision || 'rejected'}`);
      continue;
    }

    seq += 1;
    const position = buildLitePosition(sig, candidateQuote, prep, riskResult.adjustedQuantity || prep.quantity, atMs, seq, {
      decision: riskResult.decision,
      portfolioHeatPctAfter: riskResult.portfolioHeatPctAfter,
      candidateRiskUSD: riskResult.candidateRiskUSD,
      reasonCodes: riskResult.reasonCodes
    });
    remaining.push(position);
    opened.push(position);
    pushEntry(sig, 'OPENED', 'LITE position opened.', 'execution');
  }

  // Preserve relative order for already-open positions (they keep their state).
  void openSymbolsBefore;
  const disposition = buildDispositionFunnel({
    scanned: allCandidates.length,
    eligible: liteEligibleCount,
    selected: liteEligibleCount,
    attempted: liteEligibleCount,
    entries: entryDispositions
  });
  return {
    state: { positions: remaining, seq },
    opened,
    closed,
    rejections: rejections.slice(0, 20),
    liteCandidates: liteCandidates.length,
    reapedExpired: reapedExpired.length,
    disposition
  };
}

export { LITE_POLICY_VERSION, etDateKey };
