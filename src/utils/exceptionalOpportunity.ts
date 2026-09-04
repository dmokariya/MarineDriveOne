export type OpportunityClassification = 'NORMAL' | 'STRONG' | 'EXCEPTIONAL_CANDIDATE';
export type EventRegimeState = 'NORMAL' | 'EVENT_WATCH' | 'EVENT_ACTIVE' | 'POST_EVENT';

export interface OpportunityClassificationInput {
  rvol?: number;
  goldenGateScore?: number;
  spreadPct?: number;
  marketRegime?: string;
  volatilityRegime?: string;
  persistenceScore?: number;
  breakoutStrengthPct?: number;
  relativeStrengthRatio?: number;
  breadthScore?: number;
  eventState?: EventRegimeState;
  eventContext?: string;
  isExecutionVerified?: boolean;
  liquidityVerified?: boolean;
}

export interface OpportunityClassificationResult {
  classification: OpportunityClassification;
  eventState: EventRegimeState;
  reasons: string[];
  supportCount: number;
  executionRisk: 'NORMAL' | 'ELEVATED';
  exceptionalManagementAllowed: boolean;
  shouldHaltTrading: false;
}

export interface ExceptionalManagementPolicy {
  enabled: boolean;
  partialProfitPermitted: boolean;
  runnerPermitted: boolean;
  protectiveStopRequired: true;
  protectiveStopPresent: boolean;
  maxExtensionMins: number;
  fallbackMode: 'NORMAL_DEFENSIVE';
  reason: string;
}

const HIGH_VOL_REGIMES = ['HIGH_VOLATILITY', 'HIGH_VOLATILITY_EXPANSION', 'VOLATILITY_EXPANSION'];
const CHOPPY_REGIMES = ['CHOPPY_SIDEWAYS', 'MEAN_REVERTING_CHOP', 'CHOPPY'];

export function classifyEventRegimeState(input: Pick<OpportunityClassificationInput, 'eventState' | 'eventContext' | 'marketRegime' | 'volatilityRegime'>): EventRegimeState {
  if (input.eventState) return input.eventState;
  const context = String(input.eventContext || '').toUpperCase();
  if (context.includes('POST_EVENT')) return 'POST_EVENT';
  if (context.includes('EVENT_ACTIVE') || context.includes('NEWS_ACTIVE') || context.includes('EXPIRY')) return 'EVENT_ACTIVE';
  if (context.includes('EVENT_WATCH') || context.includes('RBI') || context.includes('BUDGET')) return 'EVENT_WATCH';
  const regimeText = `${input.marketRegime || ''} ${input.volatilityRegime || ''}`.toUpperCase();
  return HIGH_VOL_REGIMES.some((r) => regimeText.includes(r)) ? 'EVENT_ACTIVE' : 'NORMAL';
}

export function classifyOpportunity(input: OpportunityClassificationInput): OpportunityClassificationResult {
  const reasons: string[] = [];
  const eventState = classifyEventRegimeState(input);
  const regimeText = `${input.marketRegime || ''} ${input.volatilityRegime || ''}`.toUpperCase();
  const isChoppy = CHOPPY_REGIMES.some((r) => regimeText.includes(r));
  const executionRisk = eventState === 'EVENT_ACTIVE' ? 'ELEVATED' : 'NORMAL';

  if (Number(input.rvol) >= 2) reasons.push('RVOL_GE_2');
  if (Number(input.goldenGateScore) >= 80) reasons.push('HIGH_MARINEDRIVE_SCORE');
  if (Number(input.persistenceScore) >= 75 || regimeText.includes('TREND_EXPANSION')) reasons.push('PERSISTENT_TREND');
  if (Number(input.breakoutStrengthPct) >= 1) reasons.push('BREAKOUT_STRUCTURE');
  if (Number(input.relativeStrengthRatio) >= 1.05) reasons.push('RELATIVE_STRENGTH');
  if (Math.abs(Number(input.breadthScore) || 0) >= 60) reasons.push('BREADTH_CONFIRMATION');
  if (input.liquidityVerified && Number(input.spreadPct) <= 0.8) reasons.push('LIQUIDITY_SPREAD_OK');
  if (eventState === 'EVENT_ACTIVE' || eventState === 'POST_EVENT') reasons.push(`EVENT_REACTION_${eventState}`);

  const supportCount = reasons.length;
  const hasVerifiedExecution = input.isExecutionVerified === true && input.liquidityVerified === true;
  const hasExceptionalBreadth =
    reasons.includes('LIQUIDITY_SPREAD_OK') &&
    reasons.includes('HIGH_MARINEDRIVE_SCORE') &&
    (reasons.includes('RVOL_GE_2') || reasons.includes('PERSISTENT_TREND')) &&
    (reasons.includes('BREAKOUT_STRUCTURE') || reasons.includes('EVENT_REACTION_EVENT_ACTIVE') || reasons.includes('EVENT_REACTION_POST_EVENT'));

  const classification: OpportunityClassification =
    hasVerifiedExecution && !isChoppy && supportCount >= 5 && hasExceptionalBreadth
      ? 'EXCEPTIONAL_CANDIDATE'
      : supportCount >= 3
        ? 'STRONG'
        : 'NORMAL';

  return {
    classification,
    eventState,
    reasons,
    supportCount,
    executionRisk,
    exceptionalManagementAllowed: classification === 'EXCEPTIONAL_CANDIDATE' && hasVerifiedExecution,
    shouldHaltTrading: false
  };
}

export function buildExceptionalManagementPolicy(input: {
  classification?: OpportunityClassification;
  exceptionalManagementAllowed?: boolean;
  stopLossPrice?: number;
  maxAllowedMins?: number;
}): ExceptionalManagementPolicy {
  const protectiveStopPresent = Number(input.stopLossPrice) > 0;
  const enabled = input.classification === 'EXCEPTIONAL_CANDIDATE' && input.exceptionalManagementAllowed === true && protectiveStopPresent;
  const baseMax = Number(input.maxAllowedMins) > 0 ? Number(input.maxAllowedMins) : 12;
  return {
    enabled,
    partialProfitPermitted: enabled,
    runnerPermitted: enabled,
    protectiveStopRequired: true,
    protectiveStopPresent,
    maxExtensionMins: enabled ? Math.min(baseMax + 10, 30) : baseMax,
    fallbackMode: 'NORMAL_DEFENSIVE',
    reason: enabled
      ? 'Verified exceptional candidate may be studied for partial-profit/runner management with protective stop retained.'
      : 'Normal exit management remains active; exceptional runner policy is not enabled.'
  };
}

export function buildExceptionalOutcomeProvenance(input: {
  classification: OpportunityClassificationResult;
  policy?: ExceptionalManagementPolicy;
}) {
  return {
    opportunityClassification: input.classification.classification,
    opportunityClassificationReasons: input.classification.reasons,
    eventState: input.classification.eventState,
    exceptionalManagementActivated: input.policy?.enabled === true,
    exceptionalRunnerPolicy: input.policy
      ? {
          partialProfitPermitted: input.policy.partialProfitPermitted,
          runnerPermitted: input.policy.runnerPermitted,
          protectiveStopRequired: input.policy.protectiveStopRequired,
          protectiveStopPresent: input.policy.protectiveStopPresent,
          maxExtensionMins: input.policy.maxExtensionMins,
          fallbackMode: input.policy.fallbackMode
        }
      : undefined
  };
}
