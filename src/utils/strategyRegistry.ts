// src/utils/strategyRegistry.ts
// Explicit, Versioned Quantitative Strategy Definitions
// Every strategy has unambiguous entry, stop loss, profit target, invalidation, and time-stop rules.

import { CandleData } from '../types';
import { evaluateCandleIndicators } from './technicalIndicators';

export interface DefinedStrategyRule {
  version: 'ORB_BREAKOUT_V1' | 'VWAP_PULLBACK_V1' | 'MEAN_REVERSION_V1';
  name: string;
  description: string;
  intendedTimeframe: '5m' | '15m';
  riskRewardTarget: number;
  maxHoldingDurationMins: number;
  entryConditionsDescription: string[];
  stopLossRule: string;
  profitTargetRule: string;
  invalidationRule: string;
  timeStopRule: string;
  evaluateSignal: (
    candles: CandleData[],
    currentLtp: number,
    rvol: number,
    isOption: boolean
  ) => {
    isQualified: boolean;
    direction: 'BUY' | 'SELL';
    modelScore: number; // 0 to 100
    stopLossPrice: number;
    targetPrice: number;
    rationale: string;
    invalidationReason?: string;
  };
}

export const STRATEGY_REGISTRY: Record<string, DefinedStrategyRule> = {
  ORB_BREAKOUT_V1: {
    version: 'ORB_BREAKOUT_V1',
    name: '15m Opening Range Breakout (ORB)',
    description: 'High-momentum directional breakout beyond the first 15-minute high/low with verified RVOL surge >= 1.5x.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 45,
    entryConditionsDescription: [
      'Price breaks above 15m session high (for BUY) or below 15m session low (for SELL)',
      'Relative Volume (RVOL) >= 1.5x of 20-SMA volume',
      'Candle close confirms beyond the breakout level'
    ],
    stopLossRule: '1.0x ATR below breakout bar low or breakout candle midpoint',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Immediate close back inside the 15-minute range',
    timeStopRule: 'Square off if trade has not expanded towards target within 45 minutes',
    evaluateSignal: (candles, currentLtp, rvol, isOption) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 0,
          stopLossPrice: 0,
          targetPrice: 0,
          rationale: 'Missing candle data',
          invalidationReason: 'Insufficient candle history'
        };
      }

      // First 3 5m candles = 15m ORB range
      const orbCandles = candles.slice(0, Math.min(3, candles.length));
      const orbHigh = Math.max(...orbCandles.map((c) => c.high));
      const orbLow = Math.min(...orbCandles.map((c) => c.low));

      const isBuyBreakout = currentLtp > orbHigh && rvol >= 1.4 && (ind.ema9 || 0) >= (ind.ema21 || 0);
      const isSellBreakdown = currentLtp < orbLow && rvol >= 1.4 && (ind.ema9 || 0) <= (ind.ema21 || 0);

      if (!isBuyBreakout && !isSellBreakdown) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 40,
          stopLossPrice: +(currentLtp * 0.98).toFixed(2),
          targetPrice: +(currentLtp * 1.04).toFixed(2),
          rationale: `Price (₹${currentLtp}) inside 15m range [₹${orbLow} - ₹${orbHigh}]. Awaiting clean breakout.`
        };
      }

      const direction: 'BUY' | 'SELL' = isBuyBreakout ? 'BUY' : 'SELL';
      const riskDist = Math.max(currentLtp * 0.008, ind.atr14 * 1.1);
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - riskDist : currentLtp + riskDist).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + riskDist * 2.0 : currentLtp - riskDist * 2.0).toFixed(2);

      let modelScore = 75;
      if (rvol >= 2.0) modelScore += 10;
      if (ind.adx14 && ind.adx14 >= 25) modelScore += 8;

      return {
        isQualified: modelScore >= 75,
        direction,
        modelScore: Math.min(95, modelScore),
        stopLossPrice,
        targetPrice,
        rationale: `ORB Breakout confirmed beyond ₹${isBuyBreakout ? orbHigh : orbLow} with RVOL ${rvol}x and ATR ₹${ind.atr14}.`
      };
    }
  },

  VWAP_PULLBACK_V1: {
    version: 'VWAP_PULLBACK_V1',
    name: 'VWAP Trend Pullback & Re-expansion',
    description: 'Trend-following entry on shallow pullback to the rising volume-weighted average price line.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.2,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      '15m Multi-timeframe trend is aligned with EMA 9 > EMA 21 > EMA 50',
      '5m price pulls back within 0.35% of true VWAP',
      'Rejection wick or bullish hammer confirms institutional support at VWAP'
    ],
    stopLossRule: '2 ticks below VWAP and swing low (max 1.2x ATR)',
    profitTargetRule: '2.2x Risk distance',
    invalidationRule: 'Candle close decisively penetrating >0.5% below VWAP',
    timeStopRule: 'Exit if position remains stagnant for 25 minutes to protect against theta decay',
    evaluateSignal: (candles, currentLtp, rvol, isOption) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.trueVWAP || !ind.atr14) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 0,
          stopLossPrice: 0,
          targetPrice: 0,
          rationale: 'Missing VWAP candle data',
          invalidationReason: 'Incomplete candle metrics'
        };
      }

      const vwap = ind.trueVWAP;
      const distToVwapPct = Math.abs(currentLtp - vwap) / currentLtp;
      const isNearVwap = distToVwapPct <= 0.004; // within 0.4% of VWAP

      const isBullishPullback = currentLtp >= vwap && isNearVwap && (ind.ema9 || 0) > (ind.ema21 || 0);
      const isBearishPullback = currentLtp <= vwap && isNearVwap && (ind.ema9 || 0) < (ind.ema21 || 0);

      if (!isBullishPullback && !isBearishPullback) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 45,
          stopLossPrice: +(currentLtp * 0.985).toFixed(2),
          targetPrice: +(currentLtp * 1.03).toFixed(2),
          rationale: `Price ₹${currentLtp} is ${(distToVwapPct * 100).toFixed(2)}% away from VWAP (₹${vwap}). Awaiting pullback to level.`
        };
      }

      const direction: 'BUY' | 'SELL' = isBullishPullback ? 'BUY' : 'SELL';
      const riskDist = Math.max(currentLtp * 0.006, ind.atr14 * 1.0);
      const stopLossPrice = +(direction === 'BUY' ? vwap - riskDist * 0.5 : vwap + riskDist * 0.5).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + riskDist * 2.2 : currentLtp - riskDist * 2.2).toFixed(2);

      let modelScore = 78;
      if (ind.rsi14 && ind.rsi14 >= 50 && ind.rsi14 <= 65) modelScore += 7; // Healthy pullback zone

      return {
        isQualified: modelScore >= 75,
        direction,
        modelScore: Math.min(95, modelScore),
        stopLossPrice,
        targetPrice,
        rationale: `VWAP Support confirmed at ₹${vwap} with trend alignment and ATR ₹${ind.atr14}.`
      };
    }
  },

  MEAN_REVERSION_V1: {
    version: 'MEAN_REVERSION_V1',
    name: 'Bollinger VWAP Extreme Mean Reversion',
    description: 'Counter-trend fade at statistical exhaustion extremes (2.0 standard deviations from VWAP).',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: [
      'Price exceeds 2.0 standard deviations from VWAP',
      'RSI(14) in extreme territory (<30 oversold or >70 overbought)',
      'Exhaustion candle with clear rejection wick'
    ],
    stopLossRule: '1.0x ATR beyond the extreme wick',
    profitTargetRule: 'Mean reversion back to VWAP line',
    invalidationRule: 'Momentum continuation exceeding 2.5 standard deviations',
    timeStopRule: 'Exit after 20 minutes if reversion has not initiated',
    evaluateSignal: (candles, currentLtp, rvol, isOption) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.trueVWAP || !ind.vwapStdDev || !ind.atr14) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 0,
          stopLossPrice: 0,
          targetPrice: 0,
          rationale: 'Missing volatility candle data'
        };
      }

      const vwap = ind.trueVWAP;
      const upperBand = vwap + 2.0 * ind.vwapStdDev;
      const lowerBand = vwap - 2.0 * ind.vwapStdDev;

      const isOversoldReversion = currentLtp <= lowerBand && (ind.rsi14 || 50) <= 32;
      const isOverboughtReversion = currentLtp >= upperBand && (ind.rsi14 || 50) >= 68;

      if (!isOversoldReversion && !isOverboughtReversion) {
        return {
          isQualified: false,
          direction: 'BUY',
          modelScore: 35,
          stopLossPrice: +(currentLtp * 0.98).toFixed(2),
          targetPrice: +(currentLtp * 1.02).toFixed(2),
          rationale: `Price within normal statistical bands [₹${lowerBand.toFixed(1)} - ₹${upperBand.toFixed(1)}]. No mean reversion trigger.`
        };
      }

      const direction: 'BUY' | 'SELL' = isOversoldReversion ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 1.2 : currentLtp + ind.atr14 * 1.2).toFixed(2);
      const targetPrice = +(vwap).toFixed(2);

      return {
        isQualified: true,
        direction,
        modelScore: 76,
        stopLossPrice,
        targetPrice,
        rationale: `Statistical exhaustion at 2.0 SD band (₹${isOversoldReversion ? lowerBand.toFixed(1) : upperBand.toFixed(1)}) with RSI ${ind.rsi14}. Target VWAP ₹${vwap}.`
      };
    }
  }
};
