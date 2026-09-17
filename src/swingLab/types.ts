// src/swingLab/types.ts
// SWING LAB — RESEARCH ONLY. Isolated from the trading engine.
// A swing prediction is NOT a trade. Nothing here places orders, creates
// positions, or touches the trading journal / evidence / AutoTrader.

export type SwingDirection = 'LONG' | 'SHORT';
export type SwingHorizon = 5 | 10;

/** A single daily bar (ET trading date). */
export interface DailyCandle {
  /** ET calendar date (YYYY-MM-DD). */
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Per-symbol features computed by the scanner (inputs to the decision). */
export interface SwingFeatures {
  symbol: string;
  name: string;
  sector: string;
  lastClose: number;
  prevClose: number;
  /** Simple moving averages of closes. */
  sma20: number | null;
  sma50: number | null;
  ema20: number | null;
  rsi14: number | null;
  atrPct14: number | null;
  return5dPct: number | null;
  return20dPct: number | null;
  /** Distance from the 20-day high, in %. */
  distanceFrom20dHighPct: number | null;
  /** Last volume / 20-day average volume. */
  volumeRatio: number | null;
  /** 20-day average traded value ($) — liquidity proxy. */
  avgTradedValue20d: number | null;
  candlesUsed: number;
}

export interface SwingEligibility {
  eligible: boolean;
  rejectReasons: string[];
}

/** A scored candidate for the daily selection. */
export interface SwingCandidate {
  features: SwingFeatures;
  eligibility: SwingEligibility;
  direction: SwingDirection;
  score: number;
  confidence: number;
  reasons: string[];
}

/** Frozen, immutable selection record. Fields MUST NOT change after publish. */
export interface SwingPrediction {
  /** Stable identity: one prediction per symbol per session date. */
  id: string;
  modelVersion: string;
  sessionDate: string;
  symbol: string;
  name: string;
  sector: string;
  selectionTimestampMs: number;
  referencePrice: number;
  referencePriceSource: string;
  direction: SwingDirection;
  rank: number;
  swingScore: number;
  confidence: number;
  selectionReasons: string[];
  marketContext: {
    regime: string;
    volatilityRegime: string | null;
    universeMedianReturn20dPct: number | null;
    candidatesConsidered: number;
  };
  horizons: SwingHorizon[];
  expectedMovePct: number | null;
  targetPrice: number | null;
  invalidationPrice: number | null;
  /** The exact inputs the decision used (frozen for auditability). */
  inputs: Record<string, number | string | null>;
}

/** An appended observation. Never rewrites the prediction. */
export interface SwingObservation {
  /** ET trading date of the observed close. */
  tradingDate: string;
  /** 1-based trading-day index since selection. */
  dayIndex: number;
  close: number;
  high: number;
  low: number;
  returnPct: number;
  mfePct: number;
  maePct: number;
  targetReached: boolean;
  invalidationReached: boolean;
  /** First of target/invalidation to be touched, cumulative across observations. */
  firstEvent: 'TARGET' | 'INVALIDATION' | 'NEITHER';
  source: string;
}

/** A frozen horizon outcome. Separate from the prediction. */
export interface SwingOutcome {
  horizon: SwingHorizon;
  evaluatedAtMs: number;
  tradingDaysObserved: number;
  status: 'COMPLETED' | 'INSUFFICIENT_DATA';
  returnPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  highestPrice: number | null;
  lowestPrice: number | null;
  targetReached: boolean;
  invalidationReached: boolean;
  firstEvent: 'TARGET' | 'INVALIDATION' | 'NEITHER';
  timeToTargetDays: number | null;
  result: 'POSITIVE' | 'NEGATIVE' | 'FLAT' | 'UNKNOWN';
}

/** One prediction + everything appended afterwards. */
export interface SwingPredictionRecord {
  id: string;
  prediction: SwingPrediction;
  observations: SwingObservation[];
  outcomes: SwingOutcome[];
  updatedAtMs: number;
}

export type SwingUiState = 'TODAY' | 'TRACKING' | 'HISTORY';
