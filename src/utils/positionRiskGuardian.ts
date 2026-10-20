import { ActivePosition } from '../types.js';
import { lookupLiveQuote, evaluateRiskGuardianExit } from './quoteLookup.js';
import { shadowExitPolicyVariant, evaluateShadowTimeStopDominantExit, evaluateShadowNoTargetExit, evaluateShadowMfeTrailExit } from './exitPolicyVariant.js';

export interface RiskGuardianEvaluationResult {
  updatedPositions?: Array<{
    id: string;
    trailingStopLossPrice?: number;
    isBreakevenLocked?: boolean;
    breakevenLockedPrice?: number;
    holdingTimeMins?: number;
  }>;
  triggeredExits: Array<{
    position: ActivePosition;
    exitReason: string;
    description: string;
  }>;
}

/**
 * Iterates across active open positions and evaluates stop-loss, dynamic trailing SL, breakeven locking, and time stops.
 * Returns proposed state updates and triggered exits without side-effects.
 */
export function evaluateAllOpenPositionsRisk(
  positions: ActivePosition[],
  quotes: Record<string, any>
): RiskGuardianEvaluationResult {
  const openPositions = positions.filter((p) => p.status === 'OPEN');
  if (openPositions.length === 0) {
    return { triggeredExits: [] };
  }

  const updatedPositions: NonNullable<RiskGuardianEvaluationResult['updatedPositions']> = [];
  const triggeredExits: RiskGuardianEvaluationResult['triggeredExits'] = [];

  for (const pos of openPositions) {
    const isUnmanagedBrokerImport =
      pos.mode === 'LIVE' &&
      pos.autoTimeStopEnabled === false &&
      pos.autoTrailingStopEnabled === false &&
      !pos.stopLossPrice &&
      !pos.targetPrice;
    if (isUnmanagedBrokerImport) continue;

    const q = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    const isLtpAvail = !!(q && typeof q.lastPrice === 'number' && q.lastPrice > 0 && q.isLtpAvailable !== false);

    // Fail Closed: If real Zerodha quote is missing, freeze risk guardian evaluation
    if (!isLtpAvail) continue;

    const livePrice = q.lastPrice;
    const holdingMins = pos.openedAtMs
      ? Math.floor((Date.now() - pos.openedAtMs) / 60000)
      : (pos.holdingTimeMins || 0);

    const exitInput = {
      symbol: pos.symbol,
      direction: pos.direction,
      entryPrice: pos.entryPrice,
      currentPrice: livePrice,
      stopLossPrice: pos.stopLossPrice,
      initialStopLossPrice: pos.initialStopLossPrice || pos.stopLossPrice,
      targetPrice: pos.targetPrice,
      trailingStopLossPrice: pos.trailingStopLossPrice,
      isBreakevenLocked: pos.isBreakevenLocked,
      highestPriceReached: Math.max(pos.highestPriceReached || pos.entryPrice, livePrice),
      lowestPriceReached: Math.min(pos.lowestPriceReached || pos.entryPrice, livePrice),
      holdingTimeMins: holdingMins,
      maxAllowedMins: pos.maxAllowedMins || 12,
      executionStrategyTag: pos.executionStrategyTag,
      legRoleTag: pos.legRoleTag,
      isOptionSell: pos.isOptionSell,
      isDualLeg: pos.isDualLeg
    };
    // SHADOW-only opt-in exit-policy experiment (MARINEDRIVE_SHADOW_EXIT_POLICY).
    // LIVE positions always use the default evaluator; default flag = current behavior.
    const variant = pos.mode === 'SHADOW' ? shadowExitPolicyVariant() : 'DEFAULT';
    const evaluation = variant === 'TIME_STOP'
      ? evaluateShadowTimeStopDominantExit(exitInput, livePrice)
      : variant === 'NO_TARGET'
        ? evaluateShadowNoTargetExit(exitInput, livePrice)
        : variant === 'TRAIL_MFE_50'
          ? evaluateShadowMfeTrailExit(exitInput, livePrice, 0.5)
          : variant === 'TRAIL_MFE_75'
            ? evaluateShadowMfeTrailExit(exitInput, livePrice, 0.75)
            : evaluateRiskGuardianExit(exitInput, livePrice);

    const needsTSLUpdate = evaluation.suggestedTSL && evaluation.suggestedTSL !== pos.trailingStopLossPrice;
    const needsBreakevenUpdate = evaluation.isBreakevenLocked !== pos.isBreakevenLocked;

    if (needsTSLUpdate || needsBreakevenUpdate) {
      updatedPositions.push({
        id: pos.id,
        trailingStopLossPrice: evaluation.suggestedTSL || pos.trailingStopLossPrice,
        isBreakevenLocked: evaluation.isBreakevenLocked,
        breakevenLockedPrice: evaluation.breakevenLockedPrice,
        holdingTimeMins: holdingMins
      });
    }

    if (evaluation.shouldExit && evaluation.exitReason) {
      triggeredExits.push({
        position: pos,
        exitReason: evaluation.exitReason,
        description: evaluation.description
      });
    }
  }

  return {
    updatedPositions: updatedPositions.length > 0 ? updatedPositions : undefined,
    triggeredExits
  };
}
