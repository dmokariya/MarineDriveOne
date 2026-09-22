// src/config/marineDriveStrategyStatus.ts
// Human overlay for US/Alpaca strategy status. Runtime Shadow lifecycle is owned
// by `src/utils/marineDriveBrain.ts` (MD-BRAIN-01). Only DISABLED here is a human
// veto that Brain cannot override. PROMOTED/DEMOTED rows are historical notes and
// do not drive candidate generation (the scanner excludes DISABLED only).

export type StrategyStatus = 'ENABLED' | 'PROMOTED' | 'DEMOTED' | 'DISABLED';

export interface StrategyStatusEntry {
  version: string;
  status: StrategyStatus;
  rationale: string;
  updatedAt: string; // ISO date
  evidence?: {
    sampleSize: number;
    winRate: number;
    netPnLUSD: number;
    tier: string;
  };
}

/**
 * Current human strategy-status overrides for the US terminal.
 *
 * Empty by default: no strategy is human-vetoed. Add a `DISABLED` row to stop a
 * strategy from generating candidates (the only status Brain cannot change).
 * Update after weekly evidence review; always include rationale + evidence.
 */
export const MARINEDRIVE_STRATEGY_STATUS: readonly StrategyStatusEntry[] = [];

/** Get status for a strategy version; defaults to ENABLED if not listed. */
export function getStrategyStatus(version: string): StrategyStatus {
  const entry = MARINEDRIVE_STRATEGY_STATUS.find((s) => s.version === version);
  return entry?.status ?? 'ENABLED';
}

/** Human veto only. Brain cannot set or clear DISABLED. */
export function isHumanDisabledStrategy(version: string): boolean {
  return getStrategyStatus(version) === 'DISABLED';
}

/** Filter strategies to only those not DISABLED. */
export function filterActiveStrategies<T extends { version: string }>(strategies: readonly T[]): T[] {
  return strategies.filter((s) => getStrategyStatus(s.version) !== 'DISABLED');
}

/** Get disabled strategies. */
export function getDisabledStrategies(): string[] {
  return MARINEDRIVE_STRATEGY_STATUS.filter((s) => s.status === 'DISABLED').map((s) => s.version);
}
