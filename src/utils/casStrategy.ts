// src/utils/casStrategy.ts
// CAS_CLOSE_FLOW_V1 — Closing Auction / Closing Action Strategy (SHADOW RESEARCH ONLY).
// Detects US market-close (15:00–15:55 ET detection window, forced
// time-stop by 16:00 ET) closing-flow setups on the four variants:
//   CLOSE_BREAKOUT_CONTINUATION, CLOSE_TRAP_REVERSAL, VWAP_CLOSE_MAGNET, EXPIRY_PIN_UNPIN.
//
// Hard safety invariants:
//  - RESEARCH mandate only: these signals can never be upgraded to Live here.
//  - Fail-closed: candidate detection requires broker-backed candles and verified
//    key market levels. Missing / synthetic / not-broker-backed input yields NO candidate.
//  - Time window: no candidate may be produced after the 15:55 ET last-entry cutoff,
//    and a leaving setup must carry an explicit 16:00 ET planned-exit time-stop.
//  - This module never re-rates, re-ranks, or alters any other strategy, and it does
//    NOT touch Live ranking, risk gates, or learning eligibility. Downstream execution
//    still flows through executionEligibility, candidatePolicy, and capacity/quotas.

import { CandleData, LiveTradeSignal } from '../types.js';
import { etMinutesOfDay } from './etClock.js';
import { mapAlpacaExchange } from './alpacaReconciliation.js';
import { calculateEMA, calculateRSI } from './quant/technicalIndicators.js';
import { calculateTrueVWAP } from './technicalIndicators.js';
import { calculateDepthImbalance } from './quant/orderFlowDepth.js';
import { evaluateMultiTimeframeAlignment } from './quant/multiTimeframeConfluence.js';
import { evaluatePcrConfluence } from './quant/confluenceEngine.js';

export type CasVariant =
  | 'CLOSE_BREAKOUT_CONTINUATION'
  | 'CLOSE_TRAP_REVERSAL'
  | 'VWAP_CLOSE_MAGNET'
  | 'EXPIRY_PIN_UNPIN';

export type CasClosingFlowReason =
  | 'TIME_WINDOW_CLOSED'
  | 'UNVERIFIED_KEY_LEVELS'
  | 'MISSING_VERIFIED_CANDLES'
  | 'DIRECTION_INPUT_MISSING'
  | 'DEPTH_INPUT_MISSING';

export interface CasInput {
  /** Broker-backed 1m/5m candle series for the contract. Must pass isVerifiedCandle. */
  candles?: CandleData[];
  /** Verified key market levels (pdh/pdl/pdc/pivot/cpr). */
  levels?: { status: 'VERIFIED' | 'UNVERIFIED'; orb15mHigh: number; orb15mLow: number; pdh: number; pdl: number; pdc: number; pivotPoint: number; cprTop: number; cprBottom: number } | null;
  /** Live LTP. Must be positive to produce a candidate. */
  lastPrice?: number;
  /** Best bid / best ask prices for depth imbalance. */
  bid?: number;
  ask?: number;
  /** Top-5 bid/ask quantity levels for depth imbalance (same shape as orderFlowDepth). */
  depth?: { buy: Array<{ price: number; quantity: number }>; sell: Array<{ price: number; quantity: number }> };
  /** Put-Call Ratio for the underlying (optional; 0/absent = neutral). */
  pcr?: number;
  /** Option style; only options are allowed for EXPIRY_PIN_UNPIN. */
  optionStyle?: 'CALL' | 'PUT' | 'EQUITY';
  /** Days to expiry (optional). EXPIRY_PIN_UNPIN requires a small DTE. */
  daysToExpiry?: number;
  /** Whether this is an option contract. */
  isOption?: boolean;
  /** Current epoch milliseconds used to compute the ET clock. */
  nowMs?: number;
  /** Instrument token forwarded to the signal (needed for EXECUTE eligibility). */
  instrumentToken?: string | number;
  /** Tradingsymbol for the zerodha payload. */
  tradingsymbol?: string;
  /** Underlying symbol for evidence. */
  underlyingSymbol?: string;
  /** Quantity forwarded to the zerodha payload (lot-normalizable downstream). */
  quantity?: number;
}

