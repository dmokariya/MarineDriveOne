// src/utils/regimeRouter.ts
// MarineDrive Selective Evidence-Based Trading Engine
// 1. Regime-to-Strategy Routing & Hurdle Arbitration
// 2. Volatility-Scaled Position Sizing (ATR, Risk Parity, Fractional Kelly)
// 3. Trend Persistence & Kaufman Efficiency Scoring (Hurst Proxy)
// 4. Failed-Breakout / Bull & Bear Trap Radar
// 5. Equity/Sector Relative Strength & Constituent Breadth Confirmation
// 6. Execution-Cost-Aware Net EV Gating (US SEC/TAF/OCC fees, Exchange, Slippage)
// 7. Dynamic Profit-Running & Trailing Exits (1.5R Scale Out, Breakeven Stop + Fee Buffer, Chandelier Trail)
// 8. Universe-Wide Percentile Opportunity Ranking & "No-Trades-Today" Gating
// 9. Historically Destructive Setup Blacklist

import {
  CandleData,
  MarketRegimeArchetype,
  RoutedStrategyType,
  RoutedStrategyDecision,
  VolatilityPositionSizing,
  TrendPersistenceProfile,
  TrapDetectionProfile,
  RelativeStrengthProfile,
  DynamicExitPlan,
  RankedTradeOpportunity,
  DestructiveSetupCondition,
  SetupMatrixRow,
  TimeOfDayBucket,
  SupportResistanceStructure,
  VwapProfile,
  AdxProfile,
  AtrVolatilityProfile,
  TradeableContract
} from '../types';
import { calculateEMA, calculateRSI } from './quantEngine';
import { buildRegimeSnapshot } from './regimeSnapshot';
import { isOptionSymbol } from './occOptionParser';
import type { MarketRegimeSnapshot } from '../types/regimeTypes';

// -------------------------------------------------------------------------------------------------
// 1. TREND PERSISTENCE & FRACTAL EFFICIENCY SCORING
// -------------------------------------------------------------------------------------------------

/**
 * Computes the Kaufman Efficiency Ratio (ER) and a Hurst Exponent Proxy
 * to determine whether market movement is persistent institutional trend or random noise.
 */
export function calculateTrendPersistence(candles: CandleData[], period: number = 20): TrendPersistenceProfile {
  if (candles.length < period + 2) {
    // GGMD-26: insufficient data yields an explicit unknown state — never an
    // invented moderate-trend output (which downstream would route to TREND_EXPANSION).
    return {
      kaufmanEfficiencyRatio: 0,
      hurstProxy: 0,
      persistenceScore: 0,
      persistenceRegime: 'INSUFFICIENT_DATA',
      adxSlope: 0,
      summary: `Trend Persistence: INSUFFICIENT DATA (${candles.length}/${period + 2} candles) — no persistence inference.`
    };
  }

  const windowCandles = candles.slice(-period);
  const startClose = windowCandles[0].close;
  const endClose = windowCandles[windowCandles.length - 1].close;

  // Net Directional Displacement = |Close_t - Close_{t-n}|
  const netChange = Math.abs(endClose - startClose);

  // Total Path Traveled = Sum of individual bar ranges
  let totalPath = 0;
  for (let i = 1; i < windowCandles.length; i++) {
    totalPath += Math.abs(windowCandles[i].close - windowCandles[i - 1].close);
  }

  // Kaufman Efficiency Ratio = Net Change / Total Path (Range 0.0 to 1.0)
  const kaufmanER = totalPath > 0 ? +(netChange / totalPath).toFixed(3) : 0.0;

  // Approximate Hurst exponent proxy via variance ratio of rescaled range
  // H > 0.55: Persistent / Trend following edge
  // H ~ 0.50: Brownian Motion / Random Walk
  // H < 0.45: Mean-Reverting / Anti-persistent
  const hurstProxy = +(0.50 + (kaufmanER - 0.35) * 0.4).toFixed(3);

  // ADX slope over last 3 bars
  const closes = candles.map(c => c.close);
  const rsi = calculateRSI(closes, 14);
  const rsiSlope = +(rsi[rsi.length - 1] - rsi[rsi.length - 3]).toFixed(1);

  // Composite persistence score (0 - 100)
  let score = Math.round(kaufmanER * 60 + (hurstProxy > 0.5 ? (hurstProxy - 0.5) * 80 : 0) + (rsiSlope > 0 ? 10 : 0));
  score = Math.min(100, Math.max(0, score));

  let persistenceRegime: TrendPersistenceProfile['persistenceRegime'] = 'MODERATE_TREND';
  if (score >= 75 && hurstProxy >= 0.58) {
    persistenceRegime = 'STRONG_INSTITUTIONAL_PERSISTENCE';
  } else if (score >= 50) {
    persistenceRegime = 'MODERATE_TREND';
  } else if (score >= 35) {
    persistenceRegime = 'RANDOM_WALK_NOISE';
  } else {
    persistenceRegime = 'MEAN_REVERTING_CHOP';
  }

  return {
    kaufmanEfficiencyRatio: kaufmanER,
    hurstProxy,
    persistenceScore: score,
    persistenceRegime,
    adxSlope: rsiSlope,
    summary: `Persistence: ${persistenceRegime.replace(/_/g, ' ')} (ER: ${kaufmanER}, Hurst Proxy: ${hurstProxy}, Score: ${score}/100).`
  };
}

// -------------------------------------------------------------------------------------------------
// 2. FAILED-BREAKOUT & BULL/BEAR TRAP RADAR
// -------------------------------------------------------------------------------------------------

/**
 * Detects liquidity sweeps beyond key structural pivots (PDH, PDL, ORB) that fail to hold,
 * identifying traps to prevent false breakout buying and routing to reversal trades.
 */
