// src/swingLab/config.ts
// SWING LAB — configuration. Research only. Isolated namespace.

import { TOP_LIQUID_EQUITIES, type EquityDefinition } from '../data/contracts.js';
import type { SwingHorizon } from './types.js';

/** Bump when selection logic changes. Old predictions keep their old version. */
export const SWING_MODEL_VERSION = 'SWING_SELECTION_V2_US';

/** The baseline curated universe (reuses the existing US liquid-equity definitions). */
export const SWING_UNIVERSE: readonly EquityDefinition[] = TOP_LIQUID_EQUITIES;

/** Baseline measurement horizons. 10/20 are the expansion horizons; 5 keeps continuity. */
export const SWING_HORIZONS: readonly SwingHorizon[] = [5, 10, 20];

/** Prospectively tracked symmetric return thresholds (%). */
export const SWING_THRESHOLD_PCTS: readonly number[] = [5, 10, 15, 20, 25, 30];

/** Daily bars are the observation basis. */
export const SWING_CANDLE_INTERVAL = '1Day';
/** How much history to request per symbol (covers indicators + tracking + holidays). */
export const SWING_LOOKBACK_DAYS = 120;

export const SWING_LIMITS = {
  /** Hard cap on published selections per session (no forced selection). */
  maxSelectionsPerDay: 5,
  /** Minimum swing score to be published at all. */
  minScore: 55,
  /** Minimum eligible symbols required before a scan is considered meaningful. */
  minUniverseCoverage: 5
} as const;

export const SWING_ELIGIBILITY = {
  minCandles: 60,
  /** US dollar price floor (excludes sub-$10 names; keeps all curated large caps). */
  minPrice: 10,
  /** 20-day average traded value ($) — US large-cap liquidity floor. */
  minAvgTradedValue20d: 20_000_000,
  /** ATR% band: too quiet or too wild is not a swing candidate. */
  minAtrPct: 0.8,
  maxAtrPct: 8.0
} as const;

export const SWING_SCORE_WEIGHTS = {
  trend: 0.28,
  momentum: 0.24,
  relativeStrength: 0.20,
  volume: 0.14,
  volatility: 0.14
} as const;

/** Outcome thresholds for classifying a completed horizon. */
export const SWING_RESULT_FLAT_BAND_PCT = 0.5;

/** Isolated durable namespace (never the trading journal). */
export const SWING_LOCAL_STORAGE_KEY = 'marinedrive.swingLab.predictions.v1';
export const SWING_FIRESTORE_COLLECTION = 'swing_predictions';
export const SWING_STORE_VERSION = 'SWING_STORE_V1';
/** Hard ceiling on cached predictions in local storage (Firestore retains durable history). */
export const SWING_STORE_BOUND = 80;
/**
 * Maximum forward tracking observations retained per record in local storage.
 * Must exceed the longest configured horizon (+ buffer) or a completed 20-day
 * outcome could never be measured from a truncated observation list.
 */
export const SWING_STORE_MAX_OBSERVATIONS_PER_RECORD = Math.max(...SWING_HORIZONS) + 5;

/** Target / invalidation geometry, expressed in ATR multiples. */
export const SWING_TARGET_ATR_MULT = 1.5;
export const SWING_INVALIDATION_ATR_MULT = 1.0;

/** Move-stage thresholds, normalized to the stock's own ATR (not raw %). */
export const SWING_MOVE_STAGE = {
  /** At or below this many ATRs moved over 20 days = still early. */
  earlyMaxAtrMultiple: 2.0,
  /** At or below this many ATRs = active expansion; above = extended. */
  activeMaxAtrMultiple: 5.0,
  /** RSI at/above (long) or at/below (short) is treated as extended. */
  extendedRsiLong: 78,
  extendedRsiShort: 22
} as const;

/** Broad discovery pre-filter (Alpaca screener + batch snapshots). Research only. */
export const SWING_DISCOVERY = {
  /** Most-active symbols requested from the Alpaca screener. */
  mostActivesTop: 100,
  /** Movers (gainers + losers each) requested from the Alpaca screener. */
  moversTop: 50,
  /** Hard cap on symbols snapshotted in one discovery pass (Alpaca batch limit 250). */
  maxDiscoverySymbols: 200,
  /** Eligible names carried into deep daily-bar analysis. */
  maxShortlist: 40,
  /** Hard cap on deep analyses per session (curated baseline + shortlist). */
  maxDeepAnalysis: 50,
  /** Discovery eligibility gates (fail-closed; missing inputs reject). */
  minPrice: 3,
  minDollarVolume: 20_000_000,
  maxSpreadPct: 1.0
} as const;
