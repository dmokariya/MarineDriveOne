// src/utils/strategyRegistry.ts
// Explicit, Versioned Quantitative Strategy Definitions
// Every strategy has unambiguous entry, stop loss, profit target, invalidation, and time-stop rules.

import { CandleData } from '../types';
import { evaluateCandleIndicators, calculateEMA, calculateRSI } from './technicalIndicators';
import { etDateKey, etMinutesOfDay } from './etClock';
import type { StrategyVersion, StrategySignalResult, DefinedStrategyRule, StrategyMarketContext } from './strategyTypes';
import { trendMomentumStrategies } from './strategies/trendMomentum';
import { channelBreakoutStrategies } from './strategies/channelBreakout';
import { oscillatorReversionStrategies } from './strategies/oscillatorReversion';
import { volumePatternStrategies } from './strategies/volumePattern';
import { levelReversionStrategies } from './strategies/levelReversion';
import { smartMoneyStrategies } from './strategies/smartMoney';

export type { StrategyVersion, StrategySignalResult, DefinedStrategyRule, StrategyMarketContext } from './strategyTypes';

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

      // Isolate 09:30-09:45 ET session opening range bars (first 15m of regular US market)
      const lastCandle = candles[candles.length - 1];
      const todayEtKey = lastCandle && lastCandle.timestamp ? etDateKey(lastCandle.timestamp) : '';
      const sessionOrbCandles = candles.filter((c) => {
        if (!c.timestamp) return false;
        const mins = etMinutesOfDay(c.timestamp);
        return etDateKey(c.timestamp) === todayEtKey && mins >= 570 && mins < 585;
      });
      const orbCandles = sessionOrbCandles.length > 0 ? sessionOrbCandles : candles.slice(0, Math.min(3, candles.length));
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
          rationale: `Price ($${currentLtp}) inside 15m range [$${orbLow} - $${orbHigh}]. Awaiting clean breakout.`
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
        rationale: `ORB Breakout confirmed beyond $${isBuyBreakout ? orbHigh : orbLow} with RVOL ${rvol}x and ATR $${ind.atr14}.`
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
          rationale: `Price $${currentLtp} is ${(distToVwapPct * 100).toFixed(2)}% away from VWAP ($${vwap}). Awaiting pullback to level.`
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
        rationale: `VWAP Support confirmed at $${vwap} with trend alignment and ATR $${ind.atr14}.`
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
          rationale: `Price within normal statistical bands [$${lowerBand.toFixed(1)} - $${upperBand.toFixed(1)}]. No mean reversion trigger.`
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
        rationale: `Statistical exhaustion at 2.0 SD band ($${isOversoldReversion ? lowerBand.toFixed(1) : upperBand.toFixed(1)}) with RSI ${ind.rsi14}. Target VWAP $${vwap}.`
      };
    }
  },

  EMA_TREND_PULLBACK_V1: {
    version: 'EMA_TREND_PULLBACK_V1',
    name: 'EMA Trend Pullback & Continuation',
    description: 'Trend-following entry on a shallow pullback to the rising EMA-21 in an aligned EMA 9>21>50 trend.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'EMA 9 > EMA 21 (bullish) with EMA 50 confirming the primary trend',
      'Price pulls back to within ~0.8 ATR of EMA-21 without closing below it',
      'RSI 40-65 (healthy pullback, not overbought) and RVOL >= 1.1'
    ],
    stopLossRule: 'EMA-21 minus 0.8 ATR (below the pullback low)',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Candle close decisively below EMA-21',
    timeStopRule: 'Exit if price fails to resume trend within 40 minutes',
    evaluateSignal: (candles, currentLtp, rvol) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.ema9 || !ind.ema21 || !ind.atr14) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing EMA/ATR data', invalidationReason: 'Insufficient candle history' };
      }
      const bullTrend = ind.ema9 > ind.ema21;
      const bearTrend = ind.ema9 < ind.ema21;
      const distToEma21 = Math.abs(currentLtp - ind.ema21);
      const nearEma = distToEma21 <= Math.max(currentLtp * 0.004, ind.atr14 * 0.8);
      const rsiOk = ind.rsi14 !== undefined && ind.rsi14 >= 40 && ind.rsi14 <= 65;
      const isBullPullback = bullTrend && currentLtp >= ind.ema21 && nearEma && rsiOk && rvol >= 1.1;
      const isBearPullback = bearTrend && currentLtp <= ind.ema21 && nearEma && rsiOk && rvol >= 1.1;
      if (!isBullPullback && !isBearPullback) {
        return { isQualified: false, direction: 'BUY', modelScore: 42, stopLossPrice: +(currentLtp * 0.98).toFixed(2), targetPrice: +(currentLtp * 1.02).toFixed(2), rationale: `Price $${currentLtp} is ${(distToEma21 / currentLtp * 100).toFixed(2)}% from EMA-21 ($${ind.ema21}). Awaiting trend-aligned pullback.` };
      }
      const direction: 'BUY' | 'SELL' = isBullPullback ? 'BUY' : 'SELL';
      const stopLossPrice = direction === 'BUY' ? +(ind.ema21 - ind.atr14 * 0.8).toFixed(2) : +(ind.ema21 + ind.atr14 * 0.8).toFixed(2);
      const targetPrice = direction === 'BUY' ? +(currentLtp + (currentLtp - stopLossPrice) * 2.0).toFixed(2) : +(currentLtp - (stopLossPrice - currentLtp) * 2.0).toFixed(2);
      let modelScore = 74;
      if (ind.ema50 && ind.ema9 > ind.ema50) modelScore += 6;
      if (ind.adx14 && ind.adx14 >= 25) modelScore += 5;
      return { isQualified: modelScore >= 74, direction, modelScore: Math.min(95, modelScore), stopLossPrice, targetPrice, rationale: `EMA trend pullback to EMA-21 ($${ind.ema21}) in ${isBullPullback ? 'bullish' : 'bearish'} EMA alignment, RSI ${ind.rsi14}.` };
    }
  },

  BREAKOUT_RETEST_V1: {
    version: 'BREAKOUT_RETEST_V1',
    name: 'Breakout & Retest (Support/Resistance Flip)',
    description: 'A prior N-bar range high/low is broken, then price pulls back to retest that broken level as new support/resistance.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 45,
    entryConditionsDescription: [
      'Price breaks above (BUY) or below (SELL) the prior 12-bar high/low',
      'Price pulls back to retest the broken level within 0.2% without closing back through it',
      'Entry on the retest hold (confirmation that the breakout level held)'
    ],
    stopLossRule: '0.5 ATR beyond the broken level (failed retest)',
    profitTargetRule: '1.5 ATR measured move from the breakout level',
    invalidationRule: 'Candle close back through the broken level',
    timeStopRule: 'Exit after 45 minutes if the measured move is not underway',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 18) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing retest data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const retestStart = n - 3;
      const prior = candles.slice(Math.max(0, n - 15), retestStart);
      if (prior.length < 3) return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Insufficient prior range', invalidationReason: 'Insufficient candle history' };
      const breakoutHigh = Math.max(...prior.map((c) => c.high));
      const breakoutLow = Math.min(...prior.map((c) => c.low));
      const recent = candles.slice(retestStart);
      const brokeUp = recent.some((c) => c.high > breakoutHigh);
      const brokeDown = recent.some((c) => c.low < breakoutLow);
      const bullRetest = brokeUp && currentLtp >= breakoutHigh && currentLtp <= breakoutHigh * 1.002;
      const bearRetest = brokeDown && currentLtp <= breakoutLow && currentLtp >= breakoutLow * 0.998;
      if (!bullRetest && !bearRetest) {
        return { isQualified: false, direction: 'BUY', modelScore: 38, stopLossPrice: 0, targetPrice: 0, rationale: `No confirmed breakout-retest at range [$${breakoutLow.toFixed(2)} - $${breakoutHigh.toFixed(2)}].` };
      }
      const direction: 'BUY' | 'SELL' = bullRetest ? 'BUY' : 'SELL';
      const level = bullRetest ? breakoutHigh : breakoutLow;
      const stopLossPrice = +(direction === 'BUY' ? level - ind.atr14 * 0.5 : level + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? level + ind.atr14 * 1.5 : level - ind.atr14 * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 76, stopLossPrice, targetPrice, rationale: `${bullRetest ? 'Bullish' : 'Bearish'} breakout-retest holding above $${level.toFixed(2)} with ATR $${ind.atr14}.` };
    }
  },

  RSI_DIVERGENCE_V1: {
    version: 'RSI_DIVERGENCE_V1',
    name: 'RSI Divergence Reversal',
    description: 'Price makes a new swing low/high while RSI(14) diverges in the opposite direction, signalling fading momentum.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: [
      'Price prints a new 10-bar swing low (bullish) or swing high (bearish)',
      'RSI(14) at that extreme is higher (bullish) / lower (bearish) than at the prior extreme',
      'Divergence confirms waning momentum at the extreme'
    ],
    stopLossRule: '1.0 ATR beyond the extreme',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'Price continues past the extreme by >1.5 ATR',
    timeStopRule: 'Exit after 35 minutes if reversal does not initiate',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || ind.rsi14 === undefined || candles.length < 15) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing divergence data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const rsiNow = ind.rsi14;
      let priorLow = Infinity, priorLowRsi: number | undefined;
      let priorHigh = -Infinity, priorHighRsi: number | undefined;
      for (let i = n - 12; i < n - 2; i++) {
        const c = candles[i].close;
        const r = calculateRSI(candles.slice(0, i + 1), 14);
        if (c < priorLow) { priorLow = c; priorLowRsi = r; }
        if (c > priorHigh) { priorHigh = c; priorHighRsi = r; }
      }
      const latestClose = candles[n - 1].close;
      const bullDiv = latestClose < priorLow && priorLowRsi !== undefined && rsiNow > priorLowRsi;
      const bearDiv = latestClose > priorHigh && priorHighRsi !== undefined && rsiNow < priorHighRsi;
      if (!bullDiv && !bearDiv) {
        return { isQualified: false, direction: 'BUY', modelScore: 30, stopLossPrice: 0, targetPrice: 0, rationale: 'No RSI divergence at the current swing extreme.' };
      }
      const direction: 'BUY' | 'SELL' = bullDiv ? 'BUY' : 'SELL';
      const riskDist = ind.atr14 * 1.0;
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - riskDist : currentLtp + riskDist).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + riskDist * 2.0 : currentLtp - riskDist * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 72, stopLossPrice, targetPrice, rationale: `${bullDiv ? 'Bullish' : 'Bearish'} RSI divergence (price ${bullDiv ? 'lower low' : 'higher high'}, RSI ${rsiNow}).` };
    }
  },

  ATR_VOLATILITY_BREAKOUT_V1: {
    version: 'ATR_VOLATILITY_BREAKOUT_V1',
    name: 'ATR Volatility Expansion Breakout',
    description: 'A sudden range expansion (>= 1.5x ATR) with a directional close breaks the prior bar and initiates momentum.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 30,
    entryConditionsDescription: [
      'Latest bar range >= 1.5x ATR(14) (volatility expansion)',
      'Bullish: close > open and close above the prior bar high',
      'Bearish: close < open and close below the prior bar low'
    ],
    stopLossRule: '0.5 ATR beyond the expansion bar low/high',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: 'Close back inside the prior bar range',
    timeStopRule: 'Exit after 30 minutes if expansion does not continue',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 3) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing volatility data', invalidationReason: 'Insufficient candle history' };
      }
      const last = candles[candles.length - 1];
      const prev = candles[candles.length - 2];
      const range = last.high - last.low;
      const expansion = range >= ind.atr14 * 1.5;
      const bullExp = expansion && last.close > last.open && last.close > prev.high;
      const bearExp = expansion && last.close < last.open && last.close < prev.low;
      if (!bullExp && !bearExp) {
        return { isQualified: false, direction: 'BUY', modelScore: 35, stopLossPrice: 0, targetPrice: 0, rationale: `No volatility expansion (range $${range.toFixed(2)} vs 1.5x ATR $${(ind.atr14 * 1.5).toFixed(2)}).` };
      }
      const direction: 'BUY' | 'SELL' = bullExp ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? last.low - ind.atr14 * 0.5 : last.high + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 1.5 : currentLtp - (stopLossPrice - currentLtp) * 1.5).toFixed(2);
      return { isQualified: true, direction, modelScore: 73, stopLossPrice, targetPrice, rationale: `ATR volatility expansion: range $${range.toFixed(2)} (${(range / ind.atr14).toFixed(1)}x ATR) with ${direction} close.` };
    }
  },

  MOMENTUM_SURGE_V1: {
    version: 'MOMENTUM_SURGE_V1',
    name: 'RVOL + ADX Momentum Surge',
    description: 'High relative volume (>= 2x) with a strong directional ADX (>= 25) and price on the correct side of VWAP.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.6,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: [
      'RVOL >= 2.0 (unusual volume)',
      'ADX(14) >= 25 with +DI > -DI (bullish) or -DI > +DI (bearish)',
      'Price above VWAP (bullish) / below VWAP (bearish)'
    ],
    stopLossRule: '1.0 ATR below/above entry',
    profitTargetRule: '1.5x Risk distance',
    invalidationRule: 'ADX drops below 20 or price crosses VWAP against entry',
    timeStopRule: 'Exit after 25 minutes as momentum fades',
    evaluateSignal: (candles, currentLtp, rvol) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || ind.adx14 === undefined || !ind.trueVWAP) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing momentum data', invalidationReason: 'Insufficient candle history' };
      }
      const adxOk = ind.adx14 >= 25;
      const bull = rvol >= 2.0 && adxOk && (ind.plusDI14 || 0) > (ind.minusDI14 || 0) && currentLtp >= ind.trueVWAP;
      const bear = rvol >= 2.0 && adxOk && (ind.minusDI14 || 0) > (ind.plusDI14 || 0) && currentLtp <= ind.trueVWAP;
      if (!bull && !bear) {
        return { isQualified: false, direction: 'BUY', modelScore: 40, stopLossPrice: 0, targetPrice: 0, rationale: `No momentum surge (RVOL ${rvol}, ADX ${ind.adx14}, +DI/-DI ${ind.plusDI14}/${ind.minusDI14}).` };
      }
      const direction: 'BUY' | 'SELL' = bull ? 'BUY' : 'SELL';
      const stopLossPrice = +(direction === 'BUY' ? currentLtp - ind.atr14 : currentLtp + ind.atr14).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? currentLtp + ind.atr14 * 1.5 : currentLtp - ind.atr14 * 1.5).toFixed(2);
      let modelScore = 75;
      if (rvol >= 3.0) modelScore += 8;
      return { isQualified: modelScore >= 75, direction, modelScore: Math.min(95, modelScore), stopLossPrice, targetPrice, rationale: `Momentum surge: RVOL ${rvol}x, ADX ${ind.adx14}, ${direction} side of VWAP $${ind.trueVWAP}.` };
    }
  },

  BULL_FLAG_BREAKOUT_V1: {
    version: 'BULL_FLAG_BREAKOUT_V1',
    name: 'Impulse & Flag Continuation',
    description: 'After a strong impulse leg (>= 1.5x ATR), a tight consolidation (flag) resolves into a continuation breakout.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 40,
    entryConditionsDescription: [
      'Impulse leg of >= 1.5x ATR over 4 bars',
      'Tight flag consolidation (range <= 1.2x ATR) for the next 3-4 bars',
      'Breakout beyond the flag high (bullish) or low (bearish)'
    ],
    stopLossRule: 'Flag low (bullish) / flag high (bearish)',
    profitTargetRule: 'Flag-pole height projected from the breakout',
    invalidationRule: 'Close back inside the flag',
    timeStopRule: 'Exit after 40 minutes if the measured move stalls',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || candles.length < 9) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing flag data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const impulseStart = candles[n - 9].close;
      const impulseEnd = candles[n - 5].close;
      const bullImpulse = (impulseEnd - impulseStart) >= ind.atr14 * 1.5;
      const bearImpulse = (impulseStart - impulseEnd) >= ind.atr14 * 1.5;
      // Flag = the consolidation AFTER the impulse, EXCLUDING the current breakout
      // bar. Including the current bar made `currentLtp > flagHigh` self-referential
      // (price can never exceed a high that already contains it) => never qualified.
      const flagBars = candles.slice(n - 4, n - 1);
      const flagHigh = Math.max(...flagBars.map((c) => c.high));
      const flagLow = Math.min(...flagBars.map((c) => c.low));
      const tightFlag = (flagHigh - flagLow) <= ind.atr14 * 1.2;
      const bullBreakout = bullImpulse && tightFlag && currentLtp > flagHigh;
      const bearBreakout = bearImpulse && tightFlag && currentLtp < flagLow;
      if (!bullBreakout && !bearBreakout) {
        return { isQualified: false, direction: 'BUY', modelScore: 36, stopLossPrice: 0, targetPrice: 0, rationale: `No flag continuation (impulse ${bullImpulse ? 'up' : bearImpulse ? 'down' : 'none'}, flag range $${(flagHigh - flagLow).toFixed(2)}).` };
      }
      const direction: 'BUY' | 'SELL' = bullBreakout ? 'BUY' : 'SELL';
      const pole = Math.abs(impulseEnd - impulseStart);
      const stopLossPrice = +(direction === 'BUY' ? flagLow : flagHigh).toFixed(2);
      const targetPrice = +(direction === 'BUY' ? flagHigh + pole : flagLow - pole).toFixed(2);
      return { isQualified: true, direction, modelScore: 74, stopLossPrice, targetPrice, rationale: `${bullBreakout ? 'Bull flag' : 'Bear flag'} continuation: impulse ${pole.toFixed(2)}, breakout at $${(bullBreakout ? flagHigh : flagLow).toFixed(2)}.` };
    }
  },

  RANGE_FADE_V1: {
    version: 'RANGE_FADE_V1',
    name: 'Neutral-Range Mean Reversion (Chop Fade)',
    description: 'In a non-trending regime (ADX < 20), fade the extremes of the Bollinger envelope back toward VWAP.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.5,
    maxHoldingDurationMins: 20,
    entryConditionsDescription: [
      'Regime is NEUTRAL (no EMA trend) with ADX < 20',
      'Price tags the lower Bollinger band (buy) or upper band (sell)',
      'Fade back to VWAP'
    ],
    stopLossRule: '0.5 ATR beyond the band',
    profitTargetRule: 'VWAP (mean)',
    invalidationRule: 'ADX rises above 25 (a trend is forming)',
    timeStopRule: 'Exit after 20 minutes (range fades decay)',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || !ind.trueVWAP) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing range data', invalidationReason: 'Insufficient candle history' };
      }
      const isRanging = ind.trend15m === 'NEUTRAL' && (ind.adx14 === undefined || ind.adx14 < 20);
      const nearLower = ind.lowerBollinger !== undefined && currentLtp <= ind.lowerBollinger;
      const nearUpper = ind.upperBollinger !== undefined && currentLtp >= ind.upperBollinger;
      const bullFade = isRanging && nearLower;
      const bearFade = isRanging && nearUpper;
      if (!bullFade && !bearFade) {
        return { isQualified: false, direction: 'BUY', modelScore: 30, stopLossPrice: 0, targetPrice: 0, rationale: `No range fade (ADX ${ind.adx14}, trend ${ind.trend15m}, bands $${ind.lowerBollinger}/${ind.upperBollinger}).` };
      }
      const direction: 'BUY' | 'SELL' = bullFade ? 'BUY' : 'SELL';
      const band = bullFade ? ind.lowerBollinger! : ind.upperBollinger!;
      const stopLossPrice = +(direction === 'BUY' ? band - ind.atr14 * 0.5 : band + ind.atr14 * 0.5).toFixed(2);
      const targetPrice = ind.trueVWAP;
      return { isQualified: true, direction, modelScore: 68, stopLossPrice, targetPrice, rationale: `Range fade ${direction} at ${bullFade ? 'lower' : 'upper'} band $${band.toFixed(2)} toward VWAP $${ind.trueVWAP}.` };
    }
  },

  EMA_CROSS_MOMENTUM_V1: {
    version: 'EMA_CROSS_MOMENTUM_V1',
    name: 'EMA 9/21 Cross Momentum',
    description: 'A fresh EMA-9 crossing EMA-21 with RSI confirmation and VWAP alignment initiates a new momentum leg.',
    intendedTimeframe: '5m',
    riskRewardTarget: 2.0,
    maxHoldingDurationMins: 35,
    entryConditionsDescription: [
      'EMA-9 crosses above EMA-21 (bullish) / below (bearish) within the last bar',
      'RSI(14) > 50 (bullish) / < 50 (bearish)',
      'Price on the correct side of VWAP'
    ],
    stopLossRule: 'EMA-21 (the crossed line)',
    profitTargetRule: '2.0x Risk distance',
    invalidationRule: 'EMA-9 crosses back through EMA-21',
    timeStopRule: 'Exit after 35 minutes if momentum does not persist',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.ema9 || !ind.ema21 || !ind.atr14 || !ind.trueVWAP || candles.length < 10) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing cross data', invalidationReason: 'Insufficient candle history' };
      }
      const n = candles.length;
      const prevEma9 = calculateEMA(candles.slice(0, n - 1), 9);
      const prevEma21 = calculateEMA(candles.slice(0, n - 1), 21);
      const bullCross = prevEma9 !== undefined && prevEma21 !== undefined && prevEma9 <= prevEma21 && ind.ema9 > ind.ema21 && (ind.rsi14 || 0) > 50 && currentLtp >= ind.trueVWAP;
      const bearCross = prevEma9 !== undefined && prevEma21 !== undefined && prevEma9 >= prevEma21 && ind.ema9 < ind.ema21 && (ind.rsi14 || 0) < 50 && currentLtp <= ind.trueVWAP;
      if (!bullCross && !bearCross) {
        return { isQualified: false, direction: 'BUY', modelScore: 34, stopLossPrice: 0, targetPrice: 0, rationale: 'No fresh EMA 9/21 cross.' };
      }
      const direction: 'BUY' | 'SELL' = bullCross ? 'BUY' : 'SELL';
      const stopLossPrice = ind.ema21;
      const targetPrice = +(direction === 'BUY' ? currentLtp + (currentLtp - stopLossPrice) * 2.0 : currentLtp - (stopLossPrice - currentLtp) * 2.0).toFixed(2);
      return { isQualified: true, direction, modelScore: 71, stopLossPrice, targetPrice, rationale: `Fresh EMA 9/21 ${bullCross ? 'bullish' : 'bearish'} cross with RSI ${ind.rsi14}.` };
    }
  },

  EXHAUSTION_REVERSAL_V1: {
    version: 'EXHAUSTION_REVERSAL_V1',
    name: 'Exhaustion Wick Reversal at the Band',
    description: 'A long rejection wick at the Bollinger extreme with RSI in exhaustion territory fades the move.',
    intendedTimeframe: '5m',
    riskRewardTarget: 1.8,
    maxHoldingDurationMins: 25,
    entryConditionsDescription: [
      'Candle prints a rejection wick > 1.5x its body at the upper/lower Bollinger band',
      'RSI(14) >= 65 (bearish fade) or <= 35 (bullish fade)',
      'Fade the extreme back toward VWAP'
    ],
    stopLossRule: 'Beyond the wick extreme',
    profitTargetRule: 'VWAP (mean)',
    invalidationRule: 'Close beyond the wick extreme',
    timeStopRule: 'Exit after 25 minutes if mean reversion stalls',
    evaluateSignal: (candles, currentLtp) => {
      const ind = evaluateCandleIndicators(candles);
      if (ind.status === 'MISSING_DATA' || !ind.atr14 || !ind.trueVWAP || candles.length < 2) {
        return { isQualified: false, direction: 'BUY', modelScore: 0, stopLossPrice: 0, targetPrice: 0, rationale: 'Missing reversal data', invalidationReason: 'Insufficient candle history' };
      }
      const last = candles[candles.length - 1];
      const body = Math.abs(last.close - last.open);
      const upperWick = last.high - Math.max(last.open, last.close);
      const lowerWick = Math.min(last.open, last.close) - last.low;
      const overbought = (ind.rsi14 || 0) >= 65;
      const oversold = (ind.rsi14 || 0) <= 35;
      const nearUpperBand = ind.upperBollinger !== undefined && last.close >= ind.upperBollinger * 0.995;
      const nearLowerBand = ind.lowerBollinger !== undefined && last.close <= ind.lowerBollinger * 1.005;
      const bearReversal = upperWick > body * 1.5 && overbought && nearUpperBand;
      const bullReversal = lowerWick > body * 1.5 && oversold && nearLowerBand;
      if (!bullReversal && !bearReversal) {
        return { isQualified: false, direction: 'BUY', modelScore: 28, stopLossPrice: 0, targetPrice: 0, rationale: 'No exhaustion wick at the band.' };
      }
      const direction: 'BUY' | 'SELL' = bullReversal ? 'BUY' : 'SELL';
      const extreme = bullReversal ? last.low : last.high;
      const stopLossPrice = +(direction === 'BUY' ? extreme - ind.atr14 * 0.3 : extreme + ind.atr14 * 0.3).toFixed(2);
      const targetPrice = ind.trueVWAP;
      return { isQualified: true, direction, modelScore: 69, stopLossPrice, targetPrice, rationale: `Exhaustion ${bullReversal ? 'lower' : 'upper'} wick reversal (RSI ${ind.rsi14}) fading toward VWAP $${ind.trueVWAP}.` };
    }
  },

  ...trendMomentumStrategies,
  ...channelBreakoutStrategies,
  ...oscillatorReversionStrategies,
  ...volumePatternStrategies,
  ...levelReversionStrategies,
  ...smartMoneyStrategies
};

