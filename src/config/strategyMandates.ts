export type StrategyMandate = 'COMPOUNDER' | 'ASYMMETRIC' | 'EXCEPTIONAL' | 'RESEARCH';
export type StrategyMandateMetadata = StrategyMandate | 'UNKNOWN' | 'LEGACY';

export interface StrategyMandateProfile {
  strategyVersion: string;
  mandate: StrategyMandateMetadata;
  mandateVersion: string;
  evaluationFocus: string[];
  winRateTreatment: 'DIAGNOSTIC_ONLY';
  mayChangeProductionRulesAutomatically: false;
}

export const STRATEGY_MANDATE_VERSION = 'MANDATE_V1_2026_08_31';

const FOCUS: Record<StrategyMandate, string[]> = {
  COMPOUNDER: ['consistency', 'positive expectancy', 'drawdown containment', 'execution-cost control'],
  ASYMMETRIC: ['payoff ratio', 'tail capture', 'positive expectancy', 'controlled repeated losses'],
  EXCEPTIONAL: ['large favorable excursion', 'thesis persistence', 'execution quality', 'post-exit opportunity cost'],
  RESEARCH: ['sample quality', 'verified outcomes', 'mandate discovery', 'capital efficiency']
};

export function inferStrategyMandate(strategyVersion: string | null | undefined): StrategyMandateProfile {
  const rawStrategy = String(strategyVersion || '').trim();
  if (!rawStrategy) {
    return {
      strategyVersion: 'LEGACY_UNKNOWN_STRATEGY',
      mandate: 'LEGACY',
      mandateVersion: 'LEGACY',
      evaluationFocus: ['preserve provenance', 'avoid invented mandate attribution'],
      winRateTreatment: 'DIAGNOSTIC_ONLY',
      mayChangeProductionRulesAutomatically: false
    };
  }

  const strategy = rawStrategy.toUpperCase();
  let mandate: StrategyMandateMetadata = 'RESEARCH';
  if (strategy === 'COMPOUNDER' || strategy === 'ASYMMETRIC' || strategy === 'EXCEPTIONAL' || strategy === 'RESEARCH') mandate = strategy;
  else if (strategy === 'LEGACY') mandate = 'LEGACY';
  else if (strategy === 'UNKNOWN') mandate = 'UNKNOWN';
  if (/LEGACY/.test(strategy)) mandate = 'LEGACY';
  else if (/UNKNOWN/.test(strategy)) mandate = 'UNKNOWN';
  else if (/EXCEPTIONAL|RUNNER|TAIL/.test(strategy)) mandate = 'EXCEPTIONAL';
  else if (/BREAKOUT|MOMENTUM|TREND|STRANGLE|DUAL/.test(strategy)) mandate = 'ASYMMETRIC';
  else if (/VWAP|REBOUND|MEAN|SCALP|ORB/.test(strategy)) mandate = 'COMPOUNDER';

  return {
    strategyVersion: strategy,
    mandate,
    mandateVersion: mandate === 'LEGACY' || mandate === 'UNKNOWN' ? mandate : STRATEGY_MANDATE_VERSION,
    evaluationFocus: mandate === 'LEGACY' || mandate === 'UNKNOWN'
      ? ['preserve provenance', 'avoid invented mandate attribution']
      : FOCUS[mandate],
    winRateTreatment: 'DIAGNOSTIC_ONLY',
    mayChangeProductionRulesAutomatically: false
  };
}

export function attachStrategyMandateMetadata<T extends Record<string, unknown>>(record: T): T & {
  strategyMandate: StrategyMandateMetadata;
  strategyMandateVersion: string;
} {
  const profile = inferStrategyMandate(
    typeof record.strategyVersion === 'string'
      ? record.strategyVersion
      : typeof record.strategy === 'string'
        ? record.strategy
        : null
  );
  return {
    ...record,
    strategyMandate: profile.mandate,
    strategyMandateVersion: profile.mandateVersion
  };
}