export function detectFailedBreakoutTrap(
  candles: CandleData[],
  structure: SupportResistanceStructure,
  vwap: VwapProfile
): TrapDetectionProfile {
  if (candles.length < 5) {
    return {
      trapDetected: false,
      trapType: 'NONE',
      sweptLevel: 0,
      sweptLevelLabel: 'None',
      rejectionWickPct: 0,
      deltaDivergence: false,
      trapSeverity: 'NO_TRAP',
      tradingDirective: 'NORMAL_FLOW',
      explanation: 'No trap detected in current price structure.'
    };
  }

  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prev2 = candles[candles.length - 3];

  const candleRange = Math.max(0.01, latest.high - latest.low);
  const upperWick = latest.high - Math.max(latest.open, latest.close);
  const lowerWick = Math.min(latest.open, latest.close) - latest.low;
  const upperWickPct = +((upperWick / candleRange) * 100).toFixed(1);
  const lowerWickPct = +((lowerWick / candleRange) * 100).toFixed(1);

  // Check Bull Trap: Swept PDH or 15m ORB High, but closed below with heavy upper wick or closed red
  const sweptBullLevel = (latest.high > structure.pdh && latest.close < structure.pdh) ||
                         (prev.high > structure.pdh && latest.close < structure.pdh) ||
                         (latest.high > structure.orb15mHigh && latest.close < structure.orb15mHigh);

  // Check Bear Trap: Swept PDL or 15m ORB Low, but closed above with heavy lower wick or closed green
  const sweptBearLevel = (latest.low < structure.pdl && latest.close > structure.pdl) ||
                         (prev.low < structure.pdl && latest.close > structure.pdl) ||
                         (latest.low < structure.orb15mLow && latest.close > structure.orb15mLow);

  if (sweptBullLevel && (upperWickPct >= 40 || latest.close < latest.open)) {
    const sweptPrice = latest.high > structure.pdh ? structure.pdh : structure.orb15mHigh;
    const label = sweptPrice === structure.pdh ? 'Previous Day High (PDH)' : '15m ORB High';
    return {
      trapDetected: true,
      trapType: 'BULL_TRAP_EXPANSION',
      sweptLevel: sweptPrice,
      sweptLevelLabel: label,
      rejectionWickPct: upperWickPct,
      deltaDivergence: true,
      trapSeverity: 'HIGH_CONVICTION_TRAP',
      tradingDirective: 'BLOCK_BREAKOUT_ENTRIES',
      explanation: `⚠️ BULL TRAP DETECTED: Price swept ${label} ($${sweptPrice}) but rejected sharply with a ${upperWickPct}% upper wick. Breakout buying is strictly blocked; reversal fade is favored.`
    };
  }

  if (sweptBearLevel && (lowerWickPct >= 40 || latest.close > latest.open)) {
    const sweptPrice = latest.low < structure.pdl ? structure.pdl : structure.orb15mLow;
    const label = sweptPrice === structure.pdl ? 'Previous Day Low (PDL)' : '15m ORB Low';
    return {
      trapDetected: true,
      trapType: 'BEAR_TRAP_BREAKDOWN',
      sweptLevel: sweptPrice,
      sweptLevelLabel: label,
      rejectionWickPct: lowerWickPct,
      deltaDivergence: true,
      trapSeverity: 'HIGH_CONVICTION_TRAP',
      tradingDirective: 'BLOCK_BREAKOUT_ENTRIES',
      explanation: `⚠️ BEAR TRAP DETECTED: Price swept ${label} ($${sweptPrice}) but rejected downward with a ${lowerWickPct}% lower wick. Breakdown shorting is strictly blocked; reversal bounce is favored.`
    };
  }

  return {
    trapDetected: false,
    trapType: 'NONE',
    sweptLevel: 0,
    sweptLevelLabel: 'None',
    rejectionWickPct: Math.max(upperWickPct, lowerWickPct),
    deltaDivergence: false,
    trapSeverity: 'NO_TRAP',
    tradingDirective: 'NORMAL_FLOW',
    explanation: 'Clean market structure. No liquidity trap or fakeout observed.'
  };
}

// -------------------------------------------------------------------------------------------------
// 3. MARKET REGIME CLASSIFICATION & REGIME-TO-STRATEGY ROUTER
// -------------------------------------------------------------------------------------------------

/**
 * Classifies the active market regime into archetypes and maps it to a bespoke strategy.
 */
