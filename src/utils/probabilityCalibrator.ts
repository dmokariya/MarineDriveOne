// src/utils/probabilityCalibrator.ts
// Mathematical Calibration, Bayesian Updating, Monte Carlo Resampling & Empirical Outcome Learning
// Strictly avoids synthetic probability additions or pseudo-metrics.
// Implements Wilson Score 95% Confidence Intervals and Beta-Binomial Bayesian updates.

import { saveEmpiricalOutcomeToFirestore } from '../services/firestoreDurableStore';
import { getTerminalAuthHeaders, isSessionAuthenticated } from './authSession';
import { isTrustedLearningOutcome } from './shadowEvidence';
import type { EvidenceExpiryClass, EvidenceInstrumentType, EvidenceOptionType, EvidencePositionSide } from './evidenceDimensions';
import { emitLearningOutcomeEvent } from './learningEventBus';
import type { CapitalProductivityMetrics } from './capitalProductivityMetrics';
import type { StrategyMandateMetadata } from '../config/strategyMandates';
import type { EventRegimeState, OpportunityClassification } from './exceptionalOpportunity';

export type CalibrationEvidenceContext = Partial<Pick<EmpiricalTradeOutcome,
  'underlying' | 'instrumentType' | 'optionType' | 'positionSide' | 'expiryClass'
>>;

export interface EmpiricalTradeOutcome {
  id: string;
  strategyVersion: string; // e.g. "ORB_BREAKOUT_V1", "VWAP_PULLBACK_V1"
  strategyMandate?: StrategyMandateMetadata;
  strategyMandateVersion?: string | 'UNKNOWN' | 'LEGACY';
  // Item B provenance stamps (set at creation time, never backfilled).
  philosophyVersion?: string | 'UNKNOWN' | 'LEGACY';
  exitPolicyVersion?: string | 'UNKNOWN' | 'LEGACY';
  allocationModelVersion?: string | 'UNKNOWN' | 'LEGACY';
  instrumentExpressionVersion?: string | 'UNKNOWN' | 'LEGACY';
  predictionModelVersion?: string | 'UNKNOWN' | 'LEGACY';
  regimeContextVersion?: string | 'UNKNOWN' | 'LEGACY';
  explorationRole?: 'CORE' | 'EXPLORATION' | 'CHALLENGER' | 'LEGACY';
  symbol: string;
  category: 'INDEX_FNO' | 'STOCK_FNO' | 'EQUITY_INTRADAY';
  underlying?: string;
  instrumentType?: EvidenceInstrumentType;
  optionType?: EvidenceOptionType;
  positionSide?: EvidencePositionSide;
  expiryClass?: EvidenceExpiryClass;
  marketRegime: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY' | 'UNKNOWN';
  timeBucket: 'OPENING_ORB' | 'MIDDAY_CONSOLIDATION' | 'AFTERNOON_TREND';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnlINR: number;
  netPnlINR: number;
  rMultiple: number; // Realized R (e.g. +2.0R, -1.0R)
  costsINR: number;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  timestampMs: number;
  tradingMode?: 'SHADOW' | 'LIVE';
  isExecutionVerified?: boolean | number;
  quoteSource?: string;
  depthAvailable?: boolean | number;
  executionQuality?: string;
  brokerOrderId?: string;
  brokerExitId?: string;
  origin?: 'MANUAL' | 'AUTO';
  keyMarketLevels?: {
    status: 'VERIFIED' | 'UNVERIFIED';
    reason: string;
    orb15mHigh: number;
    orb15mLow: number;
    pdh: number;
    pdl: number;
    pdc: number;
    pivotPoint: number;
    cprTop: number;
    cprBottom: number;
  };
  evidenceProof?: {
    entryDepth?: import('./depthFill').FillLevel[];
    exitDepth?: import('./depthFill').FillLevel[];
    direction: 'BUY' | 'SELL';
    openedAtMs: number;
    instrumentToken: number | string;
    exitInstrumentToken: number | string;
    lotSizeAtEntry: number;
    bidPriceAtEntry: number;
    askPriceAtEntry: number;
    executableDepthAtEntry?: number;
    bidPriceAtExit: number;
    askPriceAtExit: number;
    executableDepthAtExit?: number;
    entryQuoteTimestampMs: number;
    exitQuoteTimestampMs: number;
  };
  capitalProductivityMetrics?: CapitalProductivityMetrics;
  opportunityClassification?: OpportunityClassification;
  opportunityClassificationReasons?: string[];
  eventState?: EventRegimeState;
  exceptionalManagementActivated?: boolean;
  exceptionalRunnerPolicy?: {
    partialProfitPermitted: boolean;
    runnerPermitted: boolean;
    protectiveStopRequired: true;
    protectiveStopPresent: boolean;
    maxExtensionMins: number;
    fallbackMode: 'NORMAL_DEFENSIVE';
  };
  portfolioRiskGovernor?: {
    decision: 'ALLOW' | 'REDUCE' | 'BLOCK';
    portfolioHeatPctAfter: number;
    candidateRiskINR: number;
    reasonCodes: string[];
    learningOverrideAllowed: false;
  };
  // GGMD-028: immutable decision-time snapshot frozen at entry (never mutated downstream).
  decisionTimeSnapshot?: import('./decisionTimeSnapshot').DecisionTimeSnapshot;
}