/**
 * Evaluate every registered strategy against the same candle/quote context. Pure
 * and deterministic: each strategy's `strategyVersion` is independently measurable.
 */
export function evaluateAllStrategies(
  candles: CandleData[],
  currentLtp: number,
  rvol: number,
  isOption: boolean,
  context?: StrategyMarketContext
): Array<{ version: StrategyVersion; signal: StrategySignalResult }> {
  return (Object.keys(STRATEGY_REGISTRY) as StrategyVersion[]).map((version) => ({
    version,
    signal: STRATEGY_REGISTRY[version].evaluateSignal(candles, currentLtp, rvol, isOption, context)
  }));
}

/**
 * Select the highest-scoring qualified strategy whose direction matches the
 * requested side (option CE=BUY / PE=SELL, or the equity signal direction).
 * Deterministic so a strategy's track record is never polluted by another's.
 */
/** Minimum genuine 5m bars before ANY strategy may be attributed to an entry. */
export const MIN_STRATEGY_ATTRIBUTION_BARS = 25;

export function selectBestQualifiedStrategy(
  candles: CandleData[],
  currentLtp: number,
  rvol: number,
  isOption: boolean,
  targetDirection: 'BUY' | 'SELL',
  preferVersions?: ReadonlySet<string>,
  context?: StrategyMarketContext
): { version: StrategyVersion; signal: StrategySignalResult } | null {
  // Do not tag an entry with a strategy from a thin/partial candle cache. The
  // server provider already caches only >=25-bar sets; this also gates the
  // browser path so a strategy label always means a real 25-bar evaluation.
  if (!Array.isArray(candles) || candles.length < MIN_STRATEGY_ATTRIBUTION_BARS) return null;
  const candidates = evaluateAllStrategies(candles, currentLtp, rvol, isOption, context)
    .filter((e) => e.signal.isQualified && e.signal.direction === targetDirection);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.signal.modelScore - a.signal.modelScore);
  // Broad-exploration preference: when under-quota strategy versions are
  // supplied (SHADOW coverage rotation), the highest-scoring preferred strategy
  // wins; otherwise the plain highest-scoring strategy wins. Never changes the
  // strategy's own math — only WHICH qualified strategy gets attributed, so a
  // strategy's track record is still only ever its own results.
  if (preferVersions && preferVersions.size > 0) {
    const preferred = candidates.find((c) => preferVersions.has(c.version));
    if (preferred) return { version: preferred.version, signal: preferred.signal };
  }
  return { version: candidates[0].version, signal: candidates[0].signal };
}

/**
 * Retrieve the maximum holding duration in minutes defined for a given strategy.
 * Returns strategy's configured maxHoldingDurationMins, or 30m default for unconfigured/general US setups.
 */
export function getStrategyMaxHoldingMins(strategyVersion?: string): number {
  if (!strategyVersion) return 30;
  const rule = STRATEGY_REGISTRY[strategyVersion];
  if (rule && typeof rule.maxHoldingDurationMins === 'number' && rule.maxHoldingDurationMins > 0) {
    return rule.maxHoldingDurationMins;
  }
  return 30;
}

export const STRATEGY_COUNT = Object.keys(STRATEGY_REGISTRY).length;