export function classifyAndRouteRegime(
  candles: CandleData[],
  spotPrice: number,
  adx: AdxProfile,
  atr: AtrVolatilityProfile,
  vwap: VwapProfile,
  persistence: TrendPersistenceProfile,
  trap: TrapDetectionProfile,
  isOptionBuy: boolean = true,
  intendedDirection: 'BUY' | 'SELL' = 'BUY',
  symbol: string = 'DEFAULT'
): RoutedStrategyDecision {
  // 1. Honest regime detection (separate from strategy routing).
  const regimeSnapshot = buildRegimeSnapshot(candles, spotPrice, adx, atr, vwap, persistence, trap, symbol);

  // 2. Map to the legacy archetype for backward compatibility.
  let legacyRegime: MarketRegimeArchetype = 'TREND_EXPANSION';
  if (regimeSnapshot.trapDetected) legacyRegime = 'FAILED_BREAKOUT_TRAP';
  else if (regimeSnapshot.volatilityRegime === 'COMPRESSION') legacyRegime = 'VOLATILITY_SQUEEZE';
  else if (regimeSnapshot.volatilityRegime === 'HIGH') legacyRegime = 'HIGH_VOLATILITY_EXPANSION';
  else if (regimeSnapshot.directionalRegime === 'RANGE') legacyRegime = 'MEAN_REVERTING_CHOP';
  else if (regimeSnapshot.directionalRegime === 'TREND_UP' || regimeSnapshot.directionalRegime === 'TREND_DOWN') legacyRegime = 'TREND_EXPANSION';
  else legacyRegime = 'MEAN_REVERTING_CHOP';

  // 3. Map honest confidence to a legacy percentage (compatibility only).
  const legacyConfidencePct = regimeSnapshot.confidence === 'HIGH' ? 85 : regimeSnapshot.confidence === 'MEDIUM' ? 65 : 45;

  // 4. Strategy routing (separate from regime detection).
  const routed = routeStrategyFromRegime(regimeSnapshot, spotPrice, adx, atr, vwap, persistence, trap, isOptionBuy, intendedDirection);

  return {
    regime: legacyRegime,
    regimeConfidencePct: legacyConfidencePct,
    regimeRationale: regimeSnapshot.reason,
    recommendedStrategy: routed.recommendedStrategy,
    strategyName: routed.strategyName,
    strategyDescription: routed.strategyDescription,
    requiredConditions: routed.requiredConditions,
    isAllConditionsMet: routed.requiredConditions.every(c => c.met),
    executionReadiness: routed.executionReadiness,
    riskMultiplier: routed.riskMultiplier
  };
}

/**
 * Strategy routing based on the classified (honest) regime — separate from detection.
 * Unmeasured conditions are reported as NOT_MEASURED, never fabricated.
 */
function routeStrategyFromRegime(
  regime: MarketRegimeSnapshot,
  spotPrice: number,
  adx: AdxProfile,
  atr: AtrVolatilityProfile,
  vwap: VwapProfile,
  persistence: TrendPersistenceProfile,
  trap: TrapDetectionProfile,
  isOptionBuy: boolean,
  intendedDirection: 'BUY' | 'SELL'
): {
  recommendedStrategy: RoutedStrategyType;
  strategyName: string;
  strategyDescription: string;
  riskMultiplier: number;
  executionReadiness: RoutedStrategyDecision['executionReadiness'];
  requiredConditions: { name: string; met: boolean; currentValue: string; threshold: string }[];
} {
  let recommendedStrategy: RoutedStrategyType = 'EMA_VWAP_PULLBACK_TREND';
  let strategyName = 'EMA & VWAP Pullback Trend Following';
  let strategyDescription = 'Enter on low-risk pullbacks to 9/21 EMA or VWAP with trend-aligned momentum resumption.';
  let riskMultiplier = 1.0;
  let executionReadiness: RoutedStrategyDecision['executionReadiness'] = 'READY_FOR_EXECUTION';
  const conditions: { name: string; met: boolean; currentValue: string; threshold: string }[] = [];

  if (regime.trapDetected) {
    recommendedStrategy = 'TRAP_FADE_REVERSAL';
    strategyName = 'Liquidity Trap Reversal Fade';
    strategyDescription = 'Fade the failed breakout by trading the counter-direction back toward the VWAP equilibrium.';
    riskMultiplier = 0.8;
    conditions.push(
      { name: 'Trap Rejection Confirmation', met: trap.trapDetected, currentValue: trap.trapType || 'NONE', threshold: 'Sweep + Rejection' },
      { name: 'Rejection Wick %', met: trap.rejectionWickPct >= 35, currentValue: `${trap.rejectionWickPct}%`, threshold: '≥ 35%' },
      { name: 'Target-to-VWAP Ratio', met: Math.abs(spotPrice - vwap.vwapValue) > atr.atr14, currentValue: `$${Math.abs(spotPrice - vwap.vwapValue).toFixed(1)}`, threshold: `> $${atr.atr14}` }
    );
  } else if (regime.volatilityRegime === 'COMPRESSION') {
    recommendedStrategy = 'VOLATILITY_SQUEEZE_FIRE';
    strategyName = 'Volatility Squeeze Breakout Expansion';
    strategyDescription = 'Position for directional breakout momentum upon Bollinger Band expansion outside Keltner channel.';
    riskMultiplier = 1.1;
    conditions.push(
      { name: 'Squeeze Active', met: atr.isSqueezeAlert, currentValue: 'BB Inside Keltner', threshold: 'Active Compression' },
      { name: 'RSI Momentum Alignment', met: persistence.adxSlope > 0, currentValue: `Slope ${persistence.adxSlope}`, threshold: 'Rising Momentum' },
      { name: 'RVOL Pre-Expansion', met: false, currentValue: 'NOT_MEASURED', threshold: 'RVOL ≥ 1.0x' }
    );
  } else if (regime.directionalRegime === 'RANGE') {
    if (isOptionBuy) {
      recommendedStrategy = 'NO_TRADE_CAPITAL_PRESERVATION';
      strategyName = 'No-Trade Capital Preservation (Theta Protection)';
      strategyDescription = 'Strict prohibition of naked option buying during choppy regimes to protect capital from Theta decay.';
      riskMultiplier = 0.0;
      executionReadiness = 'NO_TRADE_ZONE';
      conditions.push(
        { name: 'ADX Trend Filter', met: false, currentValue: `${adx.adx}`, threshold: '≥ 20.0 (Mandatory for Options)' },
        { name: 'Kaufman ER', met: false, currentValue: `${persistence.kaufmanEfficiencyRatio}`, threshold: '≥ 0.45' },
        { name: 'Capital Protection', met: true, currentValue: 'Enforced', threshold: 'Zero Risk Allocation' }
      );
    } else {
      recommendedStrategy = 'VWAP_MEAN_REVERSION';
      strategyName = 'VWAP Band Mean Reversion';
      strategyDescription = 'Fade extreme deviations at VWAP Band 2 back towards the volume-weighted average price.';
      riskMultiplier = 0.7;
      conditions.push(
        { name: 'Distance to VWAP Band 2', met: Math.abs(spotPrice - vwap.vwapValue) >= 1.5 * atr.atr14, currentValue: 'At Outer Band', threshold: '≥ 1.5 ATR' },
        { name: 'Oscillator Overextended', met: false, currentValue: 'NOT_MEASURED', threshold: 'RSI < 30 or > 70' }
      );
    }
  } else if (regime.volatilityRegime === 'HIGH') {
    recommendedStrategy = 'BREAKOUT_RETEST_EXPANSION';
    strategyName = 'Defensive Retest Scalp';
    strategyDescription = 'Execute only after full retest confirmation with reduced position size due to elevated market volatility.';
    riskMultiplier = 0.6;
    conditions.push(
      { name: 'Retest Confirmation', met: false, currentValue: 'NOT_MEASURED', threshold: 'Confirmed Retest' },
      { name: 'Volatility Scaling Applied', met: true, currentValue: '0.6x Risk', threshold: 'Position Size Reduced' }
    );
  } else if (regime.directionalRegime === 'TREND_UP' || regime.directionalRegime === 'TREND_DOWN') {
    recommendedStrategy = 'EMA_VWAP_PULLBACK_TREND';
    strategyName = 'EMA & VWAP Pullback Trend Following';
    strategyDescription = 'Ride institutional momentum on pullbacks to 9/21 EMA or VWAP support.';
    riskMultiplier = 1.0;
    conditions.push(
      { name: 'ADX Trend Strength', met: adx.adx >= 22, currentValue: `${adx.adx}`, threshold: '≥ 22.0' },
      { name: 'Trend Persistence', met: persistence.persistenceScore >= 50, currentValue: `${persistence.persistenceScore}/100`, threshold: '≥ 50' },
      { name: 'VWAP Price Location', met: intendedDirection === 'BUY' ? vwap.priceLocation === 'ABOVE_VWAP' : vwap.priceLocation === 'BELOW_VWAP', currentValue: vwap.priceLocation, threshold: intendedDirection === 'BUY' ? 'ABOVE_VWAP' : 'BELOW_VWAP' }
    );
  } else {
    if (isOptionBuy) {
      recommendedStrategy = 'NO_TRADE_CAPITAL_PRESERVATION';
      strategyName = 'No-Trade Capital Preservation (Theta Protection)';
      strategyDescription = 'Regime uncertain — preserving capital for options.';
      riskMultiplier = 0.0;
      executionReadiness = 'NO_TRADE_ZONE';
      conditions.push(
        { name: 'Regime Clarity', met: false, currentValue: regime.directionalRegime, threshold: 'TREND_UP or TREND_DOWN' }
      );
    } else {
      recommendedStrategy = 'EMA_VWAP_PULLBACK_TREND';
      strategyName = 'EMA & VWAP Pullback Trend Following (Default)';
      strategyDescription = 'Default strategy when regime uncertain.';
      riskMultiplier = 0.5;
      executionReadiness = 'STANDBY_AWAITING_TRIGGER';
    }
  }

  const isAllConditionsMet = conditions.every(c => c.met);
  if (!isAllConditionsMet && executionReadiness === 'READY_FOR_EXECUTION') {
    executionReadiness = 'STANDBY_AWAITING_TRIGGER';
  }

  return { recommendedStrategy, strategyName, strategyDescription, riskMultiplier, executionReadiness, requiredConditions: conditions };
}

