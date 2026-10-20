/**
 * Display-only champion selection rules.
 *
 * `SHADOW_EXPLORATION_V1` is the unstrategized FALLBACK bucket, not a strategy.
 * It must never be crowned champion, and a row whose evidence tier is
 * INSUFFICIENT DATA must not be crowned either. Research-only; never promotes,
 * persists, or alters trading.
 */
export const FALLBACK_STRATEGY_VERSION = 'SHADOW_EXPLORATION_V1';

export function isFallbackStrategyVersion(strategyVersion: string): boolean {
  return String(strategyVersion || '').toUpperCase() === FALLBACK_STRATEGY_VERSION;
}

export function isChampionEligible(strategyVersion: string, evidenceTier: string): boolean {
  return !isFallbackStrategyVersion(strategyVersion) && evidenceTier !== 'INSUFFICIENT DATA';
}