export interface CalibrationStats {
  sampleSize: number; // N independent trades
  wins: number;
  losses: number;
  breakevens: number;
  empiricalWinRatePct: number; // Raw win rate (wins / total)
  hasValidatedSample: boolean; // True ONLY if N >= 100
  wilsonConfidenceInterval: {
    lowerPct: number;
    upperPct: number;
    confidenceLevelPct: 95;
  };
  bayesianPosterior: {
    priorAlpha: number; // Beta prior alpha
    priorBeta: number;  // Beta prior beta
    posteriorMeanPct: number; // Expected probability under Beta(alpha+wins, beta+losses)
    credibleIntervalLowerPct: number; // 2.5% quantile
    credibleIntervalUpperPct: number; // 97.5% quantile
    isSufficientEvidence: boolean; // True if N >= 30
  };
  monteCarloBootstrap?: {
    iterations: number; // e.g. 2000
    medianWinRatePct: number;
    medianDrawdownPct: number;
    maxDrawdown95thPct: number;
    probabilityOfRuinPct: number; // Probability of drawdown > 10%
    expectedValuePerTradeINR: number;
    isSufficientEvidence: boolean;
  };
  netExpectancyINR: number;
  avgWinINR: number;
  avgLossINR: number;
  avgCostINR: number;
  evidenceLabel: string;
}

const STORAGE_KEY_EMPIRICAL_OUTCOMES = 'marinedrive_empirical_outcomes_v2';
export const MAX_EMPIRICAL_OUTCOMES_RETENTION = 500;

let inMemoryOutcomesCache: EmpiricalTradeOutcome[] | null = null;

export function filterOutcomesByEvidenceContext(
  outcomes: EmpiricalTradeOutcome[],
  context?: CalibrationEvidenceContext
): EmpiricalTradeOutcome[] {
  if (!context) return outcomes;
  const requested = Object.entries(context).filter(([, value]) => value !== undefined);
  return outcomes.filter((outcome) => requested.every(([key, value]) =>
    outcome[key as keyof CalibrationEvidenceContext] === value
  ));
}

/**
 * Retrieves all stored immutable empirical trade records
 * Prefers in-memory / server-synced records, falls back to localStorage
 */
export function getStoredEmpiricalOutcomes(): EmpiricalTradeOutcome[] {
  if (inMemoryOutcomesCache && inMemoryOutcomesCache.length > 0) {
    return inMemoryOutcomesCache;
  }
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY_EMPIRICAL_OUTCOMES);
    const parsed = raw ? JSON.parse(raw) : [];
    inMemoryOutcomesCache = parsed;
    return parsed;
  } catch (err) {
    console.error('[ProbabilityCalibrator] Failed to read empirical trade outcomes:', err);
    return [];
  }
}