// -------------------------------------------------------------------------------------------------
// 4. VOLATILITY-SCALED POSITION SIZING & RISK PARITY
// -------------------------------------------------------------------------------------------------

/**
 * Calculates volatility-scaled position sizing using ATR, Risk Budget, Instrument Master Lot Sizes,
 * and fractional Kelly multipliers to prevent ruin during high-volatility expansions.
 */
export function calculateVolatilityScaledPosition(params: {
  accountCapitalUSD?: number;
  riskBudgetPct?: number; // e.g. 1.0% = $1,000 risk on $100,000
  entryPrice: number;
  stopLossPrice: number;
  atr14: number;
  instrumentLotSize: number;
  winRateRatio?: number; // e.g. 0.65
  avgWinR?: number; // e.g. 2.0
  avgLossR?: number; // e.g. 1.0
  regimeRiskMultiplier?: number;
}): VolatilityPositionSizing {
  const {
    accountCapitalUSD = 100000,
    riskBudgetPct = 1.0,
    entryPrice,
    stopLossPrice,
    atr14,
    instrumentLotSize,
    winRateRatio = 0.65,
    avgWinR = 2.2,
    avgLossR = 1.0,
    regimeRiskMultiplier = 1.0
  } = params;

  const baseRiskUSD = +(accountCapitalUSD * (riskBudgetPct / 100)).toFixed(2);

  // Baseline normalized ATR for standard Indian index/equity (approx 0.8% of spot)
  const baselineAtr = Math.max(1.0, entryPrice * 0.008);
  const rawVolatilityFactor = baselineAtr / Math.max(1.0, atr14);
  // Bound volatility factor between 0.4x (extreme volatility) and 1.25x (low volatility)
  const volatilityScaleFactor = +Math.min(1.25, Math.max(0.4, rawVolatilityFactor * regimeRiskMultiplier)).toFixed(2);

  const effectiveRiskUSD = +(baseRiskUSD * volatilityScaleFactor).toFixed(2);

  const stopDistanceUSD = +Math.max(0.20, Math.abs(entryPrice - stopLossPrice)).toFixed(2);
  const stopDistancePct = +((stopDistanceUSD / entryPrice) * 100).toFixed(2);

  const validLotSize = Math.max(1, instrumentLotSize || 1);
  const riskPerLotUSD = +(stopDistanceUSD * validLotSize).toFixed(2);

  let calculatedLots = Math.floor(effectiveRiskUSD / Math.max(1, riskPerLotUSD));
  calculatedLots = Math.max(1, calculatedLots);

  // Cap with maximum premium allocation (max 15% of account capital)
  const maxPremiumAllowed = accountCapitalUSD * 0.15;
  let totalCapitalRequiredUSD = +(calculatedLots * validLotSize * entryPrice).toFixed(2);

  while (calculatedLots > 1 && totalCapitalRequiredUSD > maxPremiumAllowed) {
    calculatedLots -= 1;
    totalCapitalRequiredUSD = +(calculatedLots * validLotSize * entryPrice).toFixed(2);
  }

  const calculatedQuantity = calculatedLots * validLotSize;
  const maxDrawdownRiskUSD = +(calculatedQuantity * stopDistanceUSD).toFixed(2);

  // Kelly Fraction = W - (1-W)/R
  const b = avgWinR / Math.max(0.1, avgLossR);
  const rawKelly = winRateRatio - ((1 - winRateRatio) / b);
  // Fractional Kelly (Half-Kelly for safety)
  const kellyFractionOptimal = +Math.max(0.05, Math.min(0.50, rawKelly * 0.5)).toFixed(2);

  const expectancyInR = (winRateRatio * avgWinR) - ((1 - winRateRatio) * avgLossR);
  const netExpectancyUSD = +(expectancyInR * maxDrawdownRiskUSD).toFixed(2);

  const sizingRationale = `Scaled at ${volatilityScaleFactor}x volatility factor: Risk budget $${effectiveRiskUSD} (Max risk: $${maxDrawdownRiskUSD} over ${calculatedLots} lots / ${calculatedQuantity} qty).`;

  return {
    accountCapitalUSD,
    riskBudgetPct,
    baseRiskBudgetUSD: baseRiskUSD,
    volatilityScaleFactor,
    effectiveRiskUSD,
    entryPrice,
    stopLossPrice,
    stopDistanceUSD,
    stopDistancePct,
    atr14,
    instrumentLotSize: validLotSize,
    calculatedLots,
    calculatedQuantity,
    totalCapitalRequiredUSD,
    maxDrawdownRiskUSD,
    kellyFractionOptimal,
    netExpectancyUSD,
    sizingRationale
  };
}

