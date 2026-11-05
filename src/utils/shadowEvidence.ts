import { ActivePosition } from '../types';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator';
import { depthFill, type FillLevel } from './depthFill.js';
import { US_OPTION_LOT_SIZE } from './occOptionParser.js';
import { isAfterLearningEpoch } from './learningEpoch.js';

export const SHADOW_QUOTE_MAX_AGE_MS = 10_000;

export function normalizeQuantityToLot(requestedQuantity: number, lotSize: number): number | null {
  if (!Number.isInteger(lotSize) || lotSize <= 0 || !Number.isFinite(requestedQuantity) || requestedQuantity < lotSize) return null;
  return Math.floor(requestedQuantity / lotSize) * lotSize;
}

export function isShadowLimitFillable(side: 'BUY' | 'SELL', limitPrice: number, bestBid: number, bestAsk: number): boolean {
  if (![limitPrice, bestBid, bestAsk].every(value => Number.isFinite(value) && value > 0)) return false;
  return side === 'BUY' ? bestAsk <= limitPrice : bestBid >= limitPrice;
}

export function isFreshQuote(timestampMs: unknown, nowMs = Date.now(), maxAgeMs = SHADOW_QUOTE_MAX_AGE_MS): boolean {
  return typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs <= nowMs && nowMs - timestampMs <= maxAgeMs;
}

export function isVerifiedShadowPosition(pos: ActivePosition, nowMs = Date.now()): boolean {
  const entryReferenceMs = Number(pos.openedAtMs) || nowMs;
  return pos.mode === 'SHADOW' &&
    pos.quoteSource === 'ALPACA_LIVE' &&
    Boolean(pos.instrumentToken) && Boolean(pos.exitInstrumentToken) &&
    String(pos.instrumentToken) === String(pos.exitInstrumentToken) &&
    Number.isInteger(pos.lotSizeAtEntry) && Number(pos.lotSizeAtEntry) > 0 &&
    Number.isInteger(pos.quantity) && pos.quantity > 0 && pos.quantity % Number(pos.lotSizeAtEntry) === 0 &&
    Number(pos.bidPriceAtEntry) > 0 && Number(pos.askPriceAtEntry) > 0 &&
    Number(pos.bidPriceAtExit) > 0 && Number(pos.askPriceAtExit) > 0 &&
    Number(pos.executableDepthAtEntry) >= pos.quantity &&
    Number(pos.executableDepthAtExit) >= pos.quantity &&
    isFreshQuote(pos.entryQuoteTimestampMs, entryReferenceMs) &&
    isFreshQuote(pos.exitQuoteTimestampMs, nowMs) &&
    Number(pos.entryPrice) > 0 && Number(pos.currentPrice) > 0;
}

/**
 * Entry-time gate: verify the ENTRY evidence of a freshly opened Shadow
 * position WITHOUT requiring exit evidence, which legitimately cannot exist
 * yet at the moment the position is created. The complete entry + exit proof is
 * validated later at closure via `isVerifiedShadowPosition` (which requires the
 * exit fields this function intentionally does not). Both entry evidence and
 * exit evidence are always required before a closed outcome can be marked
 * VERIFIED_SHADOW and enter learning; this function is only the entry gate.
 */
export function isEntryVerifiedShadowPosition(pos: ActivePosition, nowMs = Date.now()): boolean {
  return pos.mode === 'SHADOW' &&
    pos.quoteSource === 'ALPACA_LIVE' &&
    Boolean(pos.instrumentToken) &&
    Number.isInteger(pos.lotSizeAtEntry) && Number(pos.lotSizeAtEntry) > 0 &&
    Number.isInteger(pos.quantity) && pos.quantity > 0 && pos.quantity % Number(pos.lotSizeAtEntry) === 0 &&
    Number(pos.bidPriceAtEntry) > 0 && Number(pos.askPriceAtEntry) > 0 &&
    Number(pos.executableDepthAtEntry) >= pos.quantity &&
    isFreshQuote(Number(pos.entryQuoteTimestampMs), Number(pos.openedAtMs) || nowMs) &&
    Number(pos.entryPrice) > 0 && Number(pos.currentPrice) > 0;
}

