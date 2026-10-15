import { ABSOLUTE_MAX_BID_ASK_SPREAD_PCT } from '../config/riskPolicy.js';

export interface AutoTraderCandidatePolicyInput {
  mode: 'SHADOW' | 'LIVE';
  executionQuoteApproved: boolean;
  signalExecutionApproved: boolean;
  strategyMatched: boolean;
  strategyQualified?: boolean;
  isMustTakeTrade?: boolean;
  isBadTradeWarning?: boolean;
  isCounterTrend?: boolean;
  netExpectedValueUSD: number;
  /** LIVE-only: expected move does not clear realistic round-trip friction. */
  economicallyUnattractive?: boolean;
  delta?: number;
  goldenGateScore?: number;
  winProbabilityPct?: number;
  /** ET minutes since midnight (0..1439) for intraday session window policy. */
  etMinutes?: number;
  /** Strategy version identifier (e.g., 'ORB_BREAKOUT_V1', 'VWAP_PULLBACK_V1'). */
  strategyVersion?: string;
  /** True when the candidate instrument is an option contract. */
  isOption?: boolean;
  /** Relative bid-ask spread percentage. */
  spreadPct?: number;
}

export interface AutoTraderCandidatePolicyResult {
  qualified: boolean;
  reason?: string;
  rejectionCategory?:
    | 'P1_DATA_GATE'
    | 'P2_OPINION_GATE'
    | 'STRATEGY_FILTER'
    | 'SESSION_TIMING'
    | 'SPREAD_FRICTION';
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
 * P1 (Data Failures): Missing quotes, zero depth, spread above the mode/instrument
 * ceiling → NEVER execute, route to COUNTERFACTUAL. Equity Shadow uses the LIVE
 * (1.5%) ceiling because a multi-% IEX snapshot "spread" is a stale-quote artifact,
 * not a real book; options keep the wider Shadow ceiling (8%).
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

  // SPREAD FRICTION GATE: Reject candidates with destructive bid-ask spreads
  if (typeof input.spreadPct === 'number' && Number.isFinite(input.spreadPct)) {
    const isLive = input.mode === 'LIVE';
    // Equity Shadow uses the same 1.5% ceiling as LIVE (a wider equity "spread" is
    // a stale IEX snapshot, not executable market data); options stay broad.
    const ceilingPct = isLive
      ? (input.isOption ? 5.0 : ABSOLUTE_MAX_BID_ASK_SPREAD_PCT)
      : (input.isOption ? 8.0 : ABSOLUTE_MAX_BID_ASK_SPREAD_PCT);
    if (input.spreadPct > ceilingPct) {
      return {
        qualified: false,
        reason: `Bid-ask spread (${input.spreadPct}%) exceeds ${input.mode} limit of ${ceilingPct}%.`,
        rejectionCategory: 'SPREAD_FRICTION'
      };
    }
  }

  // INTRADAY SESSION TIMING GATES:
  if (typeof input.etMinutes === 'number' && Number.isFinite(input.etMinutes)) {
    // Regular US session is 09:30 ET (570) to 16:00 ET (960)
    if (input.etMinutes < 570 || input.etMinutes >= 960) {
      return {
        qualified: false,
        reason: 'Outside US regular trading hours (09:30–16:00 ET).',
        rejectionCategory: 'SESSION_TIMING'
      };
    }

    // Opening 15-minute discovery window (09:30–09:45 ET = 570..584)
    // Only ORB breakout and initial range monitoring are permitted. Non-ORB strategies wait for 09:45 ET.
    if (input.mode === 'LIVE' && input.etMinutes >= 570 && input.etMinutes < 585) {
      const strat = input.strategyVersion;
      const isOrb = strat && strat.startsWith('ORB_');
      const isExploration = strat === 'SHADOW_EXPLORATION_V1';
      if (!isOrb && !isExploration) {
        return {
          qualified: false,
          reason: 'Market open 15m discovery window (09:30–09:45 ET): waiting for opening range to form (non-ORB strategy restricted).',
          rejectionCategory: 'SESSION_TIMING'
        };
      }
    }

    // Closing rotation window (15:30–16:00 ET = 930..959)
    // Square-off starts at 15:45 ET; new entries within 30m of close carry adverse closing friction.
    if (input.mode === 'LIVE' && input.etMinutes >= 930 && input.etMinutes < 960) {
      return {
        qualified: false,
        reason: 'Market closing rotation window (15:30–16:00 ET): new intraday entries blocked.',
        rejectionCategory: 'SESSION_TIMING'
      };
    }
  }

  // SHADOW MODE: Broad exploration - only P1 data, spread friction, and session gates block, P2 opinion gates pass through
  if (input.mode === 'SHADOW') {
    return { qualified: true };
  }

  // LIVE MODE: Strict quality/opinion gates (P2)
  if (!input.signalExecutionApproved) return { qualified: false, reason: 'Signal execution model rejected the trade.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.isBadTradeWarning || input.isCounterTrend) return { qualified: false, reason: 'Live quality/counter-trend gate rejected the trade.', rejectionCategory: 'P2_OPINION_GATE' };
  if (input.netExpectedValueUSD <= 0) return { qualified: false, reason: 'Live expected value is not positive.', rejectionCategory: 'P2_OPINION_GATE' };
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
