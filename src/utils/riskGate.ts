// src/utils/riskGate.ts
// Independent Pre-Trade Risk & Execution Gate Engine
// Strictly enforces institutional separation between Signal Generation and Risk/Execution
// Integrates Market Calendar, Depth Absorption, OI Liquidity, DTE Regimes, and Master Lot Sizing.

import {
  LiveTradeSignal,
  PreTradeValidationResult,
  MarketSessionState,
  ActivePosition,
  RejectionCode
} from '../types';
import { evaluateMarketCalendar } from './marketCalendar';
import { evaluateDteRegime, calculatePortfolioGreeks, calculateVolatilityAdjustedStop } from './optionEngine';
import { ABSOLUTE_MAX_BID_ASK_SPREAD_PCT, LIVE_DAILY_LOSS_LIMIT_PCT } from '../config/riskPolicy';

/**
 * Dynamic Liquidity Calibration:
 * Adjusts volume, OI, and spread limits dynamically based on:
 * - Underlying (SPY/QQQ have deep liquidity; stock options require calibrated floors)
 * - Expiry Day / DTE (Expiry day has massive volume surge; far DTE has lower OI)
 * - Premium Range (Ultra-cheap OTM < $30 has wider % spread; high premium > $300 has tighter % spread)
 * - Time of Day (Opening 09:15-09:30 has wider spreads; peak 10:00-14:30 is tighter)
 */
export function getCalibratedLiquidityThresholds(params: {
  underlying: string;
  isOption: boolean;
  entryPrice: number;
  timeBucket?: string;
  dte?: number;
}): {
  minVolume: number;
  minOI: number;
  maxSpreadPct: number;
} {
  const { underlying, isOption, entryPrice, timeBucket, dte = 3 } = params;
  if (!isOption) {
    return { minVolume: 50000, minOI: 0, maxSpreadPct: 0.35 };
  }

  const normUnderlying = (underlying || '').toUpperCase();
  const isMajorIndex = normUnderlying.includes('SPY') || normUnderlying.includes('QQQ') || normUnderlying.includes('IWM');

  // Baseline thresholds
  let minVolume = isMajorIndex ? 5000 : 1500;
  let minOI = isMajorIndex ? 25000 : 8000;
  let maxSpreadPct = 1.25;

  // 1. Expiry Day adjustment: Expiry day requires higher active volume
  if (dte <= 0.5) {
    minVolume = isMajorIndex ? 15000 : 4000;
    minOI = isMajorIndex ? 50000 : 15000;
  } else if (dte > 5) {
    // Monthly / Far weekly has naturally lower volume
    minVolume = isMajorIndex ? 2000 : 800;
    minOI = isMajorIndex ? 10000 : 4000;
  }

  // 2. Premium Range adjustment
  if (entryPrice < 35) {
    // Low premium options (< $35): 1-tick ($0.05) bid-ask represents larger % spread
    maxSpreadPct = 2.50;
  } else if (entryPrice > 250) {
    // Deep ITM / high premium options: tight spread required
    maxSpreadPct = 0.85;
  }

  // 3. Time of Day adjustment
  if (timeBucket === 'OPENING_DISCOVERY' || timeBucket === 'PRE_OPEN') {
    maxSpreadPct = Math.max(maxSpreadPct, 1.80);
  }

  return { minVolume, minOI, maxSpreadPct };
}

/**
 * Calculates transaction costs for US or Indian markets
 * US: SEC/FINRA/TAF/OCC (Alpaca $0 commission)
 * India: STT, Exchange, GST, SEBI, Stamp Duty
 */
