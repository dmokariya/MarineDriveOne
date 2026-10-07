// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero callers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
import { LiveTradeSignal, ActivePosition } from '../types';
import { OpportunityClassification } from '../types';
import { inferStrategyMandate, StrategyMandateMetadata } from '../config/strategyMandates';
import { parseContractSymbol } from './quant/symbolParser';
import { evaluateContractQuantMetrics } from './quant/contractEvaluator';
import type { DirectionalThesis } from '../types';

/**
 * Extracts a canonical DirectionalThesis from a LiveTradeSignal.
 * Captures only information already available from the strategy/signal system.
 * The same thesis should be capable of being expressed through different instruments.
 */
export function extractThesisFromSignal(signal: LiveTradeSignal): DirectionalThesis {
  const parsed = parseContractSymbol(signal.symbol);
  const { underlying, strike, optionType, isOption, isNifty, isBankNifty, isFinNifty, isSensex } = parsed;

  const mandateProfile = inferStrategyMandate(signal.strategyVersion);

  // Determine market regime from signal data
  const tech = evaluateContractQuantMetrics(signal.symbol, (signal.likelihoodCalculation?.technicalIndicatorsBreakdown?.rsi || 0) + 100, undefined, undefined, undefined);

  let regime: string = 'UNKNOWN';
  if (signal.marketRegime) {
    regime = signal.marketRegime;
  } else if (tech && tech.marketRegime) {
    regime = tech.marketRegime;
  }

  // Determine opportunity classification based on goldenGateScore and win probability
  const goldenGateScore = signal.goldenGateScore || 0;
  const winProbabilityPct = signal.winProbabilityPct || 0;
  let opportunityClassification: OpportunityClassification = 'NORMAL';
  if (goldenGateScore >= 80 && winProbabilityPct >= 80) {
    opportunityClassification = 'EXCEPTIONAL_CANDIDATE';
  } else if (goldenGateScore >= 60 && winProbabilityPct >= 65) {
    opportunityClassification = 'STRONG';
  }

  return {
    underlying: underlying,
    direction: signal.direction,
    strategyVersion: signal.strategyVersion,
    strategyMandate: mandateProfile.mandate,
    regime: regime,
    eventState: 'NORMAL',
    confidenceLevel: signal.confidenceLevel || 'MEDIUM',
    expectedHoldHorizon: signal.expectedTimeHorizon,
    opportunityClassification: opportunityClassification,
    thesisId: signal.id || 'thesis-' + Date.now(),
    generatedAtMs: signal.generatedAtMs || Date.now()
  };
}

/**
 * Determines if a thesis is eligible for instrument expression evaluation.
 * A thesis must have sufficient confidence and valid regime to proceed.
 */
export function isThesisEligibleForInstrumentEvaluation(thesis: Pick<DirectionalThesis, 'regime' | 'confidenceLevel' | 'direction' | 'underlying'>): boolean {
  const validRegimes = ['BULLISH_TREND', 'BEARISH_TREND', 'CHOPPY_SIDEWAYS'];
  const validConfidence = thesis.confidenceLevel === 'HIGH' || thesis.confidenceLevel === 'VERY_HIGH';
  const validDirection = thesis.direction === 'BUY' || thesis.direction === 'SELL';
  const validUnderlying = thesis.underlying && thesis.underlying !== 'UNKNOWN';

  return validRegimes.includes(thesis.regime) && validConfidence && validDirection && validUnderlying;
}

/**
 * Generates a thesis ID for provenance tracking.
 */
export function generateThesisId(): string {
  return 'thesis-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
}

export type { OpportunityClassification };