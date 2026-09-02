// src/utils/dualLegComboExit.ts
// Utility for linking dual-leg combo / strangle square-offs (GG-025)

import { ActivePosition } from '../types.js';

export interface LinkedComboExitResolution {
  primaryPosition: ActivePosition;
  linkedPositionsToExit: ActivePosition[];
  comboGroupId?: string;
  reason: string;
}

/**
 * Finds all active paired combo legs that should be exited together when a primary leg exits.
 * Links legs by comboGroupId or linkedHedgeId.
 */
export function resolveLinkedComboExits(
  exitedPos: ActivePosition,
  allPositions: ActivePosition[],
  primaryExitReason: string = 'COMBO_LEG_EXITED'
): LinkedComboExitResolution {
  const comboGroupId = exitedPos.comboGroupId;
  const linkedHedgeId = exitedPos.linkedHedgeId;

  if (!comboGroupId && !linkedHedgeId && !exitedPos.isDualLeg) {
    return {
      primaryPosition: exitedPos,
      linkedPositionsToExit: [],
      comboGroupId: undefined,
      reason: primaryExitReason
    };
  }

  // Find other open positions matching the same comboGroupId or linkedHedgeId
  const linkedPositions = allPositions.filter(p => {
    if (p.id === exitedPos.id || p.status === 'CLOSED') return false;
    if (comboGroupId && p.comboGroupId === comboGroupId) return true;
    if (linkedHedgeId && (p.id === linkedHedgeId || p.linkedHedgeId === exitedPos.id || p.linkedHedgeId === linkedHedgeId)) return true;
    if (exitedPos.isDualLeg && p.isDualLeg && p.symbol.split(' ')[0] === exitedPos.symbol.split(' ')[0]) {
      // Sibling dual-leg option with same underlying
      return true;
    }
    return false;
  });

  const reason = `LINKED_COMBO_AUTO_EXIT (Triggered by ${exitedPos.symbol} [${primaryExitReason}])`;

  return {
    primaryPosition: exitedPos,
    linkedPositionsToExit: linkedPositions,
    comboGroupId: comboGroupId || linkedHedgeId,
    reason
  };
}