export function hasCompleteShadowEvidenceProof(outcome: EmpiricalTradeOutcome): boolean {
  const proof = outcome.evidenceProof;
  if (!proof) return false;
  const referenceMs = Number(outcome.timestampMs);
  // Alpaca US option bid/ask sizes are in CONTRACTS while `quantity` is canonical
  // SHARES (100 per contract). Scale option depth into shares before depthFill so
  // the learning gate compares like-for-like units. Without this a genuinely-filled
  // 1-contract (100-share) order on a thin book is wrongly excluded from learning.
  // Equities (lot 1) are unchanged.
  const depthLotMultiplier = Number(proof.lotSizeAtEntry) === US_OPTION_LOT_SIZE ? US_OPTION_LOT_SIZE : 1;
  const scaleDepth = (levels: FillLevel[] | undefined): FillLevel[] | undefined =>
    Array.isArray(levels)
      ? levels.map((l) => ({ price: Number(l.price), quantity: Math.max(0, Number(l.quantity) || 0) * depthLotMultiplier }))
      : levels;
  const expectedEntryPrice = proof.entryDepth ? depthFill(scaleDepth(proof.entryDepth), outcome.quantity, proof.direction) : proof.direction === 'BUY' ? Number(proof.askPriceAtEntry) : Number(proof.bidPriceAtEntry);
  const expectedExitPrice = proof.exitDepth ? depthFill(scaleDepth(proof.exitDepth), outcome.quantity, proof.direction === 'BUY' ? 'SELL' : 'BUY') : proof.direction === 'BUY' ? Number(proof.bidPriceAtExit) : Number(proof.askPriceAtExit);
  return (proof.direction === 'BUY' || proof.direction === 'SELL') &&
    expectedEntryPrice !== null && expectedExitPrice !== null &&
    Number(proof.openedAtMs) > 0 &&
    String(proof.instrumentToken || '') !== '' &&
    String(proof.instrumentToken) === String(proof.exitInstrumentToken) &&
    Number.isInteger(proof.lotSizeAtEntry) && proof.lotSizeAtEntry > 0 &&
    Number.isInteger(outcome.quantity) && outcome.quantity > 0 && outcome.quantity % proof.lotSizeAtEntry === 0 &&
    [proof.bidPriceAtEntry, proof.askPriceAtEntry, proof.bidPriceAtExit, proof.askPriceAtExit]
      .every(value => Number(value) > 0) &&
    Number(proof.executableDepthAtEntry) >= outcome.quantity &&
    Number(proof.executableDepthAtExit) >= outcome.quantity &&
    isFreshQuote(Number(proof.entryQuoteTimestampMs), Number(proof.openedAtMs)) &&
    isFreshQuote(Number(proof.exitQuoteTimestampMs), referenceMs) &&
    Math.abs(Number(outcome.entryPrice) - expectedEntryPrice) <= 0.01 &&
    Math.abs(Number(outcome.exitPrice) - expectedExitPrice) <= 0.01;
}

export function isTrustedLearningOutcome(outcome: EmpiricalTradeOutcome): boolean {
  // Fail closed at the gate itself: LITE-book evidence is research-only and must
  // never enter FULL trusted learning, even if it somehow carries verified fields.
  if ((outcome as { book?: string }).book === 'LITE') return false;
  // Shared-account provenance: another app's broker fill is audit-only. This is
  // deliberately independent of the UI/desk ownership guard.
  if ((outcome as { ownership?: string }).ownership === 'EXTERNAL') return false;
  if (!isAfterLearningEpoch(outcome.timestampMs)) return false;
  if (outcome.executionQuality?.includes('OFF_HOURS')) return false;
  if (outcome.marketRegime === 'UNKNOWN') return false;
  if (outcome.origin !== 'AUTO' && !(outcome.origin === 'MANUAL' && outcome.tradingMode === 'SHADOW')) return false;
  if (outcome.tradingMode === 'LIVE') {
    return (outcome.isExecutionVerified === 1 || outcome.isExecutionVerified === true) &&
      outcome.executionQuality === 'VERIFIED_DEPTH' &&
      Boolean(outcome.brokerOrderId) &&
      Boolean(outcome.brokerExitId);
  }
  return outcome.tradingMode === 'SHADOW' &&
    (outcome.isExecutionVerified === 1 || outcome.isExecutionVerified === true) &&
    outcome.executionQuality === 'VERIFIED_SHADOW' &&
    outcome.quoteSource === 'ALPACA_LIVE' &&
    hasCompleteShadowEvidenceProof(outcome);
}


export type MarineDriveEvidenceClass='FORWARD_SIMULATED'|'PAPER_PROVIDER_FILLED'|'LIVE_PROVIDER_FILLED'|'HELD_OUT';
/** Canonical provenance label for UI/research. It does not change learning eligibility. */
export function classifyMarineDriveEvidence(outcome:EmpiricalTradeOutcome):MarineDriveEvidenceClass{
 if(outcome.tradingMode==='LIVE'&&Boolean(outcome.brokerOrderId)&&Boolean(outcome.brokerExitId))return 'LIVE_PROVIDER_FILLED';
 if((outcome as any).isPaper===true&&Boolean(outcome.brokerOrderId))return 'PAPER_PROVIDER_FILLED';
 if(outcome.tradingMode==='SHADOW'&&outcome.executionQuality==='VERIFIED_SHADOW')return 'FORWARD_SIMULATED';
 return 'HELD_OUT';
}
