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
  /** LIVE-only: expected move does not clear realistic round-trip friction. */
  economicallyUnattractive?: boolean;
  delta?: number;
  goldenGateScore?: number;
  winProbabilityPct?: number;
}

export interface AutoTraderCandidatePolicyResult {
  qualified: boolean;
  reason?: string;
  rejectionCategory?: 'P1_DATA_GATE' | 'P2_OPINION_GATE' | 'STRATEGY_FILTER';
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

/** Keeps Shadow broad while preserving executable market-data requirements.
 * P1 (Data Failures): Missing quotes, zero depth, spread > 5% → NEVER execute, route to COUNTERFACTUAL.
 * P2 (Opinion Failures): Score < 35, EV <= 0, low delta, isBadTradeWarning → Shadow executes, Live blocks.
 */
export function evaluateAutoTraderCandidatePolicy(
  input: AutoTraderCandidatePolicyInput
): AutoTraderCandidatePolicyResult {
  // P1 DATA GATE: Core market verification - applies to BOTH modes
  if (!input.executionQuoteApproved) {
    return { qualified: false, reason: 'Verified executable quote/depth is required (P1 data gate).', rejectionCategory: 'P1_DATA_GATE' };
  }
  if (!input.strategyMatched) {
    return { qualified: false, reason: 'User-selected Shadow strategy filter mismatch.', rejectionCategory: 'STRATEGY_FILTER' };
  }

  // SHADOW MODE: Broad exploration - only P1 data gate blocks, P2 opinion gates pass through
  if (input.mode === 'SHADOW') {
    return { qualified: true };
  }

  // LIVE MODE: Strict quality/opinion gates (P2)
  if (!input.signalExecutionApproved) return { qualified: false, reason: 'Signal execution model rejected the trade.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.isBadTradeWarning || input.isCounterTrend) return { qualified: false, reason: 'Live quality/counter-trend gate rejected the trade.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.netExpectedValueINR <= 0) return { qualified: false, reason: 'Live expected value is not positive.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.economicallyUnattractive) return { qualified: false, reason: 'Live expected move does not clear realistic round-trip friction (spread + fees).', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.delta && Math.abs(input.delta) < 0.20) return { qualified: false, reason: 'Live delta is below 0.20.', rejectionCategory: 'P2_OPINION_GATE' };

  const hasSufficientQuality = (input.goldenGateScore || 0) >= 45 ||
    (input.winProbabilityPct || 0) >= 50 || input.isMustTakeTrade;
  if (!hasSufficientQuality) return { qualified: false, reason: 'Live confluence score is insufficient.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.strategyQualified === false && !input.isMustTakeTrade) {
    return { qualified: false, reason: 'Live strategy qualification failed.', rejectionCategory: 'P2_OPINION_GATE' };
  }

  return { qualified: true };
}
