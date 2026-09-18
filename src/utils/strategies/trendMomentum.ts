// src/utils/strategies/trendMomentum.ts
// Trend & momentum strategies (Phase 2). Each is an independently measurable
// hypothesis with explicit entry/stop/target/invalidation/time-stop rules.

import { evaluateCandleIndicators, calculateSMA, calculateMACD } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

export const trendMomentumStrategies: Record<string, DefinedStrategyRule> = {
  SMA_CROSS_V1: {
    version: 'SMA_CROSS_V1',
    name: 'SMA 20/50 Cross',
    description: 'A fresh SMA-20 crossing SMA-50 confirms a new short-to-medium trend leg.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'SMA-20 crosses above SMA-50 (bullish) / below (bearish) within the last bar',
      'Price on the correct side of the crossed level'
    ],
    stopLossRule: 'SMA-50 (the slower line)',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'SMA-20 crosses back through SMA-50',
    timeStopRule: 'Exit after 40 minutes if the trend does not extend',
    evaluateSignal: (candles, currentLtp) => {
      if (!candles || candles.length < 51) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing SMA data', invalidationReason: 'Insufficient candle history' };
      }
      const sma20 = calculateSMA(candles, 20)!;
      const sma50 = calculateSMA(candles, 50)!;
      const prevSma20 = calculateSMA(candles.slice(0, -1), 20)!;
      const prevSma50 = calculateSMA(candles.slice(0, -1), 50)!;
      const bull = prevSma20 <= prevSma50 && sma20 > sma50 && currentLtp >= sma20;
      const bear = prevSma20 >= prevSma50 && sma20 < sma50 && currentLtp <= sma20;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 35, stopLossPrice: 0, targetPrice: 0, rationale: `No fresh SMA 20/50 cross (SMA20 $${sma20}, SMA50 $${sma50}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = sma50;
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 2.0 : currentLtp - (stopLossPrice - currentLtp) * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 70, stopLossPrice, targetPrice, rationale: `SMA 20/50 ${bull ? 'bullish' : 'bearish'} cross (SMA20 $${sma20}, SMA50 $${sma50}).` };
    }
  },

  MACD_SIGNAL_CROSS_V1: {
    version: 'MACD_SIGNAL_CROSS_V1',
    name: 'MACD Signal-Line Cross',
    description: 'MACD line crossing its 9-period signal line marks a fresh momentum impulse.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: [
      'MACD line crosses above (bullish) / below (bearish) the signal line within the last bar',
      'Histogram flipping sign in the entry direction'
    ],
    stopLossRule: '1.0x ATR below/above entry',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'MACD line crosses back through the signal line',
    timeStopRule: 'Exit after 35 minutes if momentum stalls',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MACD data', invalidationReason: 'Insufficient candle history' };
      }
      const macd = calculateMACD(candles);
      if (!macd) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MACD data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = macd.prevMacdLine <= macd.prevSignalLine && macd.macdLine > macd.signalLine;
      const bear = macd.prevMacdLine >= macd.prevSignalLine && macd.macdLine < macd.signalLine;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 34, stopLossPrice: 0, targetPrice: 0, rationale: `No MACD signal cross (hist ${macd.histogram.toFixed(3)}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 : currentLtp + ind.atr14).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 71, stopLossPrice, targetPrice, rationale: `MACD signal-line ${bull ? 'bullish' : 'bearish'} cross (hist ${macd.histogram.toFixed(3)}).` };
    }
  },

  MACD_ZERO_CROSS_V1: {
    version: 'MACD_ZERO_CROSS_V1',
    name: 'MACD Zero-Line Cross',
    description: 'MACD line crossing the zero axis marks a shift between bullish and bearish momentum.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.6,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'MACD line crosses above (bullish) / below (bearish) zero within the last bar'
    ],
    stopLossRule: '1.0x ATR below/above entry',
    profitTargetRule: '1.6x Risk distance',
    invalidationRule: 'MACD line crosses back through zero',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MACD data', invalidationReason: 'Insufficient candle history' };
      }
      const macd = calculateMACD(candles);
      if (!macd) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MACD data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = macd.prevMacdLine < 0 && macd.macdLine >= 0;
      const bear = macd.prevMacdLine > 0 && macd.macdLine <= 0;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 32, stopLossPrice: 0, targetPrice: 0, rationale: `No MACD zero cross (line ${macd.macdLine.toFixed(3)}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 : currentLtp + ind.atr14).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.6 : currentLtp - ind.atr14 * 1.6).toFixed(2);
      return { isQualified: true, direction, modelScore: 69, stopLossPrice, targetPrice, rationale: `MACD zero-line ${bull ? 'bullish' : 'bearish'} cross (line ${macd.macdLine.toFixed(3)}).` };
    }
  },

  VWAP_RECLAIM_V1: {
    version: 'VWAP_RECLAIM_V1',
    name: 'VWAP Reclaim',
    description: 'Price reclaims VWAP from below (bullish) or loses it (bearish) after being on the wrong side.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'Price crosses back above VWAP (bullish) / below (bearish) within the last bar',
      'RVOL >= 1.2 (participation)'
    ],
    stopLossRule: 'VWAP',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close back on the wrong side of VWAP',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp, rvol) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.trueVWAP || !ind.atr14 || candles.length < 2) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing VWAP data', invalidationReason: 'Insufficient candle history' };
      }
      const vwap = ind.trueVWAP;
      const prevClose = candles[candles.length - 2].close;
      const bull = prevClose < vwap && currentLtp >= vwap && rvol >= 1.2;
      const bear = prevClose > vwap && currentLtp <= vwap && rvol >= 1.2;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 36, stopLossPrice: 0, targetPrice: 0, rationale: `No VWAP reclaim (price $${currentLtp}, VWAP $${vwap}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = vwap;
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - vwap) * 1.8 : currentLtp - (vwap - currentLtp) * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 72, stopLossPrice, targetPrice, rationale: `VWAP ${bull ? 'reclaim' : 'rejection'} at $${vwap.toFixed(2)} (RVOL ${rvol}x).` };
    }
  }
};