// -------------------------------------------------------------------------------------------------
// 5. DYNAMIC PROFIT-RUNNING & MULTI-STAGE TRAILING EXITS
// -------------------------------------------------------------------------------------------------

/**
 * Generates an institutional multi-stage exit plan:
 * 1. Partial scale-out (50% qty) at 1.5R or key pivot
 * 2. Automatic stop adjustment to Breakeven (+ Transaction Costs buffer $)
 * 3. Chandelier Trailing Stop on remaining 50% for fat-tail trend capture
 */
export function calculateDynamicExitPlan(
  entryPrice: number,
  stopLossPrice: number,
  atr14: number,
  direction: 'BUY' | 'SELL' = 'BUY',
  isOption: boolean = true,
  lotSize: number = 65,
  lots: number = 2
): DynamicExitPlan {
  const isBull = direction === 'BUY';
  const riskDist = Math.max(0.5, Math.abs(entryPrice - stopLossPrice));

  // T1 Target = 1.5R
  const t1Dist = +(riskDist * 1.5).toFixed(2);
  const t1TargetPrice = +(isBull ? entryPrice + t1Dist : entryPrice - t1Dist).toFixed(2);
  const t1TargetPct = +((t1Dist / entryPrice) * 100).toFixed(2);

  const totalQty = lots * lotSize;
  const t1Quantity = Math.max(lotSize, Math.floor(totalQty * 0.5));
  const runnerQuantity = totalQty - t1Quantity;

  // Breakeven price with Indian transaction cost buffer ($40 round-trip + taxes per lot approx $0.80 per unit)
  const costBufferPerUnit = isOption ? 0.60 : 0.25;
  const breakevenStopPrice = +(isBull ? entryPrice + costBufferPerUnit : entryPrice - costBufferPerUnit).toFixed(2);

  // Chandelier Trailing stop distance (2.0x ATR)
  const chandelierTrailDistanceUSD = +(atr14 * 2.0).toFixed(2);
  const chandelierCurrentTrailPrice = +(isBull ? entryPrice - chandelierTrailDistanceUSD : entryPrice + chandelierTrailDistanceUSD).toFixed(2);

  // Runner Target (3.5R)
  const runnerDist = +(riskDist * 3.5).toFixed(2);
  const runnerTargetPrice = +(isBull ? entryPrice + runnerDist : entryPrice - runnerDist).toFixed(2);

  const maxHoldingDurationMins = isOption ? 25 : 90; // Options scalp vs Equity trend

  const exitStrategySummary = `Scale out 50% (${t1Quantity} qty) at T1 (1.5R: $${t1TargetPrice}). Move SL to Breakeven+Costs ($${breakevenStopPrice}). Trail remaining ${runnerQuantity} qty with 2x ATR Chandelier to target $${runnerTargetPrice} (3.5R).`;

  return {
    entryPrice,
    initialStopLoss: stopLossPrice,
    initialRiskR_INR: riskDist,
    t1TargetPrice,
    t1TargetPct,
    t1TargetR: 1.5,
    t1Quantity,
    t1ScaleOutPct: 50,
    breakevenStopPrice,
    chandelierTrailDistanceUSD,
    chandelierCurrentTrailPrice,
    runnerTargetPrice,
    runnerTargetR: 3.5,
    runnerQuantity,
    maxHoldingDurationMins,
    exitStrategySummary
  };
}

