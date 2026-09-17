// src/swingLab/config.ts
// SWING LAB — configuration. Research only. Isolated namespace.

import { TOP_LIQUID_EQUITIES, type EquityDefinition } from '../data/contracts.js';
import type { SwingHorizon } from './types.js';

/** Bump when selection logic changes. Old predictions keep their old version. */
export const SWING_MODEL_VERSION = 'SWING_SELECTION_V1_US';

/** The eligible stock universe (reuses the existing US liquid-equity definitions). */
export const SWING_UNIVERSE: readonly EquityDefinition[] = TOP_LIQUID_EQUITIES;

export const SWING_HORIZONS: readonly SwingHorizon[] = [5, 10];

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
/** Maximum forward tracking observations retained per record in local storage. */
export const SWING_STORE_MAX_OBSERVATIONS_PER_RECORD = 15;

/** Target / invalidation geometry, expressed in ATR multiples. */
export const SWING_TARGET_ATR_MULT = 1.5;
export const SWING_INVALIDATION_ATR_MULT = 1.0;
