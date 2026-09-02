export type LearningEligibilityStatus =
  | 'OBSERVATION_ONLY'
  | 'HYPOTHESIS_ONLY'
  | 'PROVISIONAL_SHADOW_ONLY'
  | 'ELIGIBLE_RESEARCH_INPUT';

export interface LearningEligibilityInput {
  sampleSize: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  regimes?: string[];
  volatilityRegimes?: string[];
  hasOutOfSampleConfirmation: boolean;
  evidenceConfidencePct?: number | null;
}

export interface LearningEligibility {
  mayInfluenceAutoTrader: boolean;
  mayInfluenceLive: false;
  status: LearningEligibilityStatus;
  reasons: string[];
  restrictedToObservedRegime: boolean;
  requiresOutOfSampleConfirmation: boolean;
}

const MIN_TRUSTED_OBSERVATIONS = 100;
const MIN_UNIQUE_TRADING_SESSIONS = 10;
const MIN_CALENDAR_SPAN_DAYS = 14;
const MAX_SINGLE_DAY_CONTRIBUTION_PCT = 35;
const MIN_EVIDENCE_CONFIDENCE_PCT = 70;

function knownContextCount(values: string[] | undefined): number {
  return new Set((values || []).map(v => v.trim().toUpperCase()).filter(v => v && v !== 'UNKNOWN')).size;
}

export function evaluateLearningEligibility(input: LearningEligibilityInput): LearningEligibility {
  const sampleSize = Math.max(0, Math.floor(input.sampleSize));
  const reasons: string[] = [];

  if (sampleSize < MIN_TRUSTED_OBSERVATIONS) reasons.push(`N=${sampleSize} < ${MIN_TRUSTED_OBSERVATIONS} trusted observations.`);
  if (input.uniqueTradingDays < MIN_UNIQUE_TRADING_SESSIONS) reasons.push(`${input.uniqueTradingDays} unique trading sessions < ${MIN_UNIQUE_TRADING_SESSIONS}.`);
  if (input.calendarSpanDays < MIN_CALENDAR_SPAN_DAYS) reasons.push(`${input.calendarSpanDays} calendar-day span < ${MIN_CALENDAR_SPAN_DAYS}.`);
  if (input.maxSingleDayContributionPct > MAX_SINGLE_DAY_CONTRIBUTION_PCT) reasons.push(`Single session contributes ${input.maxSingleDayContributionPct}% of evidence.`);
  if (!input.hasOutOfSampleConfirmation) reasons.push('Prospective out-of-sample confirmation is missing.');
  if (input.evidenceConfidencePct !== null && input.evidenceConfidencePct !== undefined && input.evidenceConfidencePct < MIN_EVIDENCE_CONFIDENCE_PCT) {
    reasons.push(`Evidence confidence ${input.evidenceConfidencePct}% < ${MIN_EVIDENCE_CONFIDENCE_PCT}%.`);
  }

  const regimeDiverse = knownContextCount(input.regimes) >= 2 || knownContextCount(input.volatilityRegimes) >= 2;
  const restrictedToObservedRegime = !regimeDiverse;
  if (restrictedToObservedRegime) {
    reasons.push('Evidence is regime-specific; any future use must stay restricted to the observed regime/context.');
  }

  const hardFailures = reasons.filter(reason => !reason.startsWith('Evidence is regime-specific'));
  const mayInfluenceAutoTrader = hardFailures.length === 0;

  return {
    mayInfluenceAutoTrader,
    mayInfluenceLive: false,
    status: mayInfluenceAutoTrader ? 'ELIGIBLE_RESEARCH_INPUT' : sampleSize >= 50 ? 'PROVISIONAL_SHADOW_ONLY' : sampleSize >= 20 ? 'HYPOTHESIS_ONLY' : 'OBSERVATION_ONLY',
    reasons,
    restrictedToObservedRegime,
    requiresOutOfSampleConfirmation: !input.hasOutOfSampleConfirmation
  };
}