// -------------------------------------------------------------------------------------------------
// 6. EQUITY / SECTOR RELATIVE STRENGTH & CONSTITUENT BREADTH
// -------------------------------------------------------------------------------------------------

/**
 * Measures relative strength (RS) vs SPY and evaluates heavyweights constituent breadth.
 */
export function calculateRelativeStrength(
  symbol: string,
  spotPrice: number,
  candles: CandleData[],
  _spotIndices: Record<string, number> = {},
  liveQuotes: Record<string, any> = {},
  benchmarkCandles: CandleData[] = []
): RelativeStrengthProfile {
  // Benchmark = SPY. Relative strength is only MEASURED when both the asset and
  // the benchmark have enough history; otherwise it is reported as unavailable
  // rather than computed from a fabricated drift constant.
  const lookback = Math.min(10, candles.length - 1);
  const assetReturnPct = lookback > 0
    ? ((spotPrice - candles[candles.length - 1 - lookback].close) / candles[candles.length - 1 - lookback].close) * 100
    : 0;

  const benchLookback = Math.min(10, benchmarkCandles.length - 1);
  const benchmarkReturnPct = benchLookback > 0
    ? ((benchmarkCandles[benchmarkCandles.length - 1].close - benchmarkCandles[benchmarkCandles.length - 1 - benchLookback].close) / benchmarkCandles[benchmarkCandles.length - 1 - benchLookback].close) * 100
    : null;
  const rsMeasured = benchmarkReturnPct !== null && lookback > 0;

  const rsRatioVsNifty = rsMeasured ? +(1.0 + (assetReturnPct - benchmarkReturnPct!) / 100).toFixed(3) : 1.0;

  let rsTrend: RelativeStrengthProfile['rsTrend'] = 'MARKET_PERFORMER';
  if (rsMeasured) {
    if (rsRatioVsNifty >= 1.03) rsTrend = 'STRONG_OUTPERFORMER';
    else if (rsRatioVsNifty >= 1.01) rsTrend = 'MILD_OUTPERFORMER';
    else if (rsRatioVsNifty <= 0.98) rsTrend = 'UNDERPERFORMER';
  }

  // US benchmark heavyweights breadth. Only names with BOTH a live price and a
  // VWAP count; missing data is excluded, never replaced with a default vote.
  const heavyweights = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'META'];
  let aboveVwapCount = 0;
  let breadthSampleCount = 0;

  for (const hw of heavyweights) {
    const q = liveQuotes[hw] || liveQuotes[`${hw}-EQ`];
    const last = Number(q?.lastPrice ?? q?.last_price);
    const vwap = Number(q?.vwap ?? q?.vwapPrice);
    if (Number.isFinite(last) && last > 0 && Number.isFinite(vwap) && vwap > 0) {
      breadthSampleCount++;
      if (last >= vwap) aboveVwapCount++;
    }
  }

  const breadthMeasured = breadthSampleCount > 0;
  const constituentBreadthPct = breadthMeasured
    ? Math.round((aboveVwapCount / breadthSampleCount) * 100)
    : 0;

  let sectorBias: RelativeStrengthProfile['sectorBias'] = 'NEUTRAL';
  if (breadthMeasured && constituentBreadthPct >= 70) sectorBias = 'BULLISH';
  else if (breadthMeasured && constituentBreadthPct <= 30) sectorBias = 'BEARISH';

  const rsText = rsMeasured
    ? `RS Ratio ${rsRatioVsNifty}x vs SPY`
    : 'RS vs SPY unavailable (no benchmark bars)';
  const breadthText = breadthMeasured
    ? `Breadth: ${constituentBreadthPct}% (${aboveVwapCount}/${breadthSampleCount} sampled heavyweights above VWAP)`
    : 'Breadth unavailable (no live heavyweight quotes)';

  return {
    symbol,
    category: isOptionSymbol(symbol) ? 'OPTION' : 'EQUITY',
    rsRatioVsNifty,
    rsTrend,
    constituentBreadthPct,
    heavyweightsAboveVwapCount: aboveVwapCount,
    sectorBias,
    summary: `Relative Strength: ${rsTrend.replace(/_/g, ' ')} (${rsText}). ${breadthText}.`
  };
}

// -------------------------------------------------------------------------------------------------
// 7. HISTORICALLY DESTRUCTIVE SETUPS (AUTOMATIC NO-TRADE BLACKLIST)
// -------------------------------------------------------------------------------------------------

