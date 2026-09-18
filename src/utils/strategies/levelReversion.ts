// src/utils/strategies/levelReversion.ts
// Level & retracement strategies (Phase 2): pivot bounce, round-number bounce, Fibonacci pullback.

import { evaluateCandleIndicators, calculateSMA } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

function roundIncrement(price: number): number {
  if (price >= 1000) return 50;
  if (price >= 500) return 25;
  if (price >= 100) return 10;
  if (price >= 20) return 5;
  return 1;
}

export const levelReversionStrategies: Record<string, DefinedStrategyRule> = {
  PIVOT_BOUNCE_V1: {
    version: 'PIVOT_BOUNCE_V1',
    name: 'Pivot-Point Bounce',
    description: 'Price holds and reverses off the central pivot of the recent range.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'Price approaches the 20-bar central pivot (H+L+C)/3',
      'Holds and reverses off that level'
    ],
    stopLossRule: '0.5 ATR beyond the pivot',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close through the pivot against entry',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 21) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing pivot data', invalidationReason: 'Insufficient candle history' };
      }
      const slice = candles.slice(-20);
      const hh = Math.max(...slice.map((c) => c.high));
      const ll = Math.min(...slice.map((c) => c.low));
      const close = candles[candles.length - 1].close;
      const pivot = (hh + ll + close) / 3;
      const tol = ind.atr14 * 0.5;
      const bull = currentLtp > pivot && currentLtp - pivot <= tol;
      const bear = currentLtp < pivot && pivot - currentLtp <= tol;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 32, stopLossPrice: 0, targetPrice: 0, rationale: `No pivot bounce (price $${currentLtp}, pivot $${pivot.toFixed(2)}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? pivot - ind.atr14 * 0.5 : pivot + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 65, stopLossPrice, targetPrice, rationale: `Pivot bounce ${direction} at $${pivot.toFixed(2)}.` };
    }
  },

  ROUND_NUMBER_BOUNCE_V1: {
    version: 'ROUND_NUMBER_BOUNCE_V1',
    name: 'Round-Number Bounce',
    description: 'Price bounces off a psychologically significant round number.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['Price holds just above (bull) / below (bear) a round number'],
    stopLossRule: '0.3 ATR beyond the round number',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Close through the round number against entry',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing data', invalidationReason: 'Insufficient candle history' };
      }
      const inc = roundIncrement(currentLtp);
      const lowerRound = Math.floor(currentLtp / inc) * inc;
      const upperRound = lowerRound + inc;
      const tol = Math.max(ind.atr14 * 0.5, currentLtp * 0.0015);
      const bull = currentLtp - lowerRound <= tol && currentLtp >= lowerRound;
      const bear = upperRound - currentLtp <= tol && currentLtp <= upperRound;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 30, stopLossPrice: 0, targetPrice: 0, rationale: `No round-number bounce near $${lowerRound}/${upperRound}.` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const level = bull ? lowerRound : upperRound;
      const stopLossPrice = +(direction === 'BUY' ? level - ind.atr14 * 0.3 : level + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 62, stopLossPrice, targetPrice, rationale: `Round-number bounce ${direction} at $${level}.` };
    }
  },

  FIBONACCI_PULLBACK_V1: {
    version: 'FIBONACCI_PULLBACK_V1',
    name: 'Fibonacci Retracement Pullback',
    description: 'Buy a pullback to a 0.382/0.5/0.618 retracement in an uptrend (or sell a bounce in a downtrend).',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'Defined 20-bar swing high/low',
      'Price retraces to 0.382/0.5/0.618 and holds in the direction of the prior trend'
    ],
    stopLossRule: '0.4 ATR beyond the retracement level',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Close beyond the 0.786 retracement (trend failure)',
    timeStopRule: 'Exit after 40 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 21) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Fibonacci data', invalidationReason: 'Insufficient candle history' };
      }
      const slice = candles.slice(-20);
      const swingHigh = Math.max(...slice.map((c) => c.high));
      const swingLow = Math.min(...slice.map((c) => c.low));
      const range = swingHigh - swingLow;
      if (range <= 0) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'No swing range.', invalidationReason: 'Flat range' };
      }
      const sma20 = calculateSMA(candles, 20);
      if (sma20 === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing SMA data', invalidationReason: 'Insufficient candle history' };
      }
      const fib382 = swingHigh - range * 0.382;
      const fib50 = swingHigh - range * 0.5;
      const fib618 = swingHigh - range * 0.618;
      const levels = [fib382, fib50, fib618];
      const tol = ind.atr14 * 0.4;
      const uptrend = currentLtp > sma20;
      const downtrend = currentLtp < sma20;
      const nearLevel = (lvl: number) => Math.abs(currentLtp - lvl) <= tol;
      const bull = uptrend && levels.some(nearLevel);
      const bear = downtrend && levels.some(nearLevel);
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 33, stopLossPrice: 0, targetPrice: 0, rationale: 'No Fibonacci retracement hold.' };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const nearest = levels.reduce((a, b) => (Math.abs(b - currentLtp) < Math.abs(a - currentLtp) ? b : a));
      const stopLossPrice = +(direction === 'BUY' ? nearest - ind.atr14 * 0.4 : nearest + ind.atr14 * 0.4).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 2.0 : currentLtp - ind.atr14 * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 68, stopLossPrice, targetPrice, rationale: `Fibonacci retracement ${direction} at $${nearest.toFixed(2)} (${bull ? 'uptrend' : 'downtrend'}).` };
    }
  }
};
