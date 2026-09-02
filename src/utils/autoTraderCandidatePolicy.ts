export interface AutoTraderCandidatePolicyInput {
  mode: 'SHADOW' | 'LIVE';
  executionQuoteApproved: boolean;
  signalExecutionApproved: boolean;
  strategyMatched: boolean;
  strategyQualified?: boolean;
  isMustTakeTrade?: boolean;
  isBadTradeWarning?: boolean;
  isCounterTrend?: boolean;
  netExpectedValueINR: number;
  delta?: number;
  goldenGateScore?: number;
  winProbabilityPct?: number;
}

export interface AutoTraderCandidatePolicyResult {
  qualified: boolean;
  reason?: string;
}

export function isAutoTraderSignalLifecycleEligible(
  mode: 'SHADOW' | 'LIVE',
  status: string | undefined,
  expiresAtMs: number,
  nowMs: number
): boolean {
  if (nowMs >= expiresAtMs) return false;
  return mode === 'SHADOW' || status !== 'DISCARDED';
}

/** Keeps Shadow broad while preserving executable market-data requirements. */
export function evaluateAutoTraderCandidatePolicy(
  input: AutoTraderCandidatePolicyInput
): AutoTraderCandidatePolicyResult {
  if (!input.executionQuoteApproved) {
    return { qualified: false, reason: 'Verified executable quote/depth is required.' };
  }
  if (!input.strategyMatched) {
    return { qualified: false, reason: 'User-selected Shadow strategy filter mismatch.' };
  }

  if (input.mode === 'SHADOW') {
    return { qualified: true };
  }

  if (!input.signalExecutionApproved) return { qualified: false, reason: 'Signal execution model rejected the trade.' };
  if (input.isBadTradeWarning || input.isCounterTrend) return { qualified: false, reason: 'Live quality/counter-trend gate rejected the trade.' };
  if (input.netExpectedValueINR <= 0) return { qualified: false, reason: 'Live expected value is not positive.' };
  if (input.delta && Math.abs(input.delta) < 0.20) return { qualified: false, reason: 'Live delta is below 0.20.' };

  const hasSufficientQuality = (input.goldenGateScore || 0) >= 45 ||
    (input.winProbabilityPct || 0) >= 50 || input.isMustTakeTrade;
  if (!hasSufficientQuality) return { qualified: false, reason: 'Live confluence score is insufficient.' };
  if (input.strategyQualified === false && !input.isMustTakeTrade) {
    return { qualified: false, reason: 'Live strategy qualification failed.' };
  }

  return { qualified: true };
}