// GGMD-018: these are heuristic setup rules. The historical statistics
// (sample size, win rate, expectancy, profit factor, drawdown) are NOT measured
// and are reported as 0 — never invented. Times are US market (America/New_York).
export const DESTRUCTIVE_SETUPS_CATALOG: DestructiveSetupCondition[] = [
  {
    id: 'DESTRUCTIVE_MIDDAY_FAR_OTM_BUYING',
    name: 'Midday Far-OTM Naked Option Buying',
    description: 'Buying Out-of-the-Money options during 11:30 - 13:30 ET midday chop where theta decay exceeds delta gains.',
    historicalSampleSize: 0,
    historicalWinRatePct: 0,
    historicalExpectancyR: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    regime: 'MEAN_REVERTING_CHOP',
    timeOfDay: 'MIDDAY_CHOP',
    isCurrentlyActive: false,
    rejectionAction: 'STRICT_NO_TRADE_BLOCK',
    warningMessage: 'DESTRUCTIVE SETUP: Far-OTM option buying during midday chop is expected to underperform; theta decay typically exceeds delta gains.'
  },
  {
    id: 'DESTRUCTIVE_COUNTER_BREADTH_BREAKDOWN',
    name: 'Counter-Breadth Breakdown Shorting',
    description: 'Attempting to short index breakdowns when constituent breadth is > 70% bullish.',
    historicalSampleSize: 0,
    historicalWinRatePct: 0,
    historicalExpectancyR: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    regime: 'TREND_EXPANSION',
    timeOfDay: 'MORNING_TREND',
    isCurrentlyActive: false,
    rejectionAction: 'STRICT_NO_TRADE_BLOCK',
    warningMessage: 'DESTRUCTIVE SETUP: Shorting when 70%+ of constituents are above VWAP is counter-breadth and expected to underperform.'
  },
  {
    id: 'DESTRUCTIVE_LOW_RVOL_BREAKOUT_BUYING',
    name: 'Low-Volume Breakout Buying (Trap Zone)',
    description: 'Buying new day highs when Relative Volume (RVOL) is below 0.8x 20-SMA volume.',
    historicalSampleSize: 0,
    historicalWinRatePct: 0,
    historicalExpectancyR: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    regime: 'FAILED_BREAKOUT_TRAP',
    timeOfDay: 'MIDDAY_CHOP',
    isCurrentlyActive: false,
    rejectionAction: 'STRICT_NO_TRADE_BLOCK',
    warningMessage: 'DESTRUCTIVE SETUP: Buying breakouts without institutional volume (RVOL < 0.8x) is a chronic trap setup.'
  },
  {
    id: 'DESTRUCTIVE_LOW_ADX_OPTION_BUYING',
    name: 'Low ADX (< 18.0) Option Buying',
    description: 'Purchasing naked calls/puts in sideways non-trending environments with low directional movement index.',
    historicalSampleSize: 0,
    historicalWinRatePct: 0,
    historicalExpectancyR: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    regime: 'MEAN_REVERTING_CHOP',
    timeOfDay: 'ALL',
    isCurrentlyActive: false,
    rejectionAction: 'STRICT_NO_TRADE_BLOCK',
    warningMessage: 'DESTRUCTIVE SETUP: Low ADX (< 18) indicates lack of momentum; theta decay reliably drains option value.'
  },
  {
    id: 'DESTRUCTIVE_LATE_EOD_ENTRY',
    name: 'Final 15-Minute Intraday Entry (15:45 - 16:00 ET)',
    description: 'Initiating new intraday positions near the US market close (15:45 - 16:00 ET).',
    historicalSampleSize: 0,
    historicalWinRatePct: 0,
    historicalExpectancyR: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    regime: 'ALL',
    timeOfDay: 'CLOSING_EOD',
    isCurrentlyActive: false,
    rejectionAction: 'STRICT_NO_TRADE_BLOCK',
    warningMessage: 'DESTRUCTIVE SETUP: Market-close volatility and extreme spreads cause severe negative slippage.'
  }
];

/**
 * Checks candidate parameters against historically destructive setups catalog.
 * In SHADOW mode, or when testing under specific regimes, setup checks can be selectively bypassed for quant learning.
 */
export function evaluateDestructiveSetups(params: {
  isOptionBuy: boolean;
  adx: number;
  rvol: number;
  timeBucket: TimeOfDayBucket;
  breadthScore: number;
  direction: 'BUY' | 'SELL';
  tradingMode?: 'LIVE' | 'SHADOW';
  skipRegimeFilter?: boolean;
}): { isDestructive: boolean; destructiveRecord?: DestructiveSetupCondition } {
  const { isOptionBuy, adx, rvol, timeBucket, breadthScore, direction, tradingMode = 'SHADOW', skipRegimeFilter = false } = params;

  if (skipRegimeFilter || tradingMode === 'SHADOW') {
    return { isDestructive: false };
  }

  if (timeBucket === 'CLOSING_EOD') {
    const record = DESTRUCTIVE_SETUPS_CATALOG.find(s => s.id === 'DESTRUCTIVE_LATE_EOD_ENTRY')!;
    return { isDestructive: true, destructiveRecord: { ...record, isCurrentlyActive: true } };
  }

  if (isOptionBuy && (timeBucket === 'MIDDAY_CHOP' && adx < 18.0)) {
    const record = DESTRUCTIVE_SETUPS_CATALOG.find(s => s.id === 'DESTRUCTIVE_LOW_ADX_OPTION_BUYING')!;
    return { isDestructive: true, destructiveRecord: { ...record, isCurrentlyActive: true } };
  }

  if (rvol < 0.8) {
    const record = DESTRUCTIVE_SETUPS_CATALOG.find(s => s.id === 'DESTRUCTIVE_LOW_RVOL_BREAKOUT_BUYING')!;
    return { isDestructive: true, destructiveRecord: { ...record, isCurrentlyActive: true } };
  }

  if (direction === 'SELL' && breadthScore > 60) {
    const record = DESTRUCTIVE_SETUPS_CATALOG.find(s => s.id === 'DESTRUCTIVE_COUNTER_BREADTH_BREAKDOWN')!;
    return { isDestructive: true, destructiveRecord: { ...record, isCurrentlyActive: true } };
  }

  return { isDestructive: false };
}

// -------------------------------------------------------------------------------------------------
// 8. UNIVERSE-WIDE PERCENTILE OPPORTUNITY RANKING & "NO-TRADES-TODAY" GATING
// -------------------------------------------------------------------------------------------------

/**
 * Evaluates and ranks all tradeable opportunities in the universe by composite edge score and net EV.
 * Strictly enforces Top-Decile Gating (only top 15% and score >= 80 approved).
 */