export interface CasClosingFlowAssessment {
  signals: LiveTradeSignal[];
  observedVariant: CasVariant | null;
  direction: 'BUY' | 'SELL' | null;
  modelScore: number;
  stoppedReason: CasClosingFlowReason | null;
  rationale: string;
}

// ET = America/New_York. Convert a UTC timestamp into minutes-past-midnight in ET.
const CLOSE_DETECT_START_ET = 15 * 60; // 15:00 ET
const CLOSE_LAST_ENTRY_ET = 15 * 60 + 55; // 15:55 ET
const CLOSE_TIME_STOP_ET = 16 * 60; // 16:00 ET
// compat aliases
const CLOSE_DETECT_START_IST = CLOSE_DETECT_START_ET;
const CLOSE_LAST_ENTRY_IST = CLOSE_LAST_ENTRY_ET;
const CLOSE_TIME_STOP_IST = CLOSE_TIME_STOP_ET;

const isVerifiedCandle = (candle: CandleData) =>
  !candle.isDemoOnly &&
  (candle.datasetTier === 'DATASET_LIVE_BROKER' || candle.datasetTier === 'DATASET_LIVE_TICK_SHADOW') &&
  Number.isFinite(candle.timestamp) && candle.timestamp > 0 &&
  [candle.open, candle.high, candle.low, candle.close].every(value => Number.isFinite(value) && value > 0) &&
  candle.high >= candle.low;

function gatedDirectionalVariant(
  candles: CandleData[],
  lastPrice: number,
  depth: { buy: Array<{ price: number; quantity: number }>; sell: Array<{ price: number; quantity: number }> } | undefined,
  levels: { status: 'VERIFIED' | 'UNVERIFIED'; pdh: number; pdl: number; pdc: number; pivotPoint: number; cprTop: number; cprBottom: number; orb15mHigh: number; orb15mLow: number } | null | undefined,
  variant: Extract<CasVariant, 'CLOSE_BREAKOUT_CONTINUATION' | 'CLOSE_TRAP_REVERSAL' | 'VWAP_CLOSE_MAGNET'>
): { direction: 'BUY' | 'SELL'; score: number; reasons: string[] } | null {
  const ind = evaluateIndicatorSet(candles);
  const flow = calculateDepthImbalance(depth === undefined ? undefined : depth as any, lastPrice);

  if (variant === 'CLOSE_BREAKOUT_CONTINUATION') {
    const referenceLevel = levels ? levels.orb15mHigh : 0;
    const resistanceLevel = levels && levels.orb15mHigh > 0 ? levels.orb15mHigh : levels?.pivotPoint;
    if (!referenceLevel) return null;
    const buyBreakout = lastPrice > referenceLevel && lastPrice > (ind.ema9 || 0) && flow.flowBias.includes('BUY');
    if (buyBreakout) return { direction: 'BUY', score: 78, reasons: [`Close-flow continuation above $${referenceLevel}`] };
    const lowLevel = levels && levels.orb15mLow > 0 ? levels.orb15mLow : levels?.pdc;
    if (resistanceLevel && lowLevel && lastPrice < lowLevel && lastPrice < (ind.ema9 || 0) && flow.flowBias.includes('SELL')) {
      return { direction: 'SELL', score: 78, reasons: [`Close-flow breakdown below $${lowLevel}`] };
    }
    return null;
  }

  if (variant === 'CLOSE_TRAP_REVERSAL') {
    const upper = ind.vwap && ind.vwapStdDev ? ind.vwap + 2.0 * ind.vwapStdDev : 0;
    const lower = ind.vwap && ind.vwapStdDev ? ind.vwap - 2.0 * ind.vwapStdDev : 0;
    const overbought = upper > 0 && lastPrice >= upper && ((ind.rsi14 ?? 50) >= 68);
    const oversold = lower > 0 && lastPrice <= lower && ((ind.rsi14 ?? 50) <= 32);
    if (overbought && flow.flowBias.includes('SELL')) return { direction: 'SELL', score: 74, reasons: [`Close-flow exhaustion rally fading toward $${ind.vwap}`] };
    if (oversold && flow.flowBias.includes('BUY')) return { direction: 'BUY', score: 74, reasons: [`Close-flow exhaustion dip fading toward $${ind.vwap}`] };
    return null;
  }

  // VWAP_CLOSE_MAGNET
  if (!ind.vwap) return null;
  const distPct = Math.abs(lastPrice - ind.vwap) / lastPrice;
  if (distPct > 0.004) return null;
  const buyMagnet = lastPrice <= ind.vwap && (ind.ema9 || 0) > (ind.ema21 || 0);
  const sellMagnet = lastPrice >= ind.vwap && (ind.ema9 || 0) < (ind.ema21 || 0);
  if (buyMagnet) return { direction: 'BUY', score: 72, reasons: [`Close-flow mean move toward VWAP $${ind.vwap}`] };
  if (sellMagnet) return { direction: 'SELL', score: 72, reasons: [`Close-flow mean move toward VWAP $${ind.vwap}`] };
  return null;
}

