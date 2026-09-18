// src/utils/strategies/oscillatorReversion.ts
// Oscillator-based mean-reversion & divergence strategies (Phase 2).

import { evaluateCandleIndicators, calculateStochastic, calculateCCI, calculateWilliamsR, calculateMFI, calculateOBVSeries } from '../technicalIndicators';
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
      if (cci === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing CCI data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = cci > -100 && cci < 0;
      const bear = cci < 100 && cci > 0;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 31, stopLossPrice: 0, targetPrice: 0, rationale: `CCI ${cci} within neutral zone.` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 64, stopLossPrice, targetPrice, rationale: `CCI reversion from ${cci}.` };
    }
  },

  WILLIAMS_R_EXTREME_V1: {
    version: 'WILLIAMS_R_EXTREME_V1',
    name: 'Williams %R Extreme',
    description: 'Fade a Williams %R extreme (below -80 oversold / above -20 overbought).',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: ['Williams %R below -80 (bull) or above -20 (bear)'],
    stopLossRule: '0.8 ATR beyond entry',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: 'Williams %R persisting at the extreme',
    timeStopRule: 'Exit after 20 minutes',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Williams %R data', invalidationReason: 'Insufficient candle history' };
      }
      const wr = calculateWilliamsR(candles);
      if (wr === undefined) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing Williams %R data', invalidationReason: 'Insufficient candle history' };
      }
      const bull = wr <= -80;
      const bear = wr >= -20;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 29, stopLossPrice: 0, targetPrice: 0, rationale: `Williams %R ${wr} in neutral zone.` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 * 0.8 : currentLtp + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 65, stopLossPrice, targetPrice, rationale: `Williams %R extreme ${wr}.` };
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
      const obvPrior = Math.max(...obv.slice(n - 12, n - 1));
      const bullDiv = newLow && obvNow > obvPrior;
      const bearDiv = newHigh && obvNow < obvPrior;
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