/**
 * Syncs empirical trade outcomes from the server-side SQLite database
 */
export async function syncEmpiricalOutcomesFromServer(): Promise<EmpiricalTradeOutcome[]> {
  if (!isSessionAuthenticated()) return getStoredEmpiricalOutcomes();
  try {
    const res = await fetch('/api/trade-evidence/outcomes', {
      headers: { ...getTerminalAuthHeaders() }
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.outcomes)) {
        const pendingLocal = getStoredEmpiricalOutcomes();
        const mergedById = new Map<string, EmpiricalTradeOutcome>(pendingLocal.map(outcome => [outcome.id, outcome]));
        for (const serverOutcome of data.outcomes as EmpiricalTradeOutcome[]) {
          mergedById.set(serverOutcome.id, serverOutcome);
        }
        const merged = [...mergedById.values()]
          .sort((a, b) => Number(b.timestampMs) - Number(a.timestampMs))
          .slice(0, MAX_EMPIRICAL_OUTCOMES_RETENTION);
        inMemoryOutcomesCache = merged;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY_EMPIRICAL_OUTCOMES, JSON.stringify(merged));
        }
        return merged;
      }
    } else {
      console.warn(`[ProbabilityCalibrator] Server SQLite sync returned HTTP ${res.status} ${res.statusText}`);
    }
  } catch (err: any) {
    console.warn('[ProbabilityCalibrator] Server SQLite sync warning (using cached data):', err.message);
  }
  return getStoredEmpiricalOutcomes();
}

/**
 * Stores a verified completed trade to the server-side SQLite database and local cache
 */
export function recordEmpiricalOutcome(outcome: EmpiricalTradeOutcome): void {
  try {
    const list = getStoredEmpiricalOutcomes();
    const updated = [outcome, ...list.filter(o => o.id !== outcome.id)].slice(0, MAX_EMPIRICAL_OUTCOMES_RETENTION);
    inMemoryOutcomesCache = updated;

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_EMPIRICAL_OUTCOMES, JSON.stringify(updated));
    }

    if (typeof window !== 'undefined') {
      // Persist to server SQLite database only (not every evaluation to Firestore per free-tier constraints)
      fetch('/api/trade-evidence/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify(outcome)
      }).then((res) => {
        if (!res.ok) {
          console.warn(`[ProbabilityCalibrator] Failed to persist to server SQLite (${res.status} ${res.statusText})`);
        }
      }).catch(err => console.warn('[ProbabilityCalibrator] Failed to persist to server SQLite:', err.message));
    }
    // Note: Firestore persistence intentionally omitted for free-tier compliance;
    // durable evidence maintained via SQLite + localStorage only.

    // Emit event to update all subscribed UI components and active scanners
    emitLearningOutcomeEvent(outcome);
  } catch (err) {
    console.error('[ProbabilityCalibrator] Failed to record empirical outcome:', err);
  }
}

/**
 * Hydrates empirical outcomes from Firestore data
 */
export function hydrateEmpiricalOutcomesFromDurableSource(durableOutcomes: EmpiricalTradeOutcome[]): void {
  if (!Array.isArray(durableOutcomes) || durableOutcomes.length === 0) return;
  const existing = getStoredEmpiricalOutcomes();
  const map = new Map<string, EmpiricalTradeOutcome>();
  // Existing local first, then override or add durable
  existing.forEach(o => map.set(o.id, o));
  durableOutcomes.forEach(o => map.set(o.id, o));
  const merged = Array.from(map.values())
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, MAX_EMPIRICAL_OUTCOMES_RETENTION);
  inMemoryOutcomesCache = merged;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY_EMPIRICAL_OUTCOMES, JSON.stringify(merged));
  }
}

/**
 * Clears stored empirical trade outcomes in local memory, localStorage and triggers server reset
 */
