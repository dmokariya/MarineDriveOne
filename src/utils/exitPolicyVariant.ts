// src/utils/exitPolicyVariant.ts
// SHADOW-only exit-policy experiment (opt-in, default OFF).
//
// Motivation: the real-bar walk-forward exit study (`historicalExitPolicyStudy`)
// found a TIME_STOP policy (+0.198R/trade) and TRAILING_ATR (+0.153R) beat the
// fixed 1R/2R targets (-0.047R / -0.014R). The default live evaluator exits on a
// fixed target, which the study says caps winners early and turns a small entry
// edge into a loss. This variant removes the fixed-target early exit and fires
// the time stop on schedule, so the policy can be A/B-tested in SHADOW without
// changing LIVE behavior.
//
// Safety: opt-in via `MARINEDRIVE_SHADOW_EXIT_POLICY=TIME_STOP`; applied ONLY to
// SHADOW positions (`pos.mode === 'SHADOW'`). The hard risk stop is NEVER removed.
// The default (`DEFAULT`) path is unchanged.

import { evaluateRiskGuardianExit } from './quoteLookup.js';

/** Read the SHADOW-only exit-policy experiment flag. Defaults to DEFAULT (off). */
export type ShadowExitPolicyVariant = 'DEFAULT' | 'TIME_STOP' | 'NO_TARGET';

export function shadowExitPolicyVariant(): ShadowExitPolicyVariant {
  try {
    if (typeof process !== 'undefined' && process.env) {
      const v = process.env.MARINEDRIVE_SHADOW_EXIT_POLICY;
      if (v === 'TIME_STOP' || v === 'NO_TARGET') return v;
    }
  } catch {
    // browser / restricted runtime: no process.env
  }
  return 'DEFAULT';
}

export interface ShadowExitVariantInput {
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  stopLossPrice: number;
  initialStopLossPrice?: number;
  trailingStopLossPrice?: number;
  isBreakevenLocked?: boolean;
  holdingTimeMins?: number;
  maxAllowedMins?: number;
}

export interface ExitPolicyEvaluation {
  shouldExit: boolean;
  exitReason: 'STOP_LOSS_HIT' | 'TRAILING_STOP_HIT' | 'TARGET_HIT' | 'TIME_STOP_EXPIRED' | null;
  description: string;
  suggestedTSL: number;
  isBreakevenLocked: boolean;
  breakevenLockedPrice: number;
  rMultipleAchieved: number;
}

/**
 * TIME-STOP-DOMINANT exit policy (SHADOW experiment).
 * - Hard risk stop: kept (capital protection never removed).
 * - Fixed target: DISABLED (the change; no early profit cap).
 * - Time stop: fires on schedule regardless of small P&L.
 * Pure and side-effect free.
 */
export function evaluateShadowTimeStopDominantExit(
  pos: ShadowExitVariantInput,
  liveLtp: number
): ExitPolicyEvaluation {
  const suggestedTSL = pos.trailingStopLossPrice || pos.stopLossPrice || 0;
  const isBreakevenLocked = pos.isBreakevenLocked || false;
  const breakevenLockedPrice = pos.entryPrice;
  const base = { suggestedTSL, isBreakevenLocked, breakevenLockedPrice, rMultipleAchieved: 0 };

  if (!liveLtp || liveLtp <= 0) {
    return { shouldExit: false, exitReason: null, description: 'LTP UNAVAILABLE (Fail Closed): risk evaluation frozen.', ...base };
  }

  const isBuy = pos.direction === 'BUY';
  const initialSL = pos.initialStopLossPrice || pos.stopLossPrice;
  const risk = Math.max(0.20, Math.abs(pos.entryPrice - initialSL));
  const pnlDiff = isBuy ? liveLtp - pos.entryPrice : pos.entryPrice - liveLtp;
  const pnlPct = pos.entryPrice > 0 ? (pnlDiff / pos.entryPrice) * 100 : 0;
  const rMultipleAchieved = +(pnlDiff / risk).toFixed(2);

  // Hard risk stop is NEVER removed.
  if (pos.stopLossPrice > 0 &&
      ((isBuy && liveLtp <= pos.stopLossPrice) || (!isBuy && liveLtp >= pos.stopLossPrice))) {
    return {
      shouldExit: true,
      exitReason: 'STOP_LOSS_HIT',
      description: `[TIME_STOP policy] Risk stop breached at $${liveLtp.toFixed(2)} (${pnlPct.toFixed(1)}%).`,
      ...base, rMultipleAchieved
    };
  }

  // Time stop fires on schedule regardless of small P&L (no fixed-target cap).
  const maxMins = pos.maxAllowedMins && pos.maxAllowedMins > 0 ? pos.maxAllowedMins : 30;
  const holdingMins = pos.holdingTimeMins || 0;
  if (holdingMins >= maxMins) {
    return {
      shouldExit: true,
      exitReason: 'TIME_STOP_EXPIRED',
      description: `[TIME_STOP policy] Holding window elapsed (${holdingMins}/${maxMins}m, ${pnlPct.toFixed(1)}%, ${rMultipleAchieved > 0 ? '+' : ''}${rMultipleAchieved}R).`,
      ...base, rMultipleAchieved
    };
  }

  return {
    shouldExit: false,
    exitReason: null,
    description: `[TIME_STOP policy] Holding (${holdingMins}/${maxMins}m, ${pnlPct.toFixed(1)}%, ${rMultipleAchieved > 0 ? '+' : ''}${rMultipleAchieved}R).`,
    ...base, rMultipleAchieved
  };
}

/**
 * NO-TARGET exit policy (SHADOW experiment): keep the DEFAULT evaluator's hard
 * stop, dynamic trailing/breakeven ratchet, and time stop, but REMOVE the fixed
 * target exit. Both the real-bar exit study and the decision-grade grid found
 * fixed 1R/2R targets are the losing lever while trailing/time exits carry the
 * positive R. Implemented as a thin wrapper over the unchanged default evaluator
 * so no stop/trailing/threshold behavior changes — only the TARGET_HIT exit is
 * downgraded to "keep holding". Pure and side-effect free.
 */
export function evaluateShadowNoTargetExit(
  pos: Parameters<typeof evaluateRiskGuardianExit>[0],
  liveLtp: number
): ExitPolicyEvaluation {
  const base = evaluateRiskGuardianExit(pos, liveLtp);
  if (base.exitReason !== 'TARGET_HIT') return base;
  const target = Number(pos.targetPrice) || 0;
  return {
    shouldExit: false,
    exitReason: null,
    description: `[NO_TARGET policy] Fixed target $${target.toFixed(2)} suppressed — holding for trailing/hard/time stop. ${base.description}`,
    suggestedTSL: base.suggestedTSL,
    isBreakevenLocked: base.isBreakevenLocked,
    breakevenLockedPrice: base.breakevenLockedPrice,
    rMultipleAchieved: base.rMultipleAchieved
  };
}
