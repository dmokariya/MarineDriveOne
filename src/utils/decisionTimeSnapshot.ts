// src/utils/decisionTimeSnapshot.ts
// GGMD-028: one immutable decision-time snapshot captured at entry and carried
// byte-for-byte into the outcome, so later processing is judged against what was
// actually known at decision time — never against current market values.
//
// Read-only helper module. Nothing here mutates trading, risk, or learning, and
// the snapshot is frozen on creation so downstream copies cannot silently drift.

import { etMinutesOfDay } from './etClock';

/** Canonical US ET session bucket for a UTC epoch-millis timestamp. */
export type UsSessionBucket = 'PRE_MARKET' | 'REGULAR' | 'POST_MARKET' | 'CLOSED';

export function getUsSessionBucket(ms: number = Date.now()): UsSessionBucket {
  const etMinutes = etMinutesOfDay(ms);
  if (etMinutes < 570) return 'PRE_MARKET';
  if (etMinutes < 960) return 'REGULAR';
  if (etMinutes < 1200) return 'POST_MARKET';
  return 'CLOSED';
}

/**
 * Immutable decision-time context frozen at entry. Fields present only when
 * genuinely known; absence means UNKNOWN, never fabricated.
 */
export interface DecisionTimeSnapshot {
  symbol: string;
  capturedAtMs: number;
  sessionBucket: UsSessionBucket;
  /** Canonical regime label (BULLISH_TREND / BEARISH_TREND / CHOPPY_SIDEWAYS / HIGH_VOLATILITY / UNKNOWN). */
  marketRegime: string;
  volatilityContext?: {
    rvol?: number;
    atr?: number;
  };
  /** Multi-timeframe alignment, only when computed. */
  mtfStatus?: string;
  strategyVersion?: string;
  predictionVersion?: string;
  /** Feed/quote provenance at decision time (e.g. 'ALPACA_LIVE'). */
  quoteSource?: string;
}

export interface DecisionTimeSnapshotInput {
  symbol: string;
  marketRegime?: string;
  rvol?: number;
  atr?: number;
  mtfStatus?: string;
  strategyVersion?: string;
  predictionVersion?: string;
  quoteSource?: string;
  capturedAtMs?: number;
}

/**
 * Build a frozen decision-time snapshot. The returned object is deeply frozen so
 * it cannot be mutated by later outcome processing.
 */
export function buildDecisionTimeSnapshot(input: DecisionTimeSnapshotInput): DecisionTimeSnapshot {
  const capturedAtMs = input.capturedAtMs ?? Date.now();
  const snapshot: DecisionTimeSnapshot = {
    symbol: input.symbol,
    capturedAtMs,
    sessionBucket: getUsSessionBucket(capturedAtMs),
    marketRegime: input.marketRegime ?? 'UNKNOWN',
    volatilityContext: {
      rvol: input.rvol,
      atr: input.atr
    },
    mtfStatus: input.mtfStatus,
    strategyVersion: input.strategyVersion,
    predictionVersion: input.predictionVersion,
    quoteSource: input.quoteSource
  };
  return deepFreeze(snapshot);
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      const value = (obj as Record<string, unknown>)[key];
      if (value && typeof value === 'object') deepFreeze(value);
    }
  }
  return obj;
}

/** Read-only copy helper for verification/audit paths that need a serializable clone. */
export function copyDecisionTimeSnapshot(snapshot: DecisionTimeSnapshot): DecisionTimeSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as DecisionTimeSnapshot;
}
