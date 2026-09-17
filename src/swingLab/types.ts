// src/swingLab/types.ts
// SWING LAB — RESEARCH ONLY. Isolated from the trading engine.
// A swing prediction is NOT a trade. Nothing here places orders, creates
// positions, or touches the trading journal / evidence / AutoTrader.

export type SwingDirection = 'LONG' | 'SHORT';
export type SwingHorizon = 5 | 10 | 20;

/**
 * How far a move has already progressed at selection time. Prefer EARLY/ACTIVE
 * where substantial movement may remain; EXTENDED means most of the move is likely done.
 * UNKNOWN is the fail-closed value when the required inputs are unavailable.
 */
export type SwingMoveStage = 'EARLY_EXPANSION' | 'ACTIVE_EXPANSION' | 'EXTENDED' | 'UNKNOWN';

export interface SwingMoveStageResult {
  stage: SwingMoveStage;
  reasons: string[];
}

/** Which discovery path surfaced a symbol. */
export type SwingDiscoverySource = 'MOST_ACTIVE' | 'MOVER_GAINER' | 'MOVER_LOSER' | 'CURATED_BASELINE';

/** Snapshot-derived discovery metrics (cheap pre-filter inputs, no deep history). */
export interface SwingDiscoveryMetrics {
  symbol: string;
  price: number | null;
  prevClose: number | null;
  changePct: number | null;
  gapPct: number | null;
  rangePct: number | null;
  dollarVolume: number | null;
  spreadPct: number | null;
  feed: string;
}

/** A symbol that survived the cheap discovery gate. Not a trade; not a prediction. */
export interface SwingDiscoveryCandidate {
  symbol: string;
  sources: SwingDiscoverySource[];
  metrics: SwingDiscoveryMetrics;
  score: number;
  reasons: string[];
  eligible: boolean;
  rejectReasons: string[];
}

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
  /** Move stage at the moment of selection (frozen; never recomputed later). */
  moveStage: SwingMoveStage;
  expectedMovePct: number | null;
  targetPrice: number | null;
  invalidationPrice: number | null;
  /** Which discovery path(s) surfaced the symbol, and the cheap pre-filter score. */
  discovery?: {
    sources: SwingDiscoverySource[];
    discoveryScore: number | null;
  };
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
  /** Direction-adjusted return divided by the invalidation distance (risk unit). */
  rMultiple?: number | null;
  /** Trading-day index when the maximum favourable excursion was first reached. */
  timeToMfeDays?: number | null;
  /** Trading-day index when the maximum adverse excursion was first reached. */
  timeToMaeDays?: number | null;
  /** Worst adverse excursion observed over the horizon (%). */
  maxAdverseGapPct?: number | null;
}

/** One symmetric return threshold and whether/when it was reached. */
export interface SwingThresholdHit {
  thresholdPct: number;
  kind: 'UP' | 'DOWN';
  reached: boolean;
  /** 1-based trading day the threshold was first reached, or null. */
  dayIndex: number | null;
}

/**
 * Prospectively derived threshold ladder + timing stats. Computed on read from the
 * append-only observations so it never rewrites the frozen prediction.
 */
export interface SwingThresholdLadder {
  up: SwingThresholdHit[];
  down: SwingThresholdHit[];
  timeToMfeDays: number | null;
  timeToMaeDays: number | null;
  maxAdverseGapPct: number | null;
  rMultiple: number | null;
  return10dPct: number | null;
  return20dPct: number | null;
  moveStageAtSelection: SwingMoveStage;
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
