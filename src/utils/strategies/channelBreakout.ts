// src/utils/strategies/channelBreakout.ts
// Channel & breakout strategies (Phase 2).

import { evaluateCandleIndicators, calculateDonchian, calculateKeltnerChannel, calculateSMA } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

export const channelBreakoutStrategies: Record<string, DefinedStrategyRule> = {
  DONCHIAN_BREAKOUT_V1: {
    version: 'DONCHIAN_BREAKOUT_V1',
    name: 'Donchian Channel Breakout',
    description: 'A close beyond the 20-bar high/low (turtle-style) initiates a trend breakout.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 45,
    entryConditionsDescription: ['Close beyond the 20-bar Donchian upper (bull) / lower (bear) band'],
    stopLossRule: '0.5 ATR beyond the opposite band',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Close back inside the channel',
    timeStopRule: 'Exit after 45 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Donchian data', invalidationReason: 'Insufficient candle history' };
      }
      const ch = calculateDonchian(candles, 20);
      if (!ch) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Donchian data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = currentLtp > ch.upper;
      const bear = currentLtp < ch.lower;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 38, stopLossPrice: 0, targetPrice: 0, rationale: `Inside Donchian channel [$${ch.lower.toFixed(2)} - $${ch.upper.toFixed(2)}].` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? ch.lower - ind.atr14 * 0.5 : ch.upper + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 2.0 : currentLtp - (stopLossPrice - currentLtp) * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 72, stopLossPrice, targetPrice, rationale: `Donchian ${bull ? 'upper' : 'lower'} breakout at $${(bull ? ch.upper : ch.lower).toFixed(2)}.` };
    }
  },

  KELTNER_BREAKOUT_V1: {
    version: 'KELTNER_BREAKOUT_V1',
    name: 'Keltner Channel Breakout',
    description: 'A close beyond the 2-ATR Keltner band marks a volatility-expansion breakout.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: ['Close above (bull) / below (bear) the 2-ATR Keltner channel'],
    stopLossRule: 'Keltner middle (EMA)',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close back inside the channel',
    timeStopRule: 'Exit after 35 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Keltner data', invalidationReason: 'Insufficient candle history' };
      }
      const ch = calculateKeltnerChannel(candles, 20, 2);
      if (!ch) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Keltner data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = currentLtp > ch.upper;
      const bear = currentLtp < ch.lower;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 37, stopLossPrice: 0, targetPrice: 0, rationale: `Inside Keltner channel [$${ch.lower.toFixed(2)} - $${ch.upper.toFixed(2)}].` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = ch.middle;
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 1.8 : currentLtp - (stopLossPrice - currentLtp) * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 71, stopLossPrice, targetPrice, rationale: `Keltner ${bull ? 'upper' : 'lower'} breakout at $${(bull ? ch.upper : ch.lower).toFixed(2)}.` };
    }
  },

  BOLLINGER_SQUEEZE_BREAKOUT_V1: {
    version: 'BOLLINGER_SQUEEZE_BREAKOUT_V1',
    name: 'Bollinger Squeeze Breakout',
    description: 'A Bollinger-band compression inside the Keltner channel (squeeze) resolves into an expansion breakout.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'Bollinger width < Keltner width (squeeze)',
      'Price breaks above the upper Bollinger (bull) / below the lower (bear)'
    ],
    stopLossRule: 'Keltner middle',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Close back inside the Bollinger band',
    timeStopRule: 'Exit after 40 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || ind.upperBollinger === undefined || ind.lowerBollinger === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing squeeze data', invalidationReason: 'Insufficient candle history' };
      }
      const kelt = calculateKeltnerChannel(candles, 20, 2);
      if (!kelt) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing squeeze data', invalidationReason: 'Insufficient candle history' };
      }
      const bbWidth = ind.upperBollinger - ind.lowerBollinger;
      const squeeze = bbWidth < (kelt.upper - kelt.lower);
      const bull = squeeze && currentLtp > ind.upperBollinger;
      const bear = squeeze && currentLtp < ind.lowerBollinger;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 30, stopLossPrice: 0, targetPrice: 0, rationale: `No squeeze breakout (BB width $${bbWidth.toFixed(2)}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = kelt.middle;
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 2.0 : currentLtp - (stopLossPrice - currentLtp) * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 74, stopLossPrice, targetPrice, rationale: `Bollinger squeeze ${bull ? 'upside' : 'downside'} breakout (BB width $${bbWidth.toFixed(2)}).` };
    }
  },

  KELTNER_MEAN_REVERSION_V1: {
    version: 'KELTNER_MEAN_REVERSION_V1',
    name: 'Keltner Mean Reversion',
    description: 'Fade a stretch beyond the 2-ATR Keltner band back toward the middle line.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: ['Price stretched beyond the Keltner band', 'ADX < 25 (range, not trend)'],
    stopLossRule: '0.5 ATR beyond the band',
    profitTargetRule: 'Keltner middle (EMA)',
    invalidationRule: 'ADX rising above 25',
    timeStopRule: 'Exit after 20 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || (ind.adx14 !== undefined && ind.adx14 >= 25)) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Trending; Keltner mean-reversion not applicable.', invalidationReason: 'ADX above range threshold' };
      }
      const ch = calculateKeltnerChannel(candles, 20, 2);
      if (!ch) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Keltner data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = currentLtp < ch.lower;
      const bear = currentLtp > ch.upper;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 35, stopLossPrice: 0, targetPrice: 0, rationale: 'Price within Keltner channel.' };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const band = bull ? ch.lower : ch.upper;
      const stopLossPrice = +(direction === 'BUY' ? band - ind.atr14 * 0.5 : band + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = ch.middle;
      return { isQualified: true, direction, modelScore: 67, stopLossPrice, targetPrice, rationale: `Keltner mean-reversion ${direction} at band $${band.toFixed(2)} toward middle $${ch.middle.toFixed(2)}.` };
    }
  },

  SMA_ENVELOPE_FADE_V1: {
    version: 'SMA_ENVELOPE_FADE_V1',
    name: 'SMA Envelope Fade',
    description: 'Fade a move to the +/-2% SMA-20 envelope in a non-trending regime back toward the SMA.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: ['Price at the +2% (sell) / -2% (buy) SMA-20 envelope', 'No strong trend'],
    stopLossRule: '0.5 ATR beyond the envelope',
    profitTargetRule: 'SMA-20',
    invalidationRule: 'ADX >= 25',
    timeStopRule: 'Exit after 20 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || (ind.adx14 !== undefined && ind.adx14 >= 25)) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Trending; envelope fade not applicable.', invalidationReason: 'ADX above range threshold' };
      }
      const sma20 = calculateSMA(candles, 20);
      if (sma20 === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing SMA data', invalidationReason: 'Insufficient candle history' };
      }
      const upper = sma20 * 1.02;
      const lower = sma20 * 0.98;
      const bull = currentLtp <= lower;
      const bear = currentLtp >= upper;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 34, stopLossPrice: 0, targetPrice: 0, rationale: `Inside SMA envelope [$${lower.toFixed(2)} - $${upper.toFixed(2)}].` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const band = bull ? lower : upper;
      const stopLossPrice = +(direction === 'BUY' ? band - ind.atr14 * 0.5 : band + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = sma20;
      return { isQualified: true, direction, modelScore: 66, stopLossPrice, targetPrice, rationale: `SMA envelope fade ${direction} at $${band.toFixed(2)} toward SMA20 $${sma20.toFixed(2)}.` };
    }
  }
};