export function calculateTransactionCosts(
  entryPrice: number,
  exitPrice: number,
  quantity: number,
  segment: 'OPTION' | 'FUTURE' | 'EQUITY_INTRADAY' = 'OPTION',
  exchange: string = 'OPRA'
): {
  brokerageUSD: number;
  secFeeUSD: number;
  tafFeeUSD: number;
  occFeeUSD: number;
  exchangeFeeUSD: number;
  totalCostUSD: number;
  // Legacy INR fields for backwards compatibility
  brokerageINR?: number;
  sttINR?: number;
  exchangeFeeINR?: number;
  gstINR?: number;
  sebiFeeINR?: number;
  stampDutyINR?: number;
  totalCostINR?: number;
} {
  const buyTurnover = Math.max(0, entryPrice * quantity);
  const sellTurnover = Math.max(0, exitPrice * quantity);
  const totalTurnover = buyTurnover + sellTurnover;

  // Current Zerodha schedule: options are flat $20/order; intraday equity
  // and futures are 0.03% or $20/order, whichever is lower.
  const brokerageForSide = (turnover: number) => Math.min(20, turnover * 0.0003);
  const brokerageINR = segment === 'OPTION'
    ? 40
    : +(brokerageForSide(buyTurnover) + brokerageForSide(sellTurnover)).toFixed(2);

  // US market: no STT/GST/stamp; SEC/FINRA/TAF/OCC instead (Alpaca $0 commission)
  const US_EXCHANGES = ['NASDAQ','NYSE','NYSE_ARCA','CBOE','AMEX','OPRA','IEX','SIP'];
  const isUS = US_EXCHANGES.includes(exchange);
  if (isUS) {
    const secRate = 0.0000278;
    const tafPerUnit = 0.000166;
    const occPerContract = 0.20;
    const secFeeUSD = +(sellTurnover * secRate).toFixed(4);
    const tafFeeUSD = +(quantity * tafPerUnit).toFixed(4);
    const occFeeUSD = segment === 'OPTION' ? +(Math.ceil(quantity / 100) * occPerContract).toFixed(2) : 0;
    const exchangeFeeUSD = 0;
    const brokerageUSD = 0; // Alpaca $0 commission
    const totalCostUSD = +(brokerageUSD + secFeeUSD + tafFeeUSD + occFeeUSD + exchangeFeeUSD).toFixed(4);

    // Also compute INR equivalents for backwards compatibility
    const USD_PER_INR = 1 / 83;
    const brokerageINR = 0;
    const sttINR = +((secFeeUSD + tafFeeUSD) / USD_PER_INR).toFixed(2);
    const exchangeFeeINR = +(occFeeUSD / USD_PER_INR).toFixed(2);
    const gstINR = 0;
    const sebiFeeINR = 0;
    const stampDutyINR = 0;
    const totalCostINR = +((secFeeUSD + tafFeeUSD + occFeeUSD) / USD_PER_INR).toFixed(2);

    return {
      brokerageUSD, secFeeUSD, tafFeeUSD, occFeeUSD, exchangeFeeUSD, totalCostUSD,
      brokerageINR, sttINR, exchangeFeeINR, gstINR, sebiFeeINR, stampDutyINR, totalCostINR
    };
  }

  // Rates effective from 1 April 2026 (India).
  const sttRate = segment === 'OPTION' ? 0.0015 : segment === 'FUTURE' ? 0.0005 : 0.00025;
  const sttINR = +(sellTurnover * sttRate).toFixed(2);

  const exchangeRate = segment === 'OPTION'
    ? (exchange === 'BSE' ? 0.000325 : 0.0003553)
    : segment === 'FUTURE'
      ? (exchange === 'BSE' ? 0 : 0.0000183)
      : (exchange === 'BSE' ? 0.0000375 : 0.0000307);
  const exchangeFeeINR = +(totalTurnover * exchangeRate).toFixed(2);

  const sebiFeeINR = +(totalTurnover * 0.000001).toFixed(2);
  const gstINR = +((brokerageINR + exchangeFeeINR + sebiFeeINR) * 0.18).toFixed(2);

  const stampRate = segment === 'FUTURE' ? 0.00002 : 0.00003;
  const stampDutyINR = +(buyTurnover * stampRate).toFixed(2);

  const totalCostINR = +(brokerageINR + sttINR + exchangeFeeINR + gstINR + sebiFeeINR + stampDutyINR).toFixed(2);

  // Also compute USD equivalents for US display
  const USD_PER_INR = 1 / 83;
  const brokerageUSD = +(brokerageINR * USD_PER_INR).toFixed(4);
  const secFeeUSD = +(sttINR * USD_PER_INR).toFixed(4);
  const tafFeeUSD = 0;
  const occFeeUSD = 0;
  const exchangeFeeUSD = +(exchangeFeeINR * USD_PER_INR).toFixed(4);
  const totalCostUSD = +(totalCostINR * USD_PER_INR).toFixed(4);

  return {
    brokerageUSD, secFeeUSD, tafFeeUSD, occFeeUSD, exchangeFeeUSD, totalCostUSD,
    brokerageINR, sttINR, exchangeFeeINR, gstINR, sebiFeeINR, stampDutyINR, totalCostINR
  };
}

