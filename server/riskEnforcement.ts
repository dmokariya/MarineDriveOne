// server/riskEnforcement.ts
// GGMD-03: broker-neutral server-side risk admission. Runs immediately before
// any broker placeOrder call so the SERVER is the final authority — not browser
// gating. Pure and side-effect free (read-only over persistent risk state), so
// it never double-counts and never mutates state.

import { getRiskState, type PersistentRiskState } from './riskStore';

export type ServerRiskAdmissionCode =
  | 'ADMITTED'
  | 'RISK_REDUCING'
  | 'KILL_SWITCH'
  | 'DAILY_LOSS'
  | 'CONSECUTIVE_LOSS';

export interface ServerRiskAdmission {
  allowed: boolean;
  /** Machine-readable classification so one authoritative gate can label the block. */
  code: ServerRiskAdmissionCode;
  reason: string;
  riskState: PersistentRiskState;
}

export interface ServerRiskAdmissionInput {
  userId: string;
  /** True when the order only reduces exposure (close/cancel recovery). */
  isRiskReducing: boolean;
  /**
   * Execution scope. Daily-loss and consecutive-loss latches are LIVE-only:
   * SHADOW is paper research and must remain broad. The kill switch is always
   * enforced for both scopes. Defaults to LIVE (fail-closed).
   */
  mode?: 'SHADOW' | 'LIVE';
}

export function evaluateServerRiskAdmission(input: ServerRiskAdmissionInput): ServerRiskAdmission {
  const state = getRiskState(input.userId);
  const mode = input.mode ?? 'LIVE';

  // A risk-reducing close/cancel must always be able to flatten exposure —
  // an active halt can never make unwinding impossible.
  if (input.isRiskReducing) {
    return { allowed: true, code: 'RISK_REDUCING', reason: 'Risk-reducing order admitted (halt does not block flattening).', riskState: state };
  }

  if (state.isServerKillSwitchActive) {
    return {
      allowed: false,
      code: 'KILL_SWITCH',
      reason: `Server kill switch active: ${state.killSwitchReason || 'emergency halt'}. New exposure blocked.`,
      riskState: state
    };
  }

  // Loss latches are LIVE-only. SHADOW is paper exploration; applying a
  // real-money daily/consecutive loss halt to it would freeze research (and the
  // counters are not even fed by server SHADOW closes). The kill switch above is
  // still universal.
  if (mode === 'LIVE') {
    const dailyLossLimitAbs = (Number(state.dailyLossLimitPct) / 100) * Number(state.accountEquity);
    if (state.dailyRealizedPnlUSD <= -dailyLossLimitAbs) {
      return {
        allowed: false,
        code: 'DAILY_LOSS',
        reason: `Daily loss limit breached: realized ${state.dailyRealizedPnlUSD} <= -${dailyLossLimitAbs.toFixed(2)}.`,
        riskState: state
      };
    }

    if (state.consecutiveLossCount >= state.maxConsecutiveLosses) {
      return {
        allowed: false,
        code: 'CONSECUTIVE_LOSS',
        reason: `Consecutive loss limit reached: ${state.consecutiveLossCount} >= ${state.maxConsecutiveLosses}.`,
        riskState: state
      };
    }
  }

  return {
    allowed: true,
    code: 'ADMITTED',
    reason: mode === 'SHADOW'
      ? 'Server risk admission passed (SHADOW: loss latches are LIVE-only).'
      : 'Server risk admission passed.',
    riskState: state
  };
}
