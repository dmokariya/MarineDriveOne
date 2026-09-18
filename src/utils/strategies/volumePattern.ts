// src/utils/strategies/volumePattern.ts
// Volume & candlestick-pattern strategies (Phase 2).

import { evaluateCandleIndicators, toHeikinAshi, detectCandlePatterns } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

export const volumePatternStrategies: Record<string, DefinedStrategyRule> = {
  VOLUME_SPIKE_BREAKOUT_V1: {
    version: 'VOLUME_SPIKE_BREAKOUT_V1',
    name: 'Volume-Spike Breakout',
    description: 'A >= 2x volume spike with a directional close beyond the prior bar.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: ['Current volume >= 2x the 20-bar average', 'Close above (bull) / below (bear) the prior bar'],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Volume fades and price closes back inside the prior range',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 22) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing volume data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const avgVol = candles.slice(n - 21, n - 1).reduce((a, c) => a + (c.volume || 1), 0) / 20;
      const curVol = candles[n - 1].volume || 1;
      const prev = candles[n - 2];
      const spike = curVol >= avgVol * 2;
      const bull = spike && candles[n - 1].close > prev.high;
      const bear = spike && candles[n - 1].close < prev.low;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 33, stopLossPrice: 0, targetPrice: 0, rationale: `No volume-spike breakout (vol ${curVol} vs avg ${avgVol.toFixed(0)}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 72, stopLossPrice, targetPrice, rationale: `Volume-spike breakout (${(curVol / avgVol).toFixed(1)}x average).` };
    }
  },

  VOLUME_CLIMAX_REVERSAL_V1: {
    version: 'VOLUME_CLIMAX_REVERSAL_V1',
    name: 'Volume-Climax Reversal',
    description: 'A >= 2.5x volume climax combined with a reversal candle at the band extreme.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['Volume >= 2.5x average (climax)', 'Hammer/shooting-star/engulfing reversal candle at the Bollinger extreme'],
    stopLossRule: 'Beyond the reversal candle extreme',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close beyond the reversal extreme',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 22) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing volume data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const avgVol = candles.slice(n - 21, n - 1).reduce((a, c) => a + (c.volume || 1), 0) / 20;
      const curVol = candles[n - 1].volume || 1;
      const climax = curVol >= avgVol * 2.5;
      const patterns = detectCandlePatterns(candles);
      const last = candles[n - 1];
      const nearLower = ind.lowerBollinger !== undefined && last.close <= ind.lowerBollinger * 1.005;
      const nearUpper = ind.upperBollinger !== undefined && last.close >= ind.upperBollinger * 0.995;
      const bull = climax && (patterns.hammer || patterns.bullishEngulfing) && nearLower;
      const bear = climax && (patterns.shootingStar || patterns.bearishEngulfing) && nearUpper;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 28, stopLossPrice: 0, targetPrice: 0, rationale: 'No volume-climax reversal.' };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const extreme = bull ? last.low : last.high;
      const stopLossPrice = +(direction === 'BUY' ? extreme - ind.atr14 * 0.3 : extreme + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 70, stopLossPrice, targetPrice, rationale: `Volume-climax reversal (${(curVol / avgVol).toFixed(1)}x average).` };
    }
  },

  HEIKIN_ASHI_TREND_V1: {
    version: 'HEIKIN_ASHI_TREND_V1',
    name: 'Heikin-Ashi Trend Continuation',
    description: 'A run of same-colour Heikin-Ashi candles confirms a smooth trend; enter on continuation.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: ['>= 3 consecutive Heikin-Ashi candles of the same colour', 'Latest candle continues in that direction'],
    stopLossRule: '0.8 ATR below/above entry',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'A Heikin-Ashi candle of the opposite colour',
    timeStopRule: 'Exit after 35 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 5) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Heikin-Ashi data', invalidationReason: 'Insufficient candle history' };
      }
      const ha = toHeikinAshi(candles);
      const bullStreak = ha.slice(-4).every((c) => c.close >= c.open);
      const bearStreak = ha.slice(-4).every((c) => c.close <= c.open);
      const bull = bullStreak && currentLtp > ha[ha.length - 1].open;
      const bear = bearStreak && currentLtp < ha[ha.length - 1].open;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 31, stopLossPrice: 0, targetPrice: 0, rationale: 'No Heikin-Ashi streak continuation.' };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 67, stopLossPrice, targetPrice, rationale: `Heikin-Ashi ${bull ? 'bullish' : 'bearish'} streak continuation.` };
    }
  },

  HAMMER_REVERSAL_V1: {
    version: 'HAMMER_REVERSAL_V1',
    name: 'Hammer Reversal',
    description: 'A bullish hammer at the lower Bollinger band marks a potential bottom.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['Hammer candlestick (long lower wick, small body)', 'At the lower Bollinger band'],
    stopLossRule: 'Below the hammer low',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close below the hammer low',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 2) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing hammer data', invalidationReason: 'Insufficient candle history' };
      }
      const patterns = detectCandlePatterns(candles);
      const last = candles[candles.length - 1];
      const nearLower = ind.lowerBollinger !== undefined && last.close <= ind.lowerBollinger * 1.005;
      if (!patterns.hammer || !nearLower) {
        return { isQualified: false, direction: 'BUY', modelScore: 27, stopLossPrice: 0, targetPrice: 0, rationale: 'No hammer at the lower band.' };
      }
      const stopLossPrice = +(last.low - ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(currentLtp + ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction: 'BUY', modelScore: 66, stopLossPrice, targetPrice, rationale: 'Bullish hammer reversal at the lower band.' };
    }
  },

  SHOOTING_STAR_REVERSAL_V1: {
    version: 'SHOOTING_STAR_REVERSAL_V1',
    name: 'Shooting Star Reversal',
    description: 'A bearish shooting star at the upper Bollinger band marks a potential top.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['Shooting-star candlestick (long upper wick, small body)', 'At the upper Bollinger band'],
    stopLossRule: 'Above the shooting-star high',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close above the shooting-star high',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 2) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing shooting-star data', invalidationReason: 'Insufficient candle history' };
      }
      const patterns = detectCandlePatterns(candles);
      const last = candles[candles.length - 1];
      const nearUpper = ind.upperBollinger !== undefined && last.close >= ind.upperBollinger * 0.995;
      if (!patterns.shootingStar || !nearUpper) {
        return { isQualified: false, direction: 'SELL', modelScore: 27, stopLossPrice: 0, targetPrice: 0, rationale: 'No shooting star at the upper band.' };
      }
      const stopLossPrice = +(last.high + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction: 'SELL', modelScore: 66, stopLossPrice, targetPrice, rationale: 'Bearish shooting-star reversal at the upper band.' };
    }
  },

  ENGULFING_REVERSAL_V1: {
    version: 'ENGULFING_REVERSAL_V1',
    name: 'Engulfing Reversal',
    description: 'A bullish/bearish engulfing pattern reverses the prior candle.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['Bullish engulfing (buy) or bearish engulfing (sell) on the latest candle'],
    stopLossRule: 'Beyond the engulfing candle extreme',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close beyond the engulfing extreme',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 2) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing engulfing data', invalidationReason: 'Insufficient candle history' };
      }
      const patterns = detectCandlePatterns(candles);
      const last = candles[candles.length - 1];
      const bull = patterns.bullishEngulfing;
      const bear = patterns.bearishEngulfing;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 26, stopLossPrice: 0, targetPrice: 0, rationale: 'No engulfing pattern.' };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const extreme = bull ? last.low : last.high;
      const stopLossPrice = +(direction === 'BUY' ? extreme - ind.atr14 * 0.3 : extreme + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 65, stopLossPrice, targetPrice, rationale: `${bull ? 'Bullish' : 'Bearish'} engulfing reversal.` };
    }
  }
};
