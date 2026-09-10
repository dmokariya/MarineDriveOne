// server/riskEnforcement.ts
// GGMD-03: broker-neutral server-side risk admission. Runs immediately before
// any broker placeOrder call so the SERVER is the final authority — not browser
// gating. Pure and side-effect free (read-only over persistent risk state), so
// it never double-counts and never mutates state.

import { getRiskState, type PersistentRiskState } from './riskStore';

export interface ServerRiskAdmission {
  allowed: boolean;
  reason: string;
  riskState: PersistentRiskState;
}

export interface ServerRiskAdmissionInput {
  userId: string;
  /** True when the order only reduces exposure (close/cancel recovery). */
  isRiskReducing: boolean;
}

export function evaluateServerRiskAdmission(input: ServerRiskAdmissionInput): ServerRiskAdmission {
  const state = getRiskState(input.userId);

  // A risk-reducing close/cancel must always be able to flatten exposure —
  // an active halt can never make unwinding impossible.
  if (input.isRiskReducing) {
    return { allowed: true, reason: 'Risk-reducing order admitted (halt does not block flattening).', riskState: state };
  }

  if (state.isServerKillSwitchActive) {
    return {
      allowed: false,
      reason: `Server kill switch active: ${state.killSwitchReason || 'emergency halt'}. New exposure blocked.`,
      riskState: state
    };
  }

  const dailyLossLimitAbs = (Number(state.dailyLossLimitPct) / 100) * Number(state.accountEquity);
  if (state.dailyRealizedPnlINR <= -dailyLossLimitAbs) {
    return {
      allowed: false,
      reason: `Daily loss limit breached: realized ${state.dailyRealizedPnlINR} <= -${dailyLossLimitAbs.toFixed(2)}.`,
      riskState: state
    };
  }

  if (state.consecutiveLossCount >= state.maxConsecutiveLosses) {
    return {
      allowed: false,
      reason: `Consecutive loss limit reached: ${state.consecutiveLossCount} >= ${state.maxConsecutiveLosses}.`,
      riskState: state
    };
  }

  return { allowed: true, reason: 'Server risk admission passed.', riskState: state };
}
