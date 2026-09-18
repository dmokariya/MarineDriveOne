// src/utils/strategies/levelReversion.ts
// Level & retracement strategies (Phase 2): Fibonacci pullback.

import { evaluateCandleIndicators, calculateSMA } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

export const levelReversionStrategies: Record<string, DefinedStrategyRule> = {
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