// Backwards compatibility alias
export const calculateIndianFnoTransactionCosts = calculateTransactionCosts;

/**
 * Fractional Kelly Criterion Optimal Fraction & Sizing Engine
 * Formula: f* = (p * b - (1 - p)) / b
 * where:
 *   p = Calibrated Win Probability (e.g. 0.62)
 *   b = Reward-to-Risk Ratio (Target INR / Risk INR)
 * Half-Kelly (f* / 2) is applied to ensure institutional survival and eliminate gambler's ruin.
 */
export function calculateKellyOptimalFraction(
  winProbabilityPct: number = 60,
  entryPrice: number,
  targetPrice: number,
  stopLossPrice: number
): {
  fullKellyFraction: number;
  halfKellyFraction: number;
  rewardToRiskRatio: number;
  expectedEdgePct: number;
} {
  const p = Math.min(0.85, Math.max(0.35, winProbabilityPct / 100));
  const q = 1 - p;

  const rewardPerUnit = Math.max(0.1, Math.abs(targetPrice - entryPrice));
  const riskPerUnit = Math.max(0.1, Math.abs(entryPrice - stopLossPrice));
  const b = +(rewardPerUnit / riskPerUnit).toFixed(2); // Win/Loss Ratio

  // Full Kelly formula: (p * b - q) / b
  const rawKelly = (p * b - q) / Math.max(0.01, b);
  const fullKellyFraction = Math.max(0, +rawKelly.toFixed(4));
  // Institutional Half-Kelly safety safeguard
  const halfKellyFraction = Math.max(0, +(fullKellyFraction * 0.5).toFixed(4));
  const expectedEdgePct = +((p * b - q) * 100).toFixed(1);

  return {
    fullKellyFraction,
    halfKellyFraction,
    rewardToRiskRatio: b,
    expectedEdgePct
  };
}

/**
 * Calculates risk-based position sizing based on account equity, stop loss distance,
 * instrument master lot size, maximum premium-at-risk caps, and Fractional Kelly Criterion.
 * LOT SIZE IS DERIVED EXCLUSIVELY FROM THE INSTRUMENT MASTER (Never signal quantity).
 */