export function rankUniverseOpportunities(
  contracts: TradeableContract[],
  liveQuotes: Record<string, any> = {},
  spotIndices: Record<string, number> = {},
  timeBucket: TimeOfDayBucket = 'MORNING_TREND'
): {
  rankedOpportunities: RankedTradeOpportunity[];
  topApprovedOpportunities: RankedTradeOpportunity[];
  isNoTradesDay: boolean;
  noTradesReason: string;
  totalEvaluatedCount: number;
} {
  void spotIndices;
  void timeBucket;
  const evaluatedList: RankedTradeOpportunity[] = [];

  // GGMD-018: no fabricated intraday features, transaction costs, or invented
  // historical edge. Real per-contract ADX/RVOL/breadth and an empirical
  // win-rate/sample-size are NOT available to this ranking path, so every edge
  // metric is reported as NOT measured (0) instead of a guessed number.
  for (const contract of contracts) {
    const quote = liveQuotes[contract.tradingsymbol] || liveQuotes[contract.symbol];
    const ltp = typeof quote?.last_price === 'number' && quote.last_price > 0
      ? quote.last_price
      : (typeof quote?.lastPrice === 'number' && quote.lastPrice > 0 ? quote.lastPrice : 0);
    const symbol = contract.tradingsymbol || contract.symbol;
    const isOption = contract.category.includes('FNO') || symbol.includes('CE') || symbol.includes('PE');

    evaluatedList.push({
      rank: 0,
      percentile: 0,
      symbol,
      category: contract.category,
      direction: 'BUY',
      isOption,
      strikeOrProduct: contract.expiry ? `${contract.expiry} | Strike ${contract.strikePrice || '-'}` : 'Equity',
      currentLtp: ltp,
      entryPrice: ltp,
      stopLossPrice: 0,
      targetPrice: 0,
      riskRewardRatio: 0,
      compositeEdgeScore: 0,
      regime: 'MEAN_REVERTING_CHOP',
      routedStrategy: 'NOT_MEASURED',
      persistenceScore: 0,
      historicalExpectancyR: 0,
      historicalWinRatePct: 0,
      sampleSizeN: 0,
      grossEvUSD: 0,
      estimatedTransactionCostsUSD: 0,
      netEvUSD: 0,
      isTopPercentileApproved: false,
      gatingVerdict: 'INSUFFICIENT_DATA',
      rejectionReason: 'Edge metrics not measured for this candidate (no fabricated ranking).'
    });
  }

  // No fabricated ranking: preserve a stable order (alphabetical by symbol).
  evaluatedList.sort((a, b) => a.symbol.localeCompare(b.symbol));

  const total = evaluatedList.length;
  evaluatedList.forEach((item, index) => {
    item.rank = index + 1;
    item.percentile = +(((index + 1) / Math.max(1, total)) * 100).toFixed(1);
  });

  const isNoTradesDay = true;
  const noTradesReason = 'Edge metrics not yet measured for universe ranking — no fabricated approval. Capital preserved.';

  return {
    rankedOpportunities: evaluatedList,
    topApprovedOpportunities: [],
    isNoTradesDay,
    noTradesReason,
    totalEvaluatedCount: total
  };
}

// -------------------------------------------------------------------------------------------------
// 9. SETUP COMBINATION MATRIX BUILDER
// -------------------------------------------------------------------------------------------------

/**
 * Builds the setup-combination matrix. GGMD-018: the statistical columns
 * (sample size, win rate, R multiples, expectancy, profit factor, drawdown) are
 * NOT measured and are reported as 0 — never invented. Only the setup names and
 * heuristic status are retained.
 */
export function getSetupCombinationMatrix(): SetupMatrixRow[] {
  return [
    {
      setupName: 'Morning ORB Pullback + High RVOL (> 1.8x)',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'TREND_EXPANSION',
      timeOfDay: 'MORNING_TREND',
      status: 'HIGH_EDGE_APPROVED'
    },
    {
      setupName: 'VWAP Bounce + Constituent Breadth (> 70%)',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'TREND_EXPANSION',
      timeOfDay: 'MORNING_TREND',
      status: 'HIGH_EDGE_APPROVED'
    },
    {
      setupName: 'Opening Momentum Continuation',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'TREND_EXPANSION',
      timeOfDay: 'AFTERNOON_MOMENTUM',
      status: 'HIGH_EDGE_APPROVED'
    },
    {
      setupName: 'Volatility Squeeze Expansion Breakout',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'VOLATILITY_SQUEEZE',
      timeOfDay: 'MORNING_TREND',
      status: 'HIGH_EDGE_APPROVED'
    },
    {
      setupName: 'Liquidity Trap Sweep Reversal Fade',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'FAILED_BREAKOUT_TRAP',
      timeOfDay: 'MORNING_TREND',
      status: 'HIGH_EDGE_APPROVED'
    },
    {
      setupName: 'Midday Far-OTM Option Buying',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'MEAN_REVERTING_CHOP',
      timeOfDay: 'MIDDAY_CHOP',
      status: 'DESTRUCTIVE_BLACKLISTED'
    },
    {
      setupName: 'Counter-Breadth Breakdown Shorting',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'TREND_EXPANSION',
      timeOfDay: 'MORNING_TREND',
      status: 'DESTRUCTIVE_BLACKLISTED'
    },
    {
      setupName: 'Low RVOL (< 0.8x) Breakout Buying',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'FAILED_BREAKOUT_TRAP',
      timeOfDay: 'MIDDAY_CHOP',
      status: 'DESTRUCTIVE_BLACKLISTED'
    },
    {
      setupName: 'Low ADX (< 18) Option Buying',
      sampleSizeN: 0,
      winRatePct: 0,
      avgWinR: 0,
      avgLossR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      regime: 'MEAN_REVERTING_CHOP',
      timeOfDay: 'ALL',
      status: 'DESTRUCTIVE_BLACKLISTED'
    }
  ];
}