function evaluateIndicatorSet(candles: CandleData[]) {
  const closes = candles.map(c => c.close);
  const n = Math.max(2, closes.length);
  const ema9Series = calculateEMA(closes, Math.min(9, n));
  const ema21Series = calculateEMA(closes, Math.min(21, n));
  const rsiSeries = calculateRSI(closes, Math.min(14, n));
  const vwapRes = calculateTrueVWAP(candles);
  const last = (arr: number[]) => (arr.length > 0 ? arr[arr.length - 1] : 0);
  return {
    ema9: last(ema9Series),
    ema21: last(ema21Series),
    rsi14: last(rsiSeries) || 50,
    vwap: vwapRes?.vwap,
    vwapStdDev: vwapRes?.stdDev
  };
}

/**
 * Evaluates closing-flow setups for a single contract. Pure and fail-closed.
 * Produces a CAS-tagged, RESEARCH-mandated LiveTradeSignal only when the input is
 * verified and it is within the close detection window. Never fabricates candidates.
 */
export function evaluateCasClosingFlow(input: CasInput): CasClosingFlowAssessment {
  const nowMs = typeof input.nowMs === 'number' && input.nowMs > 0 ? input.nowMs : Date.now();
  const minute = etMinutesOfDay(nowMs);

  const levelStatus = input.levels?.status;
  const levelsVerified = levelStatus === 'VERIFIED';
  const hasDepth = !!input.depth && (input.depth.buy.length > 0 || input.depth.sell.length > 0);
  const lastPrice = input.lastPrice && input.lastPrice > 0 ? input.lastPrice : 0;
  const candles = (input.candles || []).filter(isVerifiedCandle);
  const hasVerifiedCandles = candles.length >= 5;

  const missing: CasClosingFlowReason[] = [];
  if (!levelsVerified) missing.push('UNVERIFIED_KEY_LEVELS');
  if (!hasVerifiedCandles) missing.push('MISSING_VERIFIED_CANDLES');
  if (!lastPrice) missing.push('DIRECTION_INPUT_MISSING');
  if (!hasDepth) missing.push('DEPTH_INPUT_MISSING');

  if (minute > CLOSE_LAST_ENTRY_ET) {
    return {
      signals: [],
      observedVariant: null,
      direction: null,
      modelScore: 0,
      stoppedReason: 'TIME_WINDOW_CLOSED',
      rationale: `CAUT outer last-entry cutoff ${CLOSE_LAST_ENTRY_ET / 60}:${String(CLOSE_LAST_ENTRY_ET % 60).padStart(2, '0')} ET passed.`
    };
  }

  if (minute < CLOSE_DETECT_START_ET) {
    return { signals: [], observedVariant: null, direction: null, modelScore: 0, stoppedReason: null, rationale: 'Not yet in close detection window.' };
  }

  if (missing.length > 0) {
    return {
      signals: [],
      observedVariant: null,
      direction: null,
      modelScore: 0,
      stoppedReason: missing[0],
      rationale: `CAS blocked: ${missing.join(', ')}.`
    };
  }

  const base = {
    id: `cas-${input.isOption ? 'OPT' : 'EQ'}-${nowMs}`,
    symbol: input.tradingsymbol || input.underlyingSymbol || 'UNKNOWN',
    assetName: input.tradingsymbol || input.underlyingSymbol || 'UNKNOWN',
    category: (input.isOption ? 'STOCK_FNO' : 'EQUITY_INTRADAY') as LiveTradeSignal['category'],
    timeframe: '5m' as const,
    expectedTimeHorizon: 'Close-flow scalp (time-stopped by 16:00 ET)',
    source: 'ALPACA_LIVE' as const,
    dataTimestampMs: nowMs,
    spotPriceUsed: lastPrice,
    underlyingSymbol: input.underlyingSymbol || 'UNKNOWN',
    strategyVersion: 'CAS_CLOSE_FLOW_V1',
    strategyMandate: 'RESEARCH',
    timeWindow: 'CLOSE',
    marketRegime: 'HIGH_VOLATILITY',
    plannedExitTimeIST: '16:00',
    entryTimeIST: `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`,
    timestamp: new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    likelihoodCalculation: {
      winProbabilityPct: 0,
      monteCarloWinRatePct: 0,
      expectedValueUSD: 0,
      deltaGreeksScore: '0',
      sharpeRatioEstimate: 0,
      isUncalibratedProjection: true,
      evidenceStatus: 'INSUFFICIENT_EVIDENCE',
      rationale: 'CAS_CLOSE_FLOW_V1 research — no calibrated edge claimed; expectation must come from evidence.'
    } satisfies LiveTradeSignal['likelihoodCalculation'],
    zerodhaPayload: {
      tradingsymbol: input.tradingsymbol || 'UNKNOWN',
      exchange: input.isOption ? 'CBOE' : mapAlpacaExchange(input.tradingsymbol || ''),
      transaction_type: 'BUY',
      quantity: Math.max(1, Math.floor(input.quantity || 1)),
      order_type: 'LIMIT',
      product: 'MIS',
      price: lastPrice
    }
  } as LiveTradeSignal;

  const variants: CasVariant[] = ['CLOSE_BREAKOUT_CONTINUATION', 'CLOSE_TRAP_REVERSAL', 'VWAP_CLOSE_MAGNET'];
  if (input.isOption && input.daysToExpiry !== undefined && input.daysToExpiry <= 2) {
    variants.push('EXPIRY_PIN_UNPIN');
  }

  for (const variant of variants) {
    if (variant === 'EXPIRY_PIN_UNPIN') {
      const pcrEval = evaluatePcrConfluence(input.pcr || 1.0, input.optionStyle === 'CALL' ? 'CE' : 'PE');
      const ref = input.levels?.pivotPoint;
      if (!ref) continue;
      const pinUp = pcrEval.bias === 'MODERATE_BULLISH' || pcrEval.bias === 'STRONG_BULLISH';
      const pinDown = pcrEval.bias === 'MODERATE_BEARISH' || pcrEval.bias === 'STRONG_BEARISH';
      if (!pinUp && !pinDown) continue;
      return {
        signals: [{
          ...base,
          casVariant: variant,
          direction: pinUp ? 'BUY' : 'SELL',
          entryPrice: lastPrice,
          currentLtp: lastPrice,
          targetPrice: Math.round(ref),
          stopLossPrice: Math.round(ref * (pinUp ? 0.99 : 1.01)),
          winProbabilityPct: 55,
          riskRewardRatio: 1.5,
          confidenceLevel: 'LOW',
          indicatorConfluence: [`PCR ${pcrEval.bias}`, `Pivot magnet $${ref}`],
          closingFlowReasons: [`Near-expiry pin toward pivot $${ref}`],
          identificationMarker: '[OPTION: EXPIRY_PIN_UNPIN]',
          optionStyle: input.optionStyle,
          netExpectedValueUSD: 0,
          goldenGateScore: 60,
          instrumentToken: input.instrumentToken,
          expiresAtMs: nowMs + (CLOSE_LAST_ENTRY_ET - minute) * 60000
        }],
        observedVariant: variant,
        direction: pinUp ? 'BUY' : 'SELL',
        modelScore: 60,
        stoppedReason: null,
        rationale: pcrEval.rationale
      };
    }

    const gated = gatedDirectionalVariant(candles, lastPrice, depthFor(input), input.levels, variant);
    if (!gated) continue;
    const direction = gated.direction;
    const riskRef = lastPrice * 0.005;
    const sl = +(direction === 'BUY' ? lastPrice - riskRef : lastPrice + riskRef).toFixed(2);
    const tg = +(direction === 'BUY' ? lastPrice + riskRef * 1.8 : lastPrice - riskRef * 1.8).toFixed(2);
    return {
      signals: [{
        ...base,
        casVariant: variant,
        direction,
        entryPrice: lastPrice,
        currentLtp: lastPrice,
        targetPrice: tg,
        stopLossPrice: sl,
        winProbabilityPct: 58,
        riskRewardRatio: 1.8,
        confidenceLevel: 'MEDIUM',
        indicatorConfluence: gated.reasons,
        closingFlowReasons: gated.reasons,
        identificationMarker: `[OPTION: ${variant}]`,
        optionStyle: input.optionStyle || 'EQUITY',
        netExpectedValueUSD: 0,
        goldenGateScore: gated.score,
        instrumentToken: input.instrumentToken,
        expiresAtMs: nowMs + (CLOSE_LAST_ENTRY_ET - minute) * 60000
      }],
      observedVariant: variant,
      direction,
      modelScore: gated.score,
      stoppedReason: null,
      rationale: gated.reasons.join('; ')
    };
  }

  return { signals: [], observedVariant: null, direction: null, modelScore: 0, stoppedReason: null, rationale: 'No closing-flow variant triggered on verified inputs.' };
}

