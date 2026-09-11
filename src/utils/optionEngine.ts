// src/utils/optionEngine.ts
// Dynamic ATM/Strike Selection, Option Greeks & DTE Engine (Client & Shared)

import {
  DteRegime,
  OptionGreeks,
  PortfolioGreeks,
  StrikeSelectionResult,
  TimeOfDayBucket
} from '../types';
import { isOptionSymbol, occOptionChar, US_OPTION_LOT_SIZE } from './occOptionParser.js';
import { buildOCCSymbol } from './occOptionParser';

export interface StrikeStepConfig {
  underlying: string;
  stepSize: number;
  exchange: 'CBOE' | 'NASDAQ' | 'NYSE';
  lotSize: number;
}

export const UNDERLYING_CONFIGS: Record<string, StrikeStepConfig> = {
  SPY: { underlying: 'SPY', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  QQQ: { underlying: 'QQQ', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  DIA: { underlying: 'DIA', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  IWM: { underlying: 'IWM', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  XLK: { underlying: 'XLK', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  XLF: { underlying: 'XLF', stepSize: 1, exchange: 'CBOE', lotSize: 100 }
};

export interface ExpiryDetails {
  date: Date;
  expiryDateStr: string; // "2025-02-27"
  displayStr: string;    // "27-FEB-2025"
  symbolMonthStr: string;// "25FEB"
  isToday: boolean;
  dte: number;
}

export function getNearestWeeklyExpiry(underlying: string = 'SPY', referenceDate?: Date): ExpiryDetails {
  const now = referenceDate || new Date();
  // Get time in IST
  const istDate = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  
  const norm = underlying.toUpperCase().trim();
  const targetDay = 5; // US equity/ETF options expire Friday
  
  const currentDay = istDate.getDay();
  let daysToAdd = (targetDay - currentDay + 7) % 7;

  // If today is expiry day but after 16:00 ET, roll to next week's expiry
  const currentHours = istDate.getHours();
  const currentMinutes = istDate.getMinutes();
  const timeNum = currentHours * 100 + currentMinutes;
  if (daysToAdd === 0 && timeNum >= 1600) {
    daysToAdd = 7;
  }

  const expiryDate = new Date(istDate.getTime() + daysToAdd * 86400000);
  expiryDate.setHours(16, 0, 0, 0);

  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dd = String(expiryDate.getDate()).padStart(2, '0');
  const mmm = months[expiryDate.getMonth()];
  const yyyy = expiryDate.getFullYear();
  const yy = String(yyyy).slice(-2);

  const expiryDateStr = `${yyyy}-${String(expiryDate.getMonth() + 1).padStart(2, '0')}-${dd}`;
  const displayStr = `${dd}-${mmm}-${yyyy}`;
  const symbolMonthStr = `${yy}${mmm}`;

  const diffMs = expiryDate.getTime() - istDate.getTime();
  const dte = Math.max(0, +(diffMs / 86400000).toFixed(2));

  return {
    date: expiryDate,
    expiryDateStr,
    displayStr,
    symbolMonthStr,
    isToday: daysToAdd === 0,
    dte
  };
}

export function getNearestMonthlyExpiry(underlying: string = 'SPY', referenceDate?: Date): ExpiryDetails {
  const now = referenceDate || new Date();
  const istDate = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const norm = underlying.toUpperCase().trim();
  const targetDay = 5; // US weekly/monthly expiry day: Friday

  const year = istDate.getFullYear();
  const month = istDate.getMonth();

  function findLastExpiryOfMonth(y: number, m: number): Date {
    const lastDay = new Date(y, m + 1, 0);
    const dayOfWeek = lastDay.getDay();
    const diff = (dayOfWeek - targetDay + 7) % 7;
    const expiry = new Date(y, m, lastDay.getDate() - diff);
    expiry.setHours(15, 30, 0, 0);
    return expiry;
  }

  let expiryDate = findLastExpiryOfMonth(year, month);
  const currentTime = istDate.getTime();

  if (expiryDate.getTime() <= currentTime) {
    const nextMonth = month === 11 ? 0 : month + 1;
    const nextYear = month === 11 ? year + 1 : year;
    expiryDate = findLastExpiryOfMonth(nextYear, nextMonth);
  }

  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dd = String(expiryDate.getDate()).padStart(2, '0');
  const mmm = months[expiryDate.getMonth()];
  const yyyy = expiryDate.getFullYear();
  const yy = String(yyyy).slice(-2);

  const expiryDateStr = `${yyyy}-${String(expiryDate.getMonth() + 1).padStart(2, '0')}-${dd}`;
  const displayStr = `${dd}-${mmm}-${yyyy} (Monthly)`;
  const symbolMonthStr = `${yy}${mmm}`;

  const diffMs = expiryDate.getTime() - istDate.getTime();
  const dte = Math.max(0, +(diffMs / 86400000).toFixed(2));

  return {
    date: expiryDate,
    expiryDateStr,
    displayStr,
    symbolMonthStr,
    isToday: dte <= 0.05,
    dte
  };
}

export function buildOptionTradingSymbol(
  underlying: string,
  strike: number,
  optionType: 'CE' | 'PE' | 'CALL' | 'PUT',
  expiryInfo?: ExpiryDetails
): string {
  const norm = underlying.toUpperCase().trim();
  const info = expiryInfo || getNearestWeeklyExpiry(norm);
  const type: 'call' | 'put' = (optionType === 'PE' || optionType === 'PUT') ? 'put' : 'call';
  // GG-MD-SYM-001: emit a standard US OCC symbol (e.g. SPY250228C00580000), not
  // a legacy Indian-style string (SPY25FEB580CE). Construct a UTC expiry date
  // from the already-correct YYYY-MM-DD string so the OCC builder's UTC getters
  // match the intended expiry day.
  try {
    return buildOCCSymbol(norm, new Date(`${info.expiryDateStr}T16:00:00Z`), type, strike);
  } catch {
    return `${norm}${info.symbolMonthStr}${strike}${optionType}`;
  }
}

export function calculateDynamicAtmStrike(
  underlying: string,
  spotPrice: number
): { atmStrike: number; stepSize: number } {
  const norm = underlying.toUpperCase().trim();
  const config = UNDERLYING_CONFIGS[norm] || { stepSize: 50, lotSize: 1 };
  const step = config.stepSize;
  const atmStrike = Math.round(spotPrice / step) * step;
  return { atmStrike, stepSize: step };
}

export function evaluateDteRegime(
  expiryDateStr?: string,
  overrideDate?: Date
): { dte: number; regime: DteRegime; isExpiryDay: boolean; isFinal90Min: boolean } {
  const now = overrideDate || new Date();
  
  let targetExpiryDate: Date;
  if (expiryDateStr) {
    targetExpiryDate = new Date(expiryDateStr);
  } else {
    const currentDay = now.getDay();
    const daysUntilThursday = (4 - currentDay + 7) % 7;
    targetExpiryDate = new Date(now.getTime() + daysUntilThursday * 86400000);
    targetExpiryDate.setHours(16, 0, 0, 0);
  }

  const diffMs = targetExpiryDate.getTime() - now.getTime();
  const dte = Math.max(0, diffMs / (1000 * 60 * 60 * 24));

  const istString = now.toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit'
  });
  const [hStr, mStr] = istString.split(':');
  const timeNum = parseInt(hStr, 10) * 100 + parseInt(mStr, 10);

  const isExpiryDay = dte < 0.99;
  const isFinal90Min = isExpiryDay && timeNum >= 1400;

  let regime: DteRegime = '2_TO_5_DTE';
  if (isFinal90Min) {
    regime = 'EXPIRY_FINAL_90MIN';
  } else if (isExpiryDay) {
    regime = 'EXPIRY_DAY';
  } else if (dte <= 1.5) {
    regime = '1_DTE';
  } else if (dte > 5.0) {
    regime = 'GT_5_DTE';
  } else {
    regime = '2_TO_5_DTE';
  }

  return {
    dte: Number(dte.toFixed(2)),
    regime,
    isExpiryDay,
    isFinal90Min
  };
}

export function calculateVolatilityAdjustedStop(
  entryPrice: number,
  direction: 'BUY' | 'SELL',
  atr14?: number,
  realizedVol?: number
): { stopLossPrice: number; targetPrice: number; stopDistance: number; riskReward: number } {
  const effectiveAtr = atr14 && atr14 > 0 ? atr14 : entryPrice * 0.08;
  const stopDistance = +(Math.max(1.0, effectiveAtr * 1.5)).toFixed(2);
  const targetDistance = +(stopDistance * 2.2).toFixed(2);

  let stopLossPrice = direction === 'BUY' ? entryPrice - stopDistance : entryPrice + stopDistance;
  let targetPrice = direction === 'BUY' ? entryPrice + targetDistance : entryPrice - targetDistance;

  stopLossPrice = Math.max(0.05, +(stopLossPrice).toFixed(2));
  targetPrice = +(targetPrice).toFixed(2);
  const riskReward = +(targetDistance / stopDistance).toFixed(2);

  return {
    stopLossPrice,
    targetPrice,
    stopDistance,
    riskReward
  };
}

export function calculatePortfolioGreeks(
  positions: Array<{
    tradingsymbol: string;
    quantity: number;
    delta?: number;
    gamma?: number;
    theta?: number;
    vega?: number;
    currentPrice?: number;
  }>
): PortfolioGreeks {
  let netDelta = 0;
  let netGamma = 0;
  let netThetaINR = 0;
  let netVegaINR = 0;
  let totalExposureINR = 0;
  let totalPremiumAtRiskINR = 0;
  const openCount = positions.filter(p => p.quantity !== 0).length;

  for (const pos of positions) {
    if (pos.quantity === 0) continue;
    const qty = pos.quantity;
    const price = pos.currentPrice || 100;
    const isOption = isOptionSymbol(pos.tradingsymbol);
    // US options quote quantity in contracts (1 contract = 100 shares). Normalize
    // every position to share-equivalent units so delta/exposure are truthful.
    const shares = qty * (isOption ? US_OPTION_LOT_SIZE : 1);
    const occType = occOptionChar(pos.tradingsymbol);

    const delta = pos.delta !== undefined ? pos.delta : (occType === 'P' || pos.tradingsymbol.includes('PE') ? -0.5 : (isOption ? 0.5 : 1.0));
    const gamma = pos.gamma || 0.002;
    const theta = pos.theta || -12.0;
    const vega = pos.vega || 6.5;

    netDelta += delta * shares;
    netGamma += gamma * Math.abs(shares);
    netThetaINR += theta * shares;
    netVegaINR += vega * shares;

    const positionValue = Math.abs(shares * price);
    totalExposureINR += positionValue;
    if (isOption && qty > 0) {
      totalPremiumAtRiskINR += positionValue;
    }
  }

  let directionalBias: 'BULLISH' | 'BEARISH' | 'DELTA_NEUTRAL' = 'DELTA_NEUTRAL';
  if (netDelta > 0.4) directionalBias = 'BULLISH';
  else if (netDelta < -0.4) directionalBias = 'BEARISH';

  return {
    netDelta: +(netDelta).toFixed(3),
    netGamma: +(netGamma).toFixed(4),
    netThetaINR: +(netThetaINR).toFixed(2),
    netVegaINR: +(netVegaINR).toFixed(2),
    directionalBias,
    openPositionsCount: openCount,
    totalExposureINR: +(totalExposureINR).toFixed(2),
    totalPremiumAtRiskINR: +(totalPremiumAtRiskINR).toFixed(2),
    updatedAt: new Date().toISOString()
  };
}

export interface OptionSellingDetails {
  symbol: string;
  entryPremium: number;
  quantity: number;
  lotSize: number;
  requiredMarginINR: number;
  hedgedMarginINR: number;
  estimatedMarginNakedINR: number;
  estimatedMarginHedgedINR: number;
  maxProfitINR: number;
  maxProfitCreditINR: number;
  maxProfitPct: number;
  stopLossPrice: number;
  stopLossINR: number;
  targetPrice: number;
  targetDecayPrice: number;
  targetProfitINR: number;
  dailyThetaGainINR: number;
  thetaDecayGainPerDayINR: number;
  recommendedHoldingTime: string;
  marginUtilizationWarning: string;
}

/**
 * Calculates risk parameters and margin requirements for Option Selling / Writing (Short CE/PE)
 */
export function calculateOptionSellingParameters(
  symbolOrEntry: string | number,
  entryPremiumOrQty: number,
  quantityOrLot: number = 65,
  lotSizeOrTheta: number = 65,
  dailyTheta: number = 14.5
): OptionSellingDetails {
  let symbol = 'SPY';
  let entryPremium = 100;
  let quantity = 65;
  let lotSize = 65;
  let theta = 14.5;

  if (typeof symbolOrEntry === 'string') {
    symbol = symbolOrEntry;
    entryPremium = entryPremiumOrQty;
    quantity = quantityOrLot;
    lotSize = lotSizeOrTheta;
    theta = dailyTheta;
  } else {
    // Called with (entryPremium, quantity, ... )
    entryPremium = symbolOrEntry;
    quantity = entryPremiumOrQty;
    lotSize = typeof quantityOrLot === 'number' ? quantityOrLot : 65;
    theta = typeof lotSizeOrTheta === 'number' ? lotSizeOrTheta : 14.5;
  }

  const isSpy = symbol.includes('SPY');
  const isQqq = symbol.includes('QQQ');
  const isIwm = symbol.includes('IWM');
  
  // Reg T approx per short contract: $2,000 + 20% * underlying notional minus OTM.
  // Simplified flat estimate per underlying (underlying price * 100 * 0.20 + buffer).
  let nakedMarginPerLot = 4000;
  if (isSpy) nakedMarginPerLot = 4200; // ~$580*100*0.20 + $2k buffer
  else if (isQqq) nakedMarginPerLot = 3800; // ~$510*100*0.20 + $2k
  else if (isIwm) nakedMarginPerLot = 2600; // ~$220*100*0.20 + $2k

  const lots = Math.max(1, Math.round(quantity / (lotSize || 100)));
  const requiredMarginINR = Math.round(nakedMarginPerLot * lots);
  const hedgedMarginINR = Math.round(requiredMarginINR * 0.30);

  const premiumReceivedINR = +(entryPremium * quantity).toFixed(2);
  const stopLossPrice = +(entryPremium * 1.25).toFixed(2); // 25% stop on premium
  const stopLossINR = +((stopLossPrice - entryPremium) * quantity).toFixed(2);
  
  const targetPrice = +(entryPremium * 0.20).toFixed(2); // Capture 80% premium decay
  const targetProfitINR = +((entryPremium - targetPrice) * quantity).toFixed(2);
  const dailyThetaGainINR = +(Math.abs(theta) * lots * US_OPTION_LOT_SIZE).toFixed(2);

  return {
    symbol,
    entryPremium,
    quantity,
    lotSize,
    requiredMarginINR,
    hedgedMarginINR,
    estimatedMarginNakedINR: requiredMarginINR,
    estimatedMarginHedgedINR: hedgedMarginINR,
    maxProfitINR: premiumReceivedINR,
    maxProfitCreditINR: premiumReceivedINR,
    maxProfitPct: 80.0,
    stopLossPrice,
    stopLossINR,
    targetPrice,
    targetDecayPrice: targetPrice,
    targetProfitINR,
    dailyThetaGainINR,
    thetaDecayGainPerDayINR: dailyThetaGainINR,
    recommendedHoldingTime: 'Intraday (Exit by 15:55 ET)',
    marginUtilizationWarning: `Option selling requires approx $${(requiredMarginINR).toLocaleString()} Reg T margin ($${hedgedMarginINR.toLocaleString()} with hedge). Paper trading has no margin limit.`
  };
}

export interface DualStranglePair {
  underlying: string;
  callContract: {
    symbol: string;
    strike: number;
    optionType: 'CE';
    entryPrice: number;
    targetPrice: number;
    stopLossPrice: number;
    delta: number;
  };
  putContract: {
    symbol: string;
    strike: number;
    optionType: 'PE';
    entryPrice: number;
    targetPrice: number;
    stopLossPrice: number;
    delta: number;
  };
  combinedPremium: number;
  netTargetGainPct: number; // 2% - 5%+ target on capital
  expectedBreakoutMove: string;
  strategyDescription: string;
}

/**
 * Generates an automated Dual Strangle / Straddle Pair (CE + PE)
 * Designed to capture rapid 2% to 5%+ returns when the underlying index breaks out explosively in either direction!
 */
export function generateDualStranglePair(
  underlying: string = 'SPY',
  spotPrice: number = 24800,
  quotes: Record<string, any> = {}
): DualStranglePair {
  const norm = underlying.toUpperCase().trim();
  const { atmStrike, stepSize } = calculateDynamicAtmStrike(norm, spotPrice);
  const expiry = getNearestWeeklyExpiry(norm);

  const callSymbol = buildOptionTradingSymbol(norm, atmStrike, 'CE', expiry);
  const putSymbol = buildOptionTradingSymbol(norm, atmStrike, 'PE', expiry);

  // Exact quotes only. A zero value means unavailable and must never become an
  // executable price; demo estimates belong in analytics-only components.
  const callQ = quotes[callSymbol] || quotes[`NFO:${callSymbol}`];
  const putQ = quotes[putSymbol] || quotes[`NFO:${putSymbol}`];

  const callLtp = Number(callQ?.lastPrice) > 0 ? Number(callQ.lastPrice) : 0;
  const putLtp = Number(putQ?.lastPrice) > 0 ? Number(putQ.lastPrice) : 0;
  const combinedPremium = +(callLtp + putLtp).toFixed(2);

  // For a dual trade breakout:
  // Leg A target: +45% | stop: -20%
  // Leg B target: +45% | stop: -20%
  // When market makes a directional run (e.g. 80 pts), winning leg doubles (+100%), losing leg hits -20% SL => Net +40% gain!
  return {
    underlying: norm,
    callContract: {
      symbol: callSymbol,
      strike: atmStrike,
      optionType: 'CE',
      entryPrice: callLtp,
      targetPrice: +(callLtp * 1.45).toFixed(2),
      stopLossPrice: +(callLtp * 0.80).toFixed(2),
      delta: 0.52
    },
    putContract: {
      symbol: putSymbol,
      strike: atmStrike,
      optionType: 'PE',
      entryPrice: putLtp,
      targetPrice: +(putLtp * 1.45).toFixed(2),
      stopLossPrice: +(putLtp * 0.80).toFixed(2),
      delta: -0.48
    },
    combinedPremium,
    netTargetGainPct: 3.5, // 3.5% average target return
    expectedBreakoutMove: 'Dual-Directional Volatility Breakout (CE + PE)',
    strategyDescription: `Simultaneously enters ${callSymbol} (Call) & ${putSymbol} (Put). If the market rallies or dumps, the winning leg expands exponentially while the losing leg is strictly capped by Stop Loss, capturing a clean 2% to 5%+ net gain.`
  };
}

/**
 * VIX-Adaptive Strike Delta Selection Matrix
 */
export function selectVixAdaptiveDeltaStrike(
  vix: number = 14.5,
  spotPrice: number = 24800,
  stepSize: number = 50,
  direction: 'BUY' | 'SELL' = 'BUY'
): { targetDelta: number; strikeOffsetSteps: number; strikeSelectionMode: 'DEEP_ITM' | 'ATM' | 'SLIGHT_OTM'; rationale: string } {
  if (vix < 13.0) {
    // Low Volatility: Use ITM (High Delta 0.65-0.75) for maximum intrinsic movement
    return {
      targetDelta: 0.70,
      strikeOffsetSteps: direction === 'BUY' ? -2 : 2,
      strikeSelectionMode: 'DEEP_ITM',
      rationale: `Low VIX (${vix.toFixed(1)}): Selected ITM options (Delta ~0.70) to maximize intrinsic spot translation and reduce theta decay drag.`
    };
  } else if (vix <= 17.5) {
    // Normal Volatility: ATM (Delta 0.50) is optimal
    return {
      targetDelta: 0.50,
      strikeOffsetSteps: 0,
      strikeSelectionMode: 'ATM',
      rationale: `Normal VIX (${vix.toFixed(1)}): Selected ATM strike (Delta ~0.50) for balanced gamma acceleration and tight bid-ask spreads.`
    };
  } else {
    // High Volatility: Slight OTM/ATM (Delta 0.40) to limit high premium cost
    return {
      targetDelta: 0.40,
      strikeOffsetSteps: direction === 'BUY' ? 1 : -1,
      strikeSelectionMode: 'SLIGHT_OTM',
      rationale: `High VIX (${vix.toFixed(1)}): Selected slight OTM strike (Delta ~0.40) to protect against severe IV crush after momentum moves.`
    };
  }
}