export function calculateRiskBasedQuantity(
  accountEquity: number,
  entryPrice: number,
  stopLossPrice: number,
  instrumentMasterLotSize: number,
  riskPct: number = 0.20, // Strict Validation Tier: 0.10% - 0.25% default
  maxPremiumAtRiskINR?: number,
  currentAccountDrawdownPct: number = 0,
  targetPrice?: number,
  winProbabilityPct: number = 62
): {
  quantity: number;
  lotCount: number;
  riskBudgetINR: number;
  riskPerLotINR: number;
  totalPremiumINR: number;
  cappedByMaxPremium: boolean;
  isDrawdownStepdownApplied: boolean;
  kellyFraction: number;
  rewardToRiskRatio: number;
} {
  const safeEquity = Math.max(10000, accountEquity || 100000);
  const target = targetPrice && targetPrice > 0 ? targetPrice : entryPrice + Math.abs(entryPrice - stopLossPrice) * 1.8;

  // Compute Kelly Criterion
  const kelly = calculateKellyOptimalFraction(winProbabilityPct, entryPrice, target, stopLossPrice);
  
  // Stepdown rule: If account is in drawdown > 1.0%, cut risk budget in half
  const isDrawdownStepdownApplied = currentAccountDrawdownPct >= 1.0;
  const effectiveRiskPct = isDrawdownStepdownApplied ? +(riskPct * 0.5).toFixed(4) : riskPct;

  const riskBudgetINR = +(safeEquity * (effectiveRiskPct / 100)).toFixed(2);
  const priceDistance = Number.isFinite(stopLossPrice) && Number.isFinite(entryPrice)
    ? Math.max(0.20, Math.abs(entryPrice - stopLossPrice))
    : Math.max(0.20, Math.abs(entryPrice * 0.01));
  const validLotSize = Math.max(1, instrumentMasterLotSize || 1);

  const riskPerLotINR = +(priceDistance * validLotSize).toFixed(2);
  // Hard risk ceiling: the number of lots the risk budget can actually fund.
  const baseLots = Math.floor(riskBudgetINR / Math.max(1, riskPerLotINR));

  // Apply Kelly sizing scaling factor to lot count
  const kellyMultiplier = kelly.halfKellyFraction > 0 ? Math.min(2.0, Math.max(0.5, kelly.halfKellyFraction * 4.0)) : 1.0;
  const scaledLots = Math.round(baseLots * (targetPrice ? kellyMultiplier : 1.0));
  // Fail-closed: Kelly may only reduce exposure within the risk-budget ceiling. It must
  // never force a lot the budget cannot fund — zero affordable lots means NO TRADE.
  let lotCount = Math.max(0, Math.min(baseLots, scaledLots));

  // Cap with Maximum Premium at Risk (e.g. 8% of equity or max $15,000)
  const effectiveMaxPremium = maxPremiumAtRiskINR || Math.min(15000, safeEquity * 0.08);
  let totalPremiumINR = lotCount * validLotSize * entryPrice;
  let cappedByMaxPremium = false;

  while (lotCount > 1 && totalPremiumINR > effectiveMaxPremium) {
    lotCount -= 1;
    totalPremiumINR = lotCount * validLotSize * entryPrice;
    cappedByMaxPremium = true;
  }

  const quantity = lotCount * validLotSize;

  return {
    quantity,
    lotCount,
    riskBudgetINR,
    riskPerLotINR,
    totalPremiumINR: +(totalPremiumINR).toFixed(2),
    cappedByMaxPremium,
    isDrawdownStepdownApplied,
    kellyFraction: kelly.halfKellyFraction,
    rewardToRiskRatio: kelly.rewardToRiskRatio
  };
}

export interface RiskGateValidationParams {
  signal: LiveTradeSignal;
  resolvedInstrumentLotSize: number; // Strictly derived from instrument master
  liveQuote?: any;
  liveLtp?: number;
  activePositions?: ActivePosition[];
  accountEquity?: number;
  dailyRealizedPnlINR?: number;
  consecutiveLossCount?: number;
  isServerKillSwitchActive?: boolean;
  maxPortfolioDirectionalLimit?: number; // max 3 concurrent correlated positions
  staleThresholdMs?: number; // default 3000ms
  slippageTolerancePct?: number; // default 1.5%
  overrideTime?: Date;
  tradingMode?: 'LIVE' | 'SHADOW';
  currentAccountDrawdownPct?: number;
}

/**
 * Institutional Pre-Trade Risk & Execution Gate
 * Evaluates session calendar, opening filters, EOD cutoffs, freshness,
 * depth absorption, OI/volume liquidity, spread, slippage, IV sanity, and sizing.
 * In SHADOW mode, execution and timing restrictions are relaxed to foster quant learning.
 */
export function evaluatePreTradeRiskGate(params: RiskGateValidationParams): PreTradeValidationResult {
  const nowMs = Date.now();
  const {
    signal,
    resolvedInstrumentLotSize,
    liveQuote,
    liveLtp = signal.currentLtp || signal.entryPrice,
    activePositions = [],
    accountEquity = 100000,
    dailyRealizedPnlINR = 0,
    consecutiveLossCount = 0,
    isServerKillSwitchActive = false,
    maxPortfolioDirectionalLimit = 3,
    staleThresholdMs = 3000,
    slippageTolerancePct = 1.5,
    overrideTime,
    tradingMode = 'LIVE',
    currentAccountDrawdownPct = 0
  } = params;

  // Strict Fail-Closed Rule: Any missing or non-SHADOW mode defaults to LIVE institutional risk checks
  const isLive = tradingMode !== 'SHADOW';

  // 1. Server-Side Kill Switch Check
  if (isServerKillSwitchActive) {
    return {
      approved: false,
      rejectionCode: 'SERVER_KILL_SWITCH_ACTIVE',
      reason: 'Emergency server kill switch active. All automated & manual order routing blocked.',
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 2. Official Indian Market Calendar & Trading Session Gate (Requirement 1: Removed restriction for shadow learning)
  const calendarStatus = evaluateMarketCalendar(overrideTime);
  if (isLive && !calendarStatus.isOpen) {
    return {
      approved: false,
      rejectionCode: calendarStatus.isHoliday ? 'HOLIDAY_CLOSED' : 'MARKET_SESSION_CLOSED',
      reason: calendarStatus.reason,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 3. Opening Volatility Discovery Gate (09:15 - 09:25 IST) - Live only (Requirement 1: Removed for shadow)
  if (isLive && calendarStatus.isOpeningFilterActive) {
    // If signal confluence score is not exceptionally high (e.g. >= 90), block early entry
    if ((signal.goldenGateScore || 0) < 90) {
      return {
        approved: false,
        rejectionCode: 'OPENING_VOLATILITY_FILTER',
        reason: 'Opening Volatility Filter (09:15 - 09:25 IST): Early morning market structure establishing. Live entry restricted.',
        goldenGateScore: signal.goldenGateScore,
        attribution: signal.strategyAttribution,
        timestampMs: nowMs
      };
    }
  }

  // 4. End-of-Day Intraday Entry Cutoff Gate (14:45+ IST) - Live only (Requirement 1: Removed for shadow)
  if (isLive && calendarStatus.isEodCutoffActive) {
    return {
      approved: false,
      rejectionCode: 'EOD_ENTRY_CUTOFF',
      reason: 'EOD Entry Cutoff Active (14:45 - 15:55 ET): No new intraday MIS positions allowed to avoid overnight carry risks.',
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 5. Daily Loss Limit Gate (-0.8% of Account Equity) - Live only (Requirement 4: Removed for shadow)
  const maxDailyLossAllowed = -(accountEquity * (LIVE_DAILY_LOSS_LIMIT_PCT / 100));
  if (isLive && dailyRealizedPnlINR <= maxDailyLossAllowed) {
    return {
      approved: false,
      rejectionCode: 'DAILY_LOSS_LIMIT_BREACHED',
      reason: `Daily loss limit reached ($${dailyRealizedPnlINR.toFixed(2)} / Limit: $${maxDailyLossAllowed.toFixed(2)} [${LIVE_DAILY_LOSS_LIMIT_PCT}% max daily risk]). Circuit breaker tripped.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 6. Consecutive Loss Cooldown Gate (3 Consecutive Losses) - Live only (Requirement 4: Removed for shadow)
  if (isLive && consecutiveLossCount >= 3) {
    return {
      approved: false,
      rejectionCode: 'CONSECUTIVE_LOSSES_COOLDOWN',
      reason: `3 consecutive losing trades detected. Execution paused for risk discipline cooldown.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 7. Live Data Freshness Gate (Requirement 5: Kept strictly for Live, relaxed for Shadow)
  const quoteTimestamp = liveQuote?.timestampMs || signal.dataTimestampMs || 0;
  const quoteAgeMs = nowMs - quoteTimestamp;
  if (isLive && (signal.source !== 'ALPACA_LIVE' || quoteAgeMs > staleThresholdMs)) {
    return {
      approved: false,
      rejectionCode: 'STALE_DATA',
      reason: `Market feed is stale (Quote age: ${quoteAgeMs > 60000 ? Math.round(quoteAgeMs / 1000) + 's' : quoteAgeMs + 'ms'} > ${staleThresholdMs}ms threshold). Live data required.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 8. Final LTP Price Slippage Recheck (Requirement 5: Live only)
  const priceDiscrepancyPct = Math.abs(signal.entryPrice - liveLtp) / Math.max(0.1, liveLtp) * 100;
  if (isLive && priceDiscrepancyPct > slippageTolerancePct) {
    return {
      approved: false,
      rejectionCode: 'PRICE_SLIPPED',
      reason: `Live price slipped by ${priceDiscrepancyPct.toFixed(2)}% (Signal Entry: $${signal.entryPrice}, Live LTP: $${liveLtp}). Recalibration required.`,
      validatedPrice: liveLtp,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 9. Bid/Ask Spread & Market Depth Hard Gate (Strict for Live & Auto-Execution)
  const hasBuyDepth = Boolean(liveQuote?.depth?.buy && liveQuote.depth.buy.length > 0 && liveQuote.depth.buy[0]?.price > 0 && liveQuote.depth.buy[0]?.quantity > 0);
  const hasSellDepth = Boolean(liveQuote?.depth?.sell && liveQuote.depth.sell.length > 0 && liveQuote.depth.sell[0]?.price > 0 && liveQuote.depth.sell[0]?.quantity > 0);

  // Require real two-sided depth for order validation (both live and auto-shadow)
  if (!hasBuyDepth || !hasSellDepth) {
    return {
      approved: false,
      rejectionCode: 'INSUFFICIENT_MARKET_DEPTH',
      reason: `Hard Liquidity Gate: Missing verified two-sided order book depth (${!hasBuyDepth ? 'No Bids' : ''} ${!hasSellDepth ? 'No Asks' : ''}). Execution blocked.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  const isOption = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT';
  const calibratedThresholds = getCalibratedLiquidityThresholds({
    underlying: signal.underlyingSymbol || signal.symbol,
    isOption,
    entryPrice: liveLtp,
    timeBucket: calendarStatus.timeOfDayBucket,
    dte: (signal.timeToExpiryYears || 0) * 365
  });

  const topBid = liveQuote?.depth?.buy?.[0]?.price || 0;
  const topAsk = liveQuote?.depth?.sell?.[0]?.price || 0;
  const midPrice = (topBid + topAsk) / 2;
  const spreadPct = midPrice > 0 ? ((topAsk - topBid) / midPrice) * 100 : 0;
  const effectiveMaxSpreadPct = Math.min(calibratedThresholds.maxSpreadPct, ABSOLUTE_MAX_BID_ASK_SPREAD_PCT);
  if (topBid <= 0 || topAsk <= 0 || spreadPct > effectiveMaxSpreadPct) {
    return {
      approved: false,
      rejectionCode: 'HARD_LIQUIDITY_GATE',
      reason: `Hard Liquidity Gate: Excessive or unverified bid/ask spread of ${spreadPct.toFixed(2)}% (Top Bid: $${topBid}, Top Ask: $${topAsk} > ${effectiveMaxSpreadPct.toFixed(2)}% effective limit). Execution blocked to prevent slippage penalty.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // Executable-side depth check: For a BUY order, sell/ask depth determines availability; for SELL, buy/bid depth matters.
  const targetQuantity = resolvedInstrumentLotSize;
  const executableDepth = signal.direction === 'BUY'
    ? (liveQuote?.depth?.sell ? liveQuote.depth.sell.reduce((acc: number, s: any) => acc + (s?.quantity || 0), 0) : 0)
    : (liveQuote?.depth?.buy ? liveQuote.depth.buy.reduce((acc: number, b: any) => acc + (b?.quantity || 0), 0) : 0);

  if (executableDepth < targetQuantity) {
    return {
      approved: false,
      rejectionCode: 'INSUFFICIENT_MARKET_DEPTH',
      reason: `Hard Liquidity Gate: Insufficient ${signal.direction === 'BUY' ? 'Ask/Sell' : 'Bid/Buy'} depth (${executableDepth} units available vs required ${targetQuantity} units).`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 10. Volume & Open Interest Liquidity Threshold (Fail closed on missing/zero values)
  const volume = typeof liveQuote?.volume === 'number' ? liveQuote.volume : 0;
  const oi = typeof liveQuote?.oi === 'number' ? liveQuote.oi : 0;

  if (isOption && (volume <= 0 || oi <= 0 || volume < calibratedThresholds.minVolume || oi < calibratedThresholds.minOI)) {
    return {
      approved: false,
      rejectionCode: 'LOW_OI_VOLUME_LIQUIDITY',
      reason: `Hard Liquidity Gate: Contract liquidity insufficient (Volume: ${volume || 'MISSING/ZERO'} < ${calibratedThresholds.minVolume.toLocaleString()}, OI: ${oi || 'MISSING/ZERO'} < ${calibratedThresholds.minOI.toLocaleString()}). Institutional threshold not met.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 11. IV Sanity Filter (Block Buying Ultra-Inflated IV > 45%)
  if (isOption && signal.actualIV && signal.actualIV > 45) {
    return {
      approved: false,
      rejectionCode: 'IV_INFLATION_SANITY',
      reason: `IV Inflation Sanity: Implied Volatility (${signal.actualIV.toFixed(1)}%) is excessively inflated. Buying here carries severe IV crush risk.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 12. Market Regime Check (Block Directional Option Buying in Choppy Sideways)
  if (signal.marketRegime === 'CHOPPY_SIDEWAYS' && isOption) {
    return {
      approved: false,
      rejectionCode: 'CHOPPY_REGIME_OPTION_BUY_BLOCKED',
      reason: `Market regime is CHOPPY_SIDEWAYS. Directional option buying blocked to protect capital against Theta decay.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 13. Portfolio Correlation & Max Directional Exposure Gate
  const openPositions = activePositions.filter(p => p.status === 'OPEN');
  const isBullishSignal = signal.direction === 'BUY' && (signal.optionStyle === 'CALL' || signal.optionStyle === 'EQUITY');
  const isBearishSignal = signal.direction === 'BUY' && signal.optionStyle === 'PUT';

  let concurrentDirectionalCount = 0;
  for (const pos of openPositions) {
    const isPosBullish = (pos.tradingsymbol.includes('CE') || (!pos.tradingsymbol.includes('PE') && pos.direction === 'BUY'));
    const isPosBearish = pos.tradingsymbol.includes('PE');
    if (isBullishSignal && isPosBullish) concurrentDirectionalCount++;
    if (isBearishSignal && isPosBearish) concurrentDirectionalCount++;
  }

  if (concurrentDirectionalCount >= maxPortfolioDirectionalLimit) {
    return {
      approved: false,
      rejectionCode: 'MAX_PORTFOLIO_CORRELATION',
      reason: `Maximum correlated directional exposure reached (${concurrentDirectionalCount}/${maxPortfolioDirectionalLimit} concurrent positions in same market direction).`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  // 14. Calculate Risk-Adjusted Sizing STRICTLY FROM INSTRUMENT MASTER LOT SIZE
  // Dynamic Regime-Dependent Sizing: High Volatility/Chop scales down to 0.10%, Clean Trending scales to standard 0.20%
  const lotSize = Math.max(1, resolvedInstrumentLotSize || 1);
  let effectiveRiskPct = 0.20; // baseline 0.20%
  if (signal.marketRegime === 'HIGH_VOLATILITY' || signal.marketRegime === 'CHOPPY_SIDEWAYS') {
    effectiveRiskPct = 0.10; // 50% size reduction during elevated uncertainty
  } else if (signal.marketRegime === 'BULLISH_TREND' || signal.marketRegime === 'BEARISH_TREND') {
    effectiveRiskPct = (signal.goldenGateScore || 0) >= 85 ? 0.25 : 0.20; // Full sizing only in high-conviction trend
  }

  const sizing = calculateRiskBasedQuantity(
    accountEquity,
    liveLtp,
    signal.stopLossPrice,
    lotSize,
    effectiveRiskPct,
    undefined,
    currentAccountDrawdownPct,
    signal.targetPrice,
    signal.winProbabilityPct || 62
  );

  // Fail-closed sizing: if the risk budget cannot fund a single lot, there is NO TRADE.
  if (sizing.quantity <= 0) {
    return {
      approved: false,
      rejectionCode: 'INSUFFICIENT_RISK_BUDGET',
      reason: `Risk budget $${sizing.riskBudgetINR.toFixed(2)} cannot fund one ${lotSize}-unit lot ($${sizing.riskPerLotINR.toFixed(2)} risk/lot). NO TRADE.`,
      goldenGateScore: signal.goldenGateScore,
      attribution: signal.strategyAttribution,
      timestampMs: nowMs
    };
  }

  return {
    approved: true,
    validatedPrice: liveLtp,
    riskAdjustedQuantity: sizing.quantity,
    riskBudgetINR: sizing.riskBudgetINR,
    goldenGateScore: signal.goldenGateScore,
    attribution: signal.strategyAttribution,
    timestampMs: nowMs
  };
}
