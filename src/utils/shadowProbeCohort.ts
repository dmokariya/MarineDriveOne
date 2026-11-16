// src/utils/shadowProbeCohort.ts
// SHADOW-only strategy-bucket probe (operator-directed, time-boxed).
//
// Motivation: a handful of strategy x regime buckets finished net-positive in
// realized SHADOW evidence, but each has too few trades to tell an edge from
// noise. This probe gives a PRE-DECLARED bucket list a bounded ranking boost so
// those buckets accrue evidence faster than broad exploration alone would give
// them.
//
// Hard guarantees:
// - RANK ONLY. It never eliminates a candidate, never rescues an ineligible
//   one, never touches a risk gate, sizing, stop, target, or learning input.
// - SHADOW ONLY. The executor passes this context to the Shadow ranking path.
// - BROAD EXPLORATION CONTINUES. The per-strategy daily coverage quota remains
//   the first sort key, so every strategy is still exercised.
// - FAIL CLOSED + TIME-BOXED. No buckets, or a missing/unparsable `until`
//   timestamp, means the probe is inactive (unchanged behavior). An expired
//   timestamp also means inactive.
//
// Env:
//   MARINEDRIVE_SHADOW_PROBE_BUCKETS="STRATEGY:REGIME,STRATEGY:REGIME,..."
//   MARINEDRIVE_SHADOW_PROBE_UNTIL="2026-12-01T21:00:00Z"  (or epoch ms)

const MAX_PROBE_BUCKETS = 16;
const MAX_PROBE_TOKEN_LEN = 96;

/**
 * Bounded +8 GS nudge. Comparable to the existing +2 focus bump but large
 * enough to win a thesis slot inside the same coverage tier; still smaller than
 * the anti-concentration penalty's reach (-14), so diversification is not
 * overridden.
 */
export const SHADOW_PROBE_RANK_BOOST = 8;

export interface ShadowProbeConfig {
  /** Canonical `${STRATEGY}:${REGIME}` keys. */
  buckets: ReadonlySet<string>;
  untilMs: number | null;
  /** True only when at least one bucket exists AND `until` is a future instant. */
  active: boolean;
}

export const INACTIVE_SHADOW_PROBE: ShadowProbeConfig = {
  buckets: new Set<string>(),
  untilMs: null,
  active: false
};

/** Canonical key; returns '' for an incomplete pair so it can never match. */
export function shadowProbeBucketKey(
  strategyVersion: string | undefined,
  marketRegime: string | undefined
): string {
  const strategy = (strategyVersion || '').trim().toUpperCase();
  const regime = (marketRegime || '').trim().toUpperCase();
  return strategy && regime ? `${strategy}:${regime}` : '';
}

/** Bounded, order-preserving parse. Malformed tokens are skipped, never guessed. */
export function parseShadowProbeBuckets(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  if (typeof raw !== 'string' || !raw.trim()) return out;
  for (const token of raw.split(',')) {
    const trimmed = token.trim();
    if (!trimmed || trimmed.length > MAX_PROBE_TOKEN_LEN) continue;
    const sep = trimmed.lastIndexOf(':');
    if (sep <= 0 || sep >= trimmed.length - 1) continue;
    const key = shadowProbeBucketKey(trimmed.slice(0, sep), trimmed.slice(sep + 1));
    if (!key) continue;
    out.add(key);
    if (out.size >= MAX_PROBE_BUCKETS) break;
  }
  return out;
}

/** ISO timestamp or epoch ms; anything else fails closed to null. */
export function parseShadowProbeUntil(raw: string | undefined): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const text = raw.trim();
  const numeric = Number(text);
  const ms = Number.isFinite(numeric) ? numeric : Date.parse(text);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function resolveShadowProbeConfig(
  rawBuckets: string | undefined,
  rawUntil: string | undefined,
  nowMs: number
): ShadowProbeConfig {
  const buckets = parseShadowProbeBuckets(rawBuckets);
  const untilMs = parseShadowProbeUntil(rawUntil);
  const active = buckets.size > 0 && untilMs !== null && nowMs < untilMs;
  return { buckets, untilMs, active };
}

/** Env-backed config. Never throws: a bad value fails closed to inactive. */
export function shadowProbeConfigFromEnv(nowMs: number): ShadowProbeConfig {
  try {
    if (typeof process === 'undefined' || !process.env) return INACTIVE_SHADOW_PROBE;
    return resolveShadowProbeConfig(
      process.env.MARINEDRIVE_SHADOW_PROBE_BUCKETS,
      process.env.MARINEDRIVE_SHADOW_PROBE_UNTIL,
      nowMs
    );
  } catch {
    return INACTIVE_SHADOW_PROBE;
  }
}

/** True only while the probe is active and the candidate matches a declared bucket. */
export function isShadowProbeBucket(
  config: ShadowProbeConfig | undefined,
  strategyVersion: string | undefined,
  marketRegime: string | undefined
): boolean {
  if (!config || !config.active || config.buckets.size === 0) return false;
  const key = shadowProbeBucketKey(strategyVersion, marketRegime);
  return key !== '' && config.buckets.has(key);
}