function depthFor(input: CasInput) {
  return input.depth as any;
}

/**
 * Evaluates closing-flow setups across a set of candidate symbols, reusing the
 * CAS evaluation per symbol. Pure and fail-closed; never fabricates candidates.
 */
export function evaluateCasClosingFlowPortfolio(
  symbols: Array<{
    symbol: string;
    tradingsymbol?: string;
    underlyingSymbol?: string;
    isOption: boolean;
    optionStyle?: 'CALL' | 'PUT' | 'EQUITY';
    quantity?: number;
    instrumentToken?: string | number;
    daysToExpiry?: number;
    pcr?: number;
  }>,
  inputFor: (symbol: string) => {
    candles?: CandleData[];
    levels?: CasInput['levels'];
    lastPrice?: number;
    bid?: number;
    ask?: number;
    depth?: CasInput['depth'];
    nowMs?: number;
  },
  nowMs: number = Date.now()
): { signals: LiveTradeSignal[]; diagnostics: CasClosingFlowAssessment[] } {
  const signals: LiveTradeSignal[] = [];
  const diagnostics: CasClosingFlowAssessment[] = [];
  for (const s of symbols) {
    const per = inputFor(s.symbol);
    const assessment = evaluateCasClosingFlow({
      candles: per.candles,
      levels: per.levels,
      lastPrice: per.lastPrice,
      bid: per.bid,
      ask: per.ask,
      depth: per.depth,
      pcr: s.pcr,
      optionStyle: s.optionStyle,
      daysToExpiry: s.daysToExpiry,
      isOption: s.isOption,
      instrumentToken: s.instrumentToken,
      tradingsymbol: s.tradingsymbol || s.symbol,
      underlyingSymbol: s.underlyingSymbol,
      quantity: s.quantity,
      nowMs: per.nowMs
    });
    diagnostics.push(assessment);
    signals.push(...assessment.signals);
  }
  return { signals, diagnostics };
}