// src/utils/strategies/oscillatorReversion.ts
// Oscillator-based mean-reversion & divergence strategies (Phase 2).

import { evaluateCandleIndicators, calculateStochastic, calculateCCI, calculateMFI, calculateOBVSeries } from '../technicalIndicators';
import type { DefinedStrategyRule } from '../strategyTypes';

export const oscillatorReversionStrategies: Record<string, DefinedStrategyRule> = {
  STOCHASTIC_EXTREME_V1: {
    version: 'STOCHASTIC_EXTREME_V1',
    name: 'Stochastic Oversold/Overbought Cross',
    description: 'Stochastic %K crossing %D out of oversold (<20) or overbought (>80) territory.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: ['%K crosses above %D below 20 (bull) or below %D above 80 (bear)'],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: '%K crossing back through %D against entry',
    timeStopRule: 'Exit after 25 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Stochastic data', invalidationReason: 'Insufficient candle history' };
      }
      const stoch = calculateStochastic(candles);
      if (!stoch) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Stochastic data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = stoch.prevK <= stoch.prevD && stoch.k > stoch.d && stoch.k < 20;
      const bear = stoch.prevK >= stoch.prevD && stoch.k < stoch.d && stoch.k > 80;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 30, stopLossPrice: 0, targetPrice: 0, rationale: `No Stochastic extreme cross (K ${stoch.k}, D ${stoch.d}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 68, stopLossPrice, targetPrice, rationale: `Stochastic ${bull ? 'oversold' : 'overbought'} cross (K ${stoch.k}, D ${stoch.d}).` };
    }
  },

  CCI_EXTREME_V1: {
    version: 'CCI_EXTREME_V1',
    name: 'CCI Extreme Reversion',
    description: 'Fade a CCI stretch beyond +/-100 back toward zero.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: ['CCI crosses back inside +100 (bear fade) / -100 (bull fade)'],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: 'CCI re-extending beyond +/-200',
    timeStopRule: 'Exit after 20 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing CCI data', invalidationReason: 'Insufficient candle history' };
      }
      const cci = calculateCCI(candles);
      const prevCci = candles.length >= 2 ? calculateCCI(candles.slice(0, -1)) : undefined;
      if (cci === undefined || prevCci === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing CCI data', invalidationReason: 'Insufficient candle history' };
      }
      // Fade a stretch BEYOND +/-100 as it crosses back inside the band. The prior
      // condition fired inside the neutral zone (e.g. -100..0), contradicting the
      // documented extreme rule, so it never represented the hypothesis it claimed.
      const bull = prevCci < -100 && cci >= -100;
      const bear = prevCci > 100 && cci <= 100;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 31, stopLossPrice: 0, targetPrice: 0, rationale: `No CCI extreme cross (prev ${prevCci}, now ${cci}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 64, stopLossPrice, targetPrice, rationale: `CCI reversion from ${cci}.` };
    }
  },

  MFI_EXTREME_V1: {
    version: 'MFI_EXTREME_V1',
    name: 'Money Flow Index Extreme',
    description: 'Fade an MFI overbought (>80) or oversold (<20) reading.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: ['MFI below 20 (bull) or above 80 (bear)'],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: 'MFI persisting at the extreme',
    timeStopRule: 'Exit after 20 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MFI data', invalidationReason: 'Insufficient candle history' };
      }
      const mfi = calculateMFI(candles);
      if (mfi === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing MFI data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = mfi <= 20;
      const bear = mfi >= 80;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 29, stopLossPrice: 0, targetPrice: 0, rationale: `MFI ${mfi} in neutral zone.` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 63, stopLossPrice, targetPrice, rationale: `MFI extreme ${mfi}.` };
    }
  },

  OBV_DIVERGENCE_V1: {
    version: 'OBV_DIVERGENCE_V1',
    name: 'On-Balance Volume Divergence',
    description: 'Price makes a new extreme while OBV diverges (fading participation).',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'Price prints a new 12-bar high/low',
      'OBV is lower (bullish divergence at low) / higher (bearish divergence at high)'
    ],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.8x Risk distance',
    invalidationRule: 'Price continues past the extreme',
    timeStopRule: 'Exit after 30 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing OBV data', invalidationReason: 'Insufficient candle history' };
      }
      const obv = calculateOBVSeries(candles);
      if (!obv) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing OBV data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const latestClose = candles[n - 1].close;
      const priorHighs = candles.slice(n - 12, n - 1).map((c) => c.high);
      const priorLows = candles.slice(n - 12, n - 1).map((c) => c.low);
      const newHigh = latestClose > Math.max(...priorHighs);
      const newLow = latestClose < Math.min(...priorLows);
      const obvNow = obv[n - 1];
      // Compare OBV at the NEW extreme against OBV at the PRIOR extreme bar (the
      // bar that defined the range), not the max/min of the whole window. The old
      // comparison (`obvNow > max(obv)`) was mathematically impossible whenever
      // price made a new low, so the bullish-divergence branch never fired.
      const priorLowIdx = n - 12 + priorLows.indexOf(Math.min(...priorLows));
      const priorHighIdx = n - 12 + priorHighs.indexOf(Math.max(...priorHighs));
      const obvAtPriorLow = obv[priorLowIdx];
      const obvAtPriorHigh = obv[priorHighIdx];
      const bullDiv = newLow && obvNow > obvAtPriorLow;
      const bearDiv = newHigh && obvNow < obvAtPriorHigh;
      if (!bullDiv && !bearDiv) {
        return { isQualified: false, direction: 'BUY', modelScore: 28, stopLossPrice: 0, targetPrice: 0, rationale: 'No OBV divergence at the extreme.' };
      }
      const direction: 'BUY' | 'SELL' = bullDiv ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.8 : currentLtp - ind.atr14 * 1.8).toFixed(2);
      return { isQualified: true, direction, modelScore: 66, stopLossPrice, targetPrice, rationale: `OBV ${bullDiv ? 'bullish' : 'bearish'} divergence (price ${bullDiv ? 'lower low' : 'higher high'}).` };
    }
  }
};
