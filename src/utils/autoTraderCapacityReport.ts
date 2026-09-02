// src/utils/autoTraderCapacityReport.ts
// Pure, bounded capacity model so an operator can see EXACTLY why a Shadow
// candidate is (or is not) capacity-eligible: open automated Shadow positions,
// configured capacity, session quota consumed/remaining, and the heat before/after
// a candidate would be added. Read-only observability; never alters trading or risk.

export interface ShadowCapacityReport {
  mode: 'SHADOW' | 'LIVE';
  /** Open automated Shadow positions (origin !== MANUAL). */
  openAutomatedShadow: number;
  /** Open Shadow positions including manual. */
  openShadowTotal: number;
  /** Configured automatic Shadow capacity (bounded to [1, 100]). */
  configuredCapacity: number;
  /** Effective max combined Shadow book (bounded at 120). */
  maxShadowBook: number;
  /** Remaining automatic slots, or 0 when the combined book is full. */
  remainingAutoSlots: number;
  /** Session trades executed so far. */
  sessionTradesCount: number;
  /** Configured session trade target (null = unlimited/continuous). */
  targetSessionTrades: number | null;
  /** Remaining session quota (null when unlimited). */
  remainingQuota: number | null;
  /** Portfolio heat (risk) computed as a percent; null when unknown. */
  heatPct: number | null;
  /** Shadow soft-heat threshold used to compute the heat note. */
  softHeatPct: number;
  /** Shadow max-heat threshold (never altered). */
  maxHeatPct: number;
  /** Human-readable reason a candidate would NOT be capacity-eligible, if any. */
  capacityReason: string | null;
  /** True when an otherwise-tradable candidate is capacity-eligible right now. */
  capacityEligible: boolean;
}

export interface ShadowCapacityReportInput {
  mode: 'SHADOW' | 'LIVE';
  openPositions: Array<{ mode?: string; origin?: string; status?: string }>;
  configuredCapacity: number;
  sessionTradesCount: number;
  targetSessionTrades: number | null;
  heatPct: number | null;
  softHeatPct: number;
  maxHeatPct: number;
}

/**
 * Bounded bound constants mirroring autoTraderCapacity.ts / portfolioRiskGovernor.ts.
 */
export const SHADOW_MAX_BOOK = 120;
export const SHADOW_CAPACITY_FLOOR = 1;
export const SHADOW_CAPACITY_CEILING = 100;
export const LIVE_CAPACITY = 3;

const clampCap = (cap: number): number =>
  Number.isFinite(cap) ? Math.min(SHADOW_CAPACITY_CEILING, Math.max(SHADOW_CAPACITY_FLOOR, Math.floor(cap))) : SHADOW_CAPACITY_FLOOR;

export function buildShadowCapacityReport(input: ShadowCapacityReportInput): ShadowCapacityReport {
  const open = (input.openPositions || []).filter(p => p.status === 'OPEN');
  const isLive = input.mode === 'LIVE';
  const openShadowTotal = isLive ? 0 : open.filter(p => p.mode === 'SHADOW').length;
  const openAutomatedShadow = isLive ? 0 : open.filter(p => p.mode === 'SHADOW' && p.origin !== 'MANUAL').length;

  const configured = isLive ? LIVE_CAPACITY : clampCap(input.configuredCapacity);
  const maxShadowBook = isLive ? LIVE_CAPACITY : SHADOW_MAX_BOOK;
  const remainingAutoSlots = isLive
    ? Math.max(0, LIVE_CAPACITY - open.length)
    : Math.max(0, Math.min(configured - openAutomatedShadow, maxShadowBook - openShadowTotal));

  const unlimited = input.targetSessionTrades === null || (input.targetSessionTrades ?? 0) <= 0;
  const remainingQuota = unlimited ? null : Math.max(0, (input.targetSessionTrades ?? 0) - input.sessionTradesCount);

  const heatPct = input.heatPct ?? null;
  const softHeatPct = input.softHeatPct;
  const maxHeatPct = input.maxHeatPct;

  let capacityReason: string | null = null;
  if (isLive) {
    if (remainingAutoSlots <= 0) capacityReason = 'Live position limit reached.';
  } else {
    if (openShadowTotal >= maxShadowBook) capacityReason = 'Combined Shadow book is full.';
    else if (remainingAutoSlots <= 0) capacityReason = 'Automatic Shadow capacity reached (free a slot or raise capacity).';
  }
  if (remainingQuota !== null && remainingQuota <= 0) {
    capacityReason = capacityReason ? `${capacityReason} Session quota reached.` : 'Session quota reached (auto-pause).';
  }
  if (heatPct !== null && heatPct >= maxHeatPct) {
    capacityReason = capacityReason ? `${capacityReason} Portfolio heat at ${heatPct.toFixed(1)}% >= soft guard.` : `Portfolio heat ${heatPct.toFixed(1)}% reached Shadow guard.`;
  }

  const capacityEligible = capacityReason === null && heatPct !== null && heatPct < maxHeatPct;

  return {
    mode: input.mode,
    openAutomatedShadow,
    openShadowTotal,
    configuredCapacity: configured,
    maxShadowBook,
    remainingAutoSlots,
    sessionTradesCount: input.sessionTradesCount,
    targetSessionTrades: input.targetSessionTrades,
    remainingQuota,
    heatPct,
    softHeatPct,
    maxHeatPct,
    capacityReason,
    capacityEligible
  };
}