export function clearStoredEmpiricalOutcomes(): void {
  try {
    inMemoryOutcomesCache = [];
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY_EMPIRICAL_OUTCOMES);
    }
    if (typeof window !== 'undefined') {
      fetch('/api/trade-evidence/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() }
      }).then((res) => {
        if (!res.ok) {
          console.warn(`[ProbabilityCalibrator] Failed to reset SQLite outcomes (${res.status} ${res.statusText})`);
        }
      }).catch((err) => {
        console.warn('[ProbabilityCalibrator] Network error on reset:', err?.message || err);
      });
    }
  } catch (err) {
    console.error('[ProbabilityCalibrator] Failed to clear empirical outcomes:', err);
  }
}

/**
 * Calculates Wilson Score 95% Confidence Interval for a binomial proportion
 * Formula: (p_hat + z^2/(2n) +/- z * sqrt( (p_hat*(1-p_hat) + z^2/(4n)) / n )) / (1 + z^2/n)
 * where z = 1.96 for 95% CI.
 */
export function calculateWilsonScoreInterval(
  wins: number,
  total: number,
  z: number = 1.96
): { lowerPct: number; upperPct: number; isSufficientSample: boolean } {
  if (total === 0) {
    return { lowerPct: 0, upperPct: 0, isSufficientSample: false };
  }

  const p = wins / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const radical = Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);

  const lower = Math.max(0, (center - z * radical) / denominator);
  const upper = Math.min(1, (center + z * radical) / denominator);

  return {
    lowerPct: +(lower * 100).toFixed(1),
    upperPct: +(upper * 100).toFixed(1),
    isSufficientSample: total >= 100
  };
}

/**
 * Calculates Bayesian Beta-Binomial posterior distribution
 * Prior: Beta(alpha0 = 2, beta0 = 2) [Mild skeptical prior centering on 50% with low variance weight]
 */
export function calculateBayesianBetaBinomial(
  wins: number,
  losses: number,
  priorAlpha: number = 2,
  priorBeta: number = 2
): {
  posteriorMeanPct: number;
  credibleIntervalLowerPct: number;
  credibleIntervalUpperPct: number;
  isSufficientEvidence: boolean;
} {
  const total = wins + losses;
  const isSufficientEvidence = total >= 30;

  const alpha = priorAlpha + wins;
  const beta = priorBeta + losses;
  const posteriorMean = alpha / (alpha + beta);

  // Normal approximation to Beta quantiles for 95% Credible Interval
  const variance = (alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1));
  const stdDev = Math.sqrt(variance);

  const lower = Math.max(0, posteriorMean - 1.96 * stdDev);
  const upper = Math.min(1, posteriorMean + 1.96 * stdDev);

  return {
    posteriorMeanPct: +(posteriorMean * 100).toFixed(1),
    credibleIntervalLowerPct: +(lower * 100).toFixed(1),
    credibleIntervalUpperPct: +(upper * 100).toFixed(1),
    isSufficientEvidence
  };
}

/**
 * True Monte Carlo Bootstrap Resampling
 * Samples with replacement from empirical realized returns to simulate forward drawdown and expectancy.
 */
