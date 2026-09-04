export type MarineDriveObjective =
  | 'SURVIVAL'
  | 'POSITIVE_EXPECTANCY'
  | 'CAPITAL_EFFICIENCY'
  | 'OPPORTUNITY_CAPTURE'
  | 'WIN_RATE_DIAGNOSTIC';

export type LearningPermission =
  | 'COLLECT_EVIDENCE'
  | 'CALCULATE_STATISTICS'
  | 'RANK_SHADOW_CANDIDATES_FOR_RESEARCH'
  | 'IDENTIFY_HYPOTHESES'
  | 'CREATE_RESEARCH_COMPARISONS'
  | 'TEST_APPROVED_SHADOW_CHALLENGERS'
  | 'ADJUST_RESEARCH_PRIORITY';

export type ForbiddenAutonomy =
  | 'INCREASE_LIVE_RISK'
  | 'DISABLE_KILL_SWITCHES'
  | 'LOOSEN_DAILY_LOSS_CONTROLS'
  | 'INCREASE_LEVERAGE'
  | 'PROMOTE_CHALLENGER_TO_LIVE'
  | 'REWRITE_PRODUCTION_STRATEGY_RULES'
  | 'TRUST_UNVERIFIED_EVIDENCE';

export const TRADING_PHILOSOPHY_VERSION = 'PHILOSOPHY_V1_2026_08_31';

export const MARINEDRIVE_TRADING_PHILOSOPHY = Object.freeze({
  version: TRADING_PHILOSOPHY_VERSION,
  primaryObjective: 'MAXIMIZE_SUSTAINABLE_RISK_ADJUSTED_CAPITAL_GROWTH',
  nonPrimaryObjectives: ['WIN_RATE', 'TRADE_COUNT', 'DAILY_PROFIT'] as const,
  strategyMandates: ['COMPOUNDER', 'ASYMMETRIC', 'EXCEPTIONAL', 'RESEARCH'] as const,
  priorityOrder: [
    'SURVIVAL',
    'POSITIVE_EXPECTANCY',
    'CAPITAL_EFFICIENCY',
    'OPPORTUNITY_CAPTURE',
    'WIN_RATE_DIAGNOSTIC'
  ] as MarineDriveObjective[],
  zeroTradeDaysAllowed: true,
  liveTradeCountObjectiveAllowed: false,
  learningMayRewriteProductionRules: false,
  learningMayDirectlyLoosenRisk: false,
  learningMayAutoPromoteLive: false,
  allowedAutomaticLearningActions: [
    'COLLECT_EVIDENCE',
    'CALCULATE_STATISTICS',
    'RANK_SHADOW_CANDIDATES_FOR_RESEARCH',
    'IDENTIFY_HYPOTHESES',
    'CREATE_RESEARCH_COMPARISONS',
    'TEST_APPROVED_SHADOW_CHALLENGERS',
    'ADJUST_RESEARCH_PRIORITY'
  ] as LearningPermission[],
  forbiddenAutomaticActions: [
    'INCREASE_LIVE_RISK',
    'DISABLE_KILL_SWITCHES',
    'LOOSEN_DAILY_LOSS_CONTROLS',
    'INCREASE_LEVERAGE',
    'PROMOTE_CHALLENGER_TO_LIVE',
    'REWRITE_PRODUCTION_STRATEGY_RULES',
    'TRUST_UNVERIFIED_EVIDENCE'
  ] as ForbiddenAutonomy[]
});

export interface TradeCountObjectiveCheck {
  allowed: boolean;
  reason: string;
}

export function isPrimaryOptimizationObjective(metric: string): boolean {
  const normalized = metric.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return normalized === MARINEDRIVE_TRADING_PHILOSOPHY.primaryObjective;
}

export function isDiagnosticOnlyObjective(metric: string): boolean {
  const normalized = metric.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return MARINEDRIVE_TRADING_PHILOSOPHY.nonPrimaryObjectives.includes(normalized as any);
}

export function validateTradeCountObjective(mode: 'SHADOW' | 'LIVE', targetSessionTrades: number | null | undefined): TradeCountObjectiveCheck {
  if (mode === 'LIVE' && Number(targetSessionTrades) > 0) {
    return {
      allowed: false,
      reason: 'Live trading may use maximum risk/trade limits, but must never optimize for a desired trade count.'
    };
  }
  return {
    allowed: true,
    reason: mode === 'SHADOW'
      ? 'Shadow may use evidence targets to gather observations without weakening evidence quality.'
      : 'Live zero-trade days are valid when no qualified opportunity appears.'
  };
}

export function learningActionIsAllowed(action: LearningPermission | ForbiddenAutonomy): boolean {
  return MARINEDRIVE_TRADING_PHILOSOPHY.allowedAutomaticLearningActions.includes(action as LearningPermission);
}