export function runMonteCarloBootstrap(
  outcomes: EmpiricalTradeOutcome[],
  simulatedHorizonTrades: number = 50,
  iterations: number = 2000
): CalibrationStats['monteCarloBootstrap'] {
  if (outcomes.length < 30) {
    return {
      iterations,
      medianWinRatePct: 0,
      medianDrawdownPct: 0,
      maxDrawdown95thPct: 0,
      probabilityOfRuinPct: 0,
      expectedValuePerTradeINR: 0,
      isSufficientEvidence: false
    };
  }

  const pnlList = outcomes.map((o) => o.netPnlINR);
  const winCountList = outcomes.map((o) => (o.result === 'WIN' ? 1 : 0));

  const simDrawdowns: number[] = [];
  const simWinRates: number[] = [];
  let ruinCount = 0; // Drawdown exceeding $10,000 / 10% of 100k

  for (let iter = 0; iter < iterations; iter++) {
    let equity = 100000;
    let peak = 100000;
    let maxDd = 0;
    let winsInRun = 0;

    for (let t = 0; t < simulatedHorizonTrades; t++) {
      const idx = Math.floor(Math.random() * pnlList.length);
      const pnl = pnlList[idx];
      winsInRun += winCountList[idx];

      equity += pnl;
      if (equity > peak) peak = equity;
      const dd = ((peak - equity) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }

    simDrawdowns.push(maxDd);
    simWinRates.push((winsInRun / simulatedHorizonTrades) * 100);
    if (maxDd >= 10.0) ruinCount++;
  }

  simDrawdowns.sort((a, b) => a - b);
  simWinRates.sort((a, b) => a - b);

  const medianDrawdownPct = +(simDrawdowns[Math.floor(iterations * 0.50)]).toFixed(1);
  const maxDrawdown95thPct = +(simDrawdowns[Math.floor(iterations * 0.95)]).toFixed(1);
  const medianWinRatePct = +(simWinRates[Math.floor(iterations * 0.50)]).toFixed(1);
  const probabilityOfRuinPct = +((ruinCount / iterations) * 100).toFixed(1);

  const avgNetPnl = pnlList.reduce((acc, v) => acc + v, 0) / pnlList.length;

  return {
    iterations,
    medianWinRatePct,
    medianDrawdownPct,
    maxDrawdown95thPct,
    probabilityOfRuinPct,
    expectedValuePerTradeINR: +avgNetPnl.toFixed(2),
    isSufficientEvidence: true
  };
}

/**
 * Calibrates empirical probabilities by partitioning historical trades
 * by strategy version, asset class, market regime, and time window.
 */
export function calibrateStrategyProbability(
  strategyVersion: string,
  category?: string,
  marketRegime?: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY',
  includeShadowAndUnverified: boolean = false,
  evidenceContext?: CalibrationEvidenceContext
): CalibrationStats {
  const allOutcomes = getStoredEmpiricalOutcomes();

  // Filter: In live calibration, ONLY consider verified broker-confirmed trades (isExecutionVerified === 1 or true)
  // When includeShadowAndUnverified is false, ONLY include AUTO outcomes so learning is never presented as autonomous-only.
  // When true, include both AUTO and SHADOW but flag as mixed-origin in the evidence label.
  // MD-AUDIT-17: additionally apply the canonical trust gate (isTrustedLearningOutcome)
  // so unverified/off-hours/UNKNOWN-regime/stale outcomes never contaminate a
  // strategy's calibrated win rate.
  const validPool = (includeShadowAndUnverified
    ? allOutcomes
    : allOutcomes.filter((o) => o.origin === 'AUTO'))
    .filter((o) => isTrustedLearningOutcome(o));

  // Partition outcomes by strategy version, asset class, and regime if provided
  let filtered = filterOutcomesByEvidenceContext(
    validPool.filter((o) => o.strategyVersion === strategyVersion),
    evidenceContext
  );
  if (category && filtered.length > 50) {
    const byCategory = filtered.filter((o) => o.category === category || (category.includes('FNO') && o.category.includes('FNO')));
    if (byCategory.length >= 30) filtered = byCategory;
  }
  if (marketRegime && filtered.length > 50) {
    const byRegime = filtered.filter((o) => o.marketRegime === marketRegime);
    if (byRegime.length >= 30) filtered = byRegime;
  }

  const sampleSize = filtered.length;
  const wins = filtered.filter((o) => o.result === 'WIN').length;
  const losses = filtered.filter((o) => o.result === 'LOSS').length;
  const breakevens = filtered.filter((o) => o.result === 'BREAKEVEN').length;

  const empiricalWinRatePct = sampleSize > 0 ? +((wins / sampleSize) * 100).toFixed(1) : 0;
  const hasValidatedSample = sampleSize >= 100;

  const wilson = calculateWilsonScoreInterval(wins, sampleSize);
  const bayesian = calculateBayesianBetaBinomial(wins, losses);
  const monteCarlo = runMonteCarloBootstrap(filtered, 50, 2000);

  const winningTrades = filtered.filter((o) => o.result === 'WIN');
  const losingTrades = filtered.filter((o) => o.result === 'LOSS');
  const breakevenTrades = filtered.filter((o) => o.result === 'BREAKEVEN');

  const avgGrossWinINR = winningTrades.length > 0
    ? +(winningTrades.reduce((acc, t) => acc + (t.grossPnlINR ?? t.netPnlINR + t.costsINR), 0) / winningTrades.length).toFixed(2)
    : 0;
  const avgGrossLossINR = losingTrades.length > 0
    ? +(Math.abs(losingTrades.reduce((acc, t) => acc + (t.grossPnlINR ?? t.netPnlINR + t.costsINR), 0)) / losingTrades.length).toFixed(2)
    : 0;
  const avgWinINR = winningTrades.length > 0
    ? +(winningTrades.reduce((acc, t) => acc + t.netPnlINR, 0) / winningTrades.length).toFixed(2)
    : 0;
  const avgLossINR = losingTrades.length > 0
    ? +(Math.abs(losingTrades.reduce((acc, t) => acc + t.netPnlINR, 0)) / losingTrades.length).toFixed(2)
    : 0;
  const avgCostINR = sampleSize > 0
    ? +(filtered.reduce((acc, t) => acc + t.costsINR, 0) / sampleSize).toFixed(2)
    : 0;

  // Real Expected Value calculation: Direct mathematical average of realized net P&L
  // (gross wins/losses minus costs once, treating breakevens separately).
  const netExpectancyINR = sampleSize >= 30
    ? +(filtered.reduce((acc, t) => acc + t.netPnlINR, 0) / sampleSize).toFixed(2)
    : 0;

  const baseEvidenceLabel = hasValidatedSample
    ? `SAMPLE MATURE — NOT OUT-OF-SAMPLE VALIDATED (N=${sampleSize}, 95% CI: [${wilson.lowerPct}%, ${wilson.upperPct}%])`
    : sampleSize >= 30
    ? `PRELIMINARY EVIDENCE (N=${sampleSize} < 100 threshold, 95% CI: [${wilson.lowerPct}%, ${wilson.upperPct}%])`
    : `INSUFFICIENT EVIDENCE (N=${sampleSize} < 30 minimum)`;
  const manualSampleSize = filtered.filter(o => o.origin === 'MANUAL').length;
  const evidenceLabel = `${baseEvidenceLabel} · AUTO ${filtered.filter(o => o.origin === 'AUTO').length} / MANUAL ${manualSampleSize}${manualSampleSize ? ' · mixed-origin learning, not autonomous-only performance' : ''}`;

  return {
    sampleSize,
    wins,
    losses,
    breakevens,
    empiricalWinRatePct,
    hasValidatedSample,
    wilsonConfidenceInterval: {
      lowerPct: wilson.lowerPct,
      upperPct: wilson.upperPct,
      confidenceLevelPct: 95
    },
    bayesianPosterior: {
      priorAlpha: 2,
      priorBeta: 2,
      ...bayesian
    },
    monteCarloBootstrap: monteCarlo,
    netExpectancyINR,
    avgWinINR,
    avgLossINR,
    avgCostINR,
    evidenceLabel
  };
}

export interface DynamicResearchMetrics {
  sampleSize: number;
  isSufficientEvidence: boolean;
  status: 'VALIDATED' | 'PRELIMINARY' | 'INSUFFICIENT_EVIDENCE';
  profitFactor: number | null;
  profitFactorDisplay: string;
  maxDrawdownPct: number | null;
  maxDrawdownDisplay: string;
  sharpeRatio: number | null;
  sharpeRatioDisplay: string;
  sortinoRatio: number | null;
  sortinoRatioDisplay: string;
  totalNetPnlINR: number;
  evidenceLabel: string;
}

/**
 * Calculates genuine dynamic research metrics strictly from actual broker-confirmed trades.
 * Returns 'INSUFFICIENT EVIDENCE' when sample size N < 30.
 */
export function calculateDynamicResearchMetrics(customOutcomes?: EmpiricalTradeOutcome[], includeShadowAndUnverified: boolean = false): DynamicResearchMetrics {
  const rawOutcomes = customOutcomes || getStoredEmpiricalOutcomes();
  const outcomes = includeShadowAndUnverified
    ? rawOutcomes
    : rawOutcomes.filter(isTrustedLearningOutcome);
  const sampleSize = outcomes.length;

  if (sampleSize < 30) {
    return {
      sampleSize,
      isSufficientEvidence: false,
      status: 'INSUFFICIENT_EVIDENCE',
      profitFactor: null,
      profitFactorDisplay: 'INSUFFICIENT EVIDENCE (N < 30)',
      maxDrawdownPct: null,
      maxDrawdownDisplay: 'INSUFFICIENT EVIDENCE (N < 30)',
      sharpeRatio: null,
      sharpeRatioDisplay: 'INSUFFICIENT EVIDENCE (N < 30)',
      sortinoRatio: null,
      sortinoRatioDisplay: 'INSUFFICIENT EVIDENCE (N < 30)',
      totalNetPnlINR: outcomes.reduce((acc, t) => acc + t.netPnlINR, 0),
      evidenceLabel: `INSUFFICIENT EVIDENCE: Only ${sampleSize} verified trade(s) recorded. Minimum 30 trades required for statistical validity.`
    };
  }

  const grossGains = outcomes
    .filter(t => t.netPnlINR > 0)
    .reduce((acc, t) => acc + t.netPnlINR, 0);
  const grossLosses = Math.abs(
    outcomes
      .filter(t => t.netPnlINR < 0)
      .reduce((acc, t) => acc + t.netPnlINR, 0)
  );

  const profitFactor = grossLosses > 0 ? +(grossGains / grossLosses).toFixed(2) : (grossGains > 0 ? 99.9 : 0);

  // Maximum Drawdown from actual cumulative equity curve
  let peak = 0;
  let runningEquity = 0;
  let maxDdINR = 0;
  let maxDdPct = 0;
  const initialCapital = 100000;
  let currentCap = initialCapital;
  let peakCap = initialCapital;

  for (const t of outcomes) {
    runningEquity += t.netPnlINR;
    currentCap += t.netPnlINR;
    if (currentCap > peakCap) peakCap = currentCap;
    const dd = ((peakCap - currentCap) / peakCap) * 100;
    if (dd > maxDdPct) maxDdPct = dd;
  }

  // Sharpe Ratio from trade returns
  const returns = outcomes.map(t => t.netPnlINR / initialCapital);
  const meanReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + Math.pow(b - meanReturn, 2), 0) / returns.length;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? +((meanReturn / stdDev) * Math.sqrt(252)).toFixed(2) : 0;

  // Sortino Ratio (downside deviation only)
  const downsideReturns = returns.filter(r => r < 0);
  const downsideVariance = downsideReturns.length > 0
    ? downsideReturns.reduce((a, b) => a + Math.pow(b, 2), 0) / returns.length
    : 0;
  const downsideStdDev = Math.sqrt(downsideVariance);
  const sortinoRatio = downsideStdDev > 0 ? +((meanReturn / downsideStdDev) * Math.sqrt(252)).toFixed(2) : 0;

  const totalNetPnlINR = +outcomes.reduce((acc, t) => acc + t.netPnlINR, 0).toFixed(2);
  const status = sampleSize >= 100 ? 'VALIDATED' : 'PRELIMINARY';

  return {
    sampleSize,
    isSufficientEvidence: true,
    status,
    profitFactor,
    profitFactorDisplay: `${profitFactor.toFixed(2)}x`,
    maxDrawdownPct: +maxDdPct.toFixed(1),
    maxDrawdownDisplay: `${maxDdPct.toFixed(1)}%`,
    sharpeRatio,
    sharpeRatioDisplay: `${sharpeRatio.toFixed(2)}`,
    sortinoRatio,
    sortinoRatioDisplay: `${sortinoRatio.toFixed(2)}`,
    totalNetPnlINR,
    evidenceLabel: sampleSize >= 100
      ? `VALIDATED EMPIRICAL EVIDENCE (N=${sampleSize} Trades)`
      : `PRELIMINARY EVIDENCE (N=${sampleSize} Trades, Out-of-Sample Validation In Progress)`
  };
}
