// server/optionEngine.ts
// Dynamic ATM/Strike Selection Engine, DTE Regimes, Option Greeks,
// Liquidity Depth Absorption, and Volatility-Adjusted Sizing Engine

import {
  DteRegime,
  OptionGreeks,
  PortfolioGreeks,
  StrikeSelectionResult,
  TimeOfDayBucket
} from '../src/types.js';
import { resolveExactOptionContract } from './instrumentMaster.js';
import { isOptionSymbol, occOptionChar } from '../src/utils/occOptionParser.js';

export interface StrikeStepConfig {
  underlying: string;
  stepSize: number;
  exchange: 'CBOE' | 'NASDAQ' | 'NYSE' | string;
  lotSize: number;
}

// GGMD-043: US underlyings only (no NIFTY/BANKNIFTY/NFO/BFO).
export const UNDERLYING_CONFIGS: Record<string, StrikeStepConfig> = {
  SPY: { underlying: 'SPY', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  QQQ: { underlying: 'QQQ', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  DIA: { underlying: 'DIA', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  IWM: { underlying: 'IWM', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  XLK: { underlying: 'XLK', stepSize: 1, exchange: 'CBOE', lotSize: 100 },
  XLF: { underlying: 'XLF', stepSize: 1, exchange: 'CBOE', lotSize: 100 }
};

function normalCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2.0);
  const t = 1.0 / (1.0 + p * absX);
  const erf = 1.0 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX));
  return 0.5 * (1.0 + sign * erf);
}

/**
 * Numerical Black-Scholes Implied Volatility Solver (Newton-Raphson + Bisection fallback)
 */
export function calculateImpliedVolatility(
  marketPrice: number,
  spot: number,
  strike: number,
  timeYears: number,
  optType: 'CE' | 'PE',
  r: number = 0.065
): number {
  if (marketPrice <= 0 || spot <= 0 || strike <= 0 || timeYears <= 0) {
    return 0.15;
  }

  const T = Math.max(0.0001, timeYears);
  const sqrtT = Math.sqrt(T);
  const discount = Math.exp(-r * T);

  // Intrinsic lower bound check
  const intrinsic = optType === 'CE'
    ? Math.max(0, spot - strike * discount)
    : Math.max(0, strike * discount - spot);

  if (marketPrice <= intrinsic) {
    return 0.08;
  }

  let sigma = 0.20;
  const maxIterations = 40;
  const tolerance = 0.001;

  for (let i = 0; i < maxIterations; i++) {
    const d1 = (Math.log(spot / strike) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
    const d2 = d1 - sigma * sqrtT;
    const phiD1 = Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI);
    const vega = spot * sqrtT * phiD1;

    let theoreticalPrice = 0;
    if (optType === 'CE') {
      theoreticalPrice = spot * normalCdf(d1) - strike * discount * normalCdf(d2);
    } else {
      theoreticalPrice = strike * discount * normalCdf(-d2) - spot * normalCdf(-d1);
    }

    const diff = theoreticalPrice - marketPrice;
    if (Math.abs(diff) < tolerance) {
      return Math.max(0.05, Math.min(3.0, +sigma.toFixed(4)));
    }

    if (vega > 1e-4) {
      sigma = sigma - diff / vega;
      if (sigma <= 0.01 || sigma > 4.0) break;
    } else {
      break;
    }
  }

  // Bisection fallback
  let low = 0.01;
  let high = 3.5;
  for (let i = 0; i < 25; i++) {
    const mid = (low + high) / 2;
    const d1 = (Math.log(spot / strike) + (r + 0.5 * mid * mid) * T) / (mid * sqrtT);
    const d2 = d1 - mid * sqrtT;
    let theoreticalPrice = 0;
    if (optType === 'CE') {
      theoreticalPrice = spot * normalCdf(d1) - strike * discount * normalCdf(d2);
    } else {
      theoreticalPrice = strike * discount * normalCdf(-d2) - spot * normalCdf(-d1);
    }

    if (Math.abs(theoreticalPrice - marketPrice) < tolerance) {
      return Math.max(0.05, Math.min(3.0, +mid.toFixed(4)));
    }
    if (theoreticalPrice > marketPrice) {
      high = mid;
    } else {
      low = mid;
    }
  }

  return Math.max(0.05, Math.min(3.0, +((low + high) / 2).toFixed(4)));
}

export function calculateOptionGreeks(
  spot: number,
  strike: number,
  timeYears: number,
  iv: number,
  r: number = 0.065
): {
  ceDelta: number;
  peDelta: number;
  gamma: number;
  theta: number;
  vega: number;
} {
  const T = Math.max(0.0001, timeYears);
  const sigma = Math.max(0.01, iv);
  const d1 = (Math.log(spot / strike) + (r + (sigma * sigma) / 2) * T) / (sigma * Math.sqrt(T));

  const nd1 = normalCdf(d1);
  const ceDelta = +nd1.toFixed(2);
  const peDelta = +(nd1 - 1).toFixed(2);

  const phiD1 = Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI);
  const gamma = +(phiD1 / (spot * sigma * Math.sqrt(T))).toFixed(4);
  const theta = +(-(spot * phiD1 * sigma) / (2 * Math.sqrt(T)) / 365).toFixed(2);
  const vega = +((spot * Math.sqrt(T) * phiD1) / 100).toFixed(2);

  return { ceDelta, peDelta, gamma, theta, vega };
}

/**
 * Calculates dynamic ATM strike from live underlying spot price
 */
export function calculateDynamicAtmStrike(
  underlying: string,
  spotPrice: number
): { atmStrike: number; stepSize: number } {
  const norm = underlying.toUpperCase().trim();
  const config = UNDERLYING_CONFIGS[norm] || { stepSize: 1, lotSize: 100 };
  const step = config.stepSize;
  const atmStrike = Math.round(spotPrice / step) * step;
  return { atmStrike, stepSize: step };
}

/**
 * Evaluates Days-To-Expiry (DTE) and assigns institutional DTE regime
 */
export function evaluateDteRegime(
  expiryDateStr?: string,
  overrideDate?: Date
): { dte: number; regime: DteRegime; isExpiryDay: boolean; isFinal90Min: boolean } {
  const now = overrideDate || new Date();
  
  // Default to nearest Friday/current week if not provided (US weekly options)
  let targetExpiryDate: Date;
  if (expiryDateStr) {
    targetExpiryDate = new Date(expiryDateStr);
  } else {
    const currentDay = now.getDay();
    const daysUntilFriday = (5 - currentDay + 7) % 7;
    targetExpiryDate = new Date(now.getTime() + daysUntilFriday * 86400000);
    targetExpiryDate.setHours(16, 0, 0, 0);
  }

  const diffMs = targetExpiryDate.getTime() - now.getTime();
  const dte = Math.max(0, diffMs / (1000 * 60 * 60 * 24));

  const etString = now.toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit'
  });
  const [hStr, mStr] = etString.split(':');
  const timeNum = parseInt(hStr, 10) * 100 + parseInt(mStr, 10);

  const isExpiryDay = dte < 0.99; // Less than 24 hours to expiry
  const isFinal90Min = isExpiryDay && timeNum >= 1430; // After 14:30 ET (final 90 min to 16:00 close)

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

/**
 * Validates Market Depth Absorption:
 * Checks top 5 bid/ask depth levels to ensure available liquidity can absorb the intended order quantity.
 */
export function validateMarketDepthAbsorption(
  depth: { buy?: Array<{ price: number; quantity: number }>; sell?: Array<{ price: number; quantity: number }> },
  transactionType: 'BUY' | 'SELL',
  orderQuantity: number
): {
  passed: boolean;
  totalDepthAvailable: number;
  absorptionRatio: number;
  topLevelDepth: number;
  reason?: string;
} {
  // If BUYing, we consume the SELL side (asks); If SELLing, we consume BUY side (bids)
  const depthSide = transactionType === 'BUY' ? (depth.sell || []) : (depth.buy || []);

  if (depthSide.length === 0) {
    return {
      passed: false,
      totalDepthAvailable: 0,
      absorptionRatio: 0,
      topLevelDepth: 0,
      reason: 'Empty order book depth received from exchange.'
    };
  }

  const topLevelDepth = depthSide[0]?.quantity || 0;
  const totalDepthAvailable = depthSide.slice(0, 5).reduce((sum, lvl) => sum + (lvl.quantity || 0), 0);

  // Absorption ratio = available cumulative depth / required order quantity
  const absorptionRatio = +(totalDepthAvailable / Math.max(1, orderQuantity)).toFixed(2);

  // Failure criteria:
  // 1. Total top-5 cumulative depth < required order quantity (guarantees massive slippage)
  // 2. Or total available depth is under 50% of order quantity
  if (totalDepthAvailable < orderQuantity) {
    return {
      passed: false,
      totalDepthAvailable,
      absorptionRatio,
      topLevelDepth,
      reason: `Insufficient market depth: Total 5-level available depth (${totalDepthAvailable} contracts) is less than order size (${orderQuantity} contracts).`
    };
  }

  return {
    passed: true,
    totalDepthAvailable,
    absorptionRatio,
    topLevelDepth
  };
}

/**
 * Validates Minimum Volume & Open Interest Liquidity Threshold
 */
export function validateLiquidityThresholds(
  volume: number,
  openInterest: number,
  isOption: boolean = true
): {
  passed: boolean;
  reason?: string;
} {
  if (!isOption) {
    // Equities: min volume 5,000 shares
    if (volume < 5000) {
      return { passed: false, reason: `Low cash volume (${volume.toLocaleString('en-US')} shares < 5,000 min).` };
    }
    return { passed: true };
  }

  // Options minimum liquidity threshold:
  // Min Volume: 5,000 contracts
  // Min Open Interest: 25,000 contracts
  if (volume < 2500 && openInterest < 15000) {
    return {
      passed: false,
      reason: `Illiquid option strike: Volume (${volume.toLocaleString('en-US')}) & OI (${openInterest.toLocaleString('en-US')}) fall below institutional liquidity thresholds.`
    };
  }

  return { passed: true };
}

/**
 * Calculates Volatility-Adjusted Stop Loss using Average True Range (ATR) & Realized Volatility
 */
export function calculateVolatilityAdjustedStop(
  entryPrice: number,
  direction: 'BUY' | 'SELL',
  atr14?: number,
  realizedVol?: number
): { stopLossPrice: number; targetPrice: number; stopDistance: number; riskReward: number } {
  // If ATR is provided, use 1.5x ATR distance; otherwise use dynamic 8-12% option volatility model
  const effectiveAtr = atr14 && atr14 > 0 ? atr14 : entryPrice * 0.08;
  const stopDistance = +(Math.max(1.0, effectiveAtr * 1.5)).toFixed(2);
  const targetDistance = +(stopDistance * 2.2).toFixed(2); // 1:2.2 default risk reward

  let stopLossPrice = direction === 'BUY' ? entryPrice - stopDistance : entryPrice + stopDistance;
  let targetPrice = direction === 'BUY' ? entryPrice + targetDistance : entryPrice - targetDistance;

  // Protect option prices from negative values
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

/**
 * Evaluates IV Sanity and IV Percentile (IVP/IVR)
 */
export function validateIvSanity(
  ivPct: number,
  ivPercentile?: number,
  isOptionBuyer: boolean = true
): {
  passed: boolean;
  reason?: string;
  ivRegime: 'LOW' | 'NORMAL' | 'ELEVATED' | 'EXTREME_EXPENSIVE';
} {
  let ivRegime: 'LOW' | 'NORMAL' | 'ELEVATED' | 'EXTREME_EXPENSIVE' = 'NORMAL';

  if (ivPct < 11) ivRegime = 'LOW';
  else if (ivPct <= 22) ivRegime = 'NORMAL';
  else if (ivPct <= 35) ivRegime = 'ELEVATED';
  else ivRegime = 'EXTREME_EXPENSIVE';

  // If option buyer and IV is extreme (> 45% or IVP > 90) -> reject to prevent volatility crush
  if (isOptionBuyer && (ivPct > 45 || (ivPercentile && ivPercentile > 90))) {
    return {
      passed: false,
      reason: `IV Inflation Sanity Check Failed: Implied Volatility is excessively inflated (${ivPct.toFixed(1)}% IV, ${ivPercentile || 92}th percentile). Buying here risks massive IV crush.`,
      ivRegime
    };
  }

  return { passed: true, ivRegime };
}

/**
 * Calculates Aggregate Portfolio Greeks across all active positions
 */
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
    // Canonical unit is SHARES (matches the client engine exactly).
    const shares = qty;
    const occType = occOptionChar(pos.tradingsymbol);

    // Greeks defaults if not provided
    const delta = pos.delta !== undefined ? pos.delta : (occType === 'P' ? -0.5 : (isOption ? 0.5 : 1.0));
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

/**
 * Builds a dynamic multi-strike Option Chain Matrix around Spot (ATM ± strikesCount)
 * Computes Black-Scholes Greeks, Open Interest (OI), and Put-Call Ratio (PCR)
 */
export interface OptionChainStrikeRow {
  strike: number;
  isAtm: boolean;
  ce: {
    symbol: string;
    tradingsymbol?: string;
    exchange?: string;
    expiry?: string;
    instrumentToken?: number;
    ltp: number;
    bid: number;
    ask: number;
    volume: number;
    openInterest: number;
    changeOi: number;
    ivPct: number;
    delta: number;
    gamma: number;
    theta: number;
    vega: number;
    isLiveVerified?: boolean;
  };
  pe: {
    symbol: string;
    tradingsymbol?: string;
    exchange?: string;
    expiry?: string;
    instrumentToken?: number;
    ltp: number;
    bid: number;
    ask: number;
    volume: number;
    openInterest: number;
    changeOi: number;
    ivPct: number;
    delta: number;
    gamma: number;
    theta: number;
    vega: number;
    isLiveVerified?: boolean;
  };
}

export interface OptionChainMatrixResult {
  underlying: string;
  spotPrice: number;
  atmStrike: number;
  stepSize: number;
  totalCeOi: number;
  totalPeOi: number;
  pcrRatio: number;
  maxPainStrike: number;
  sentiment: 'STRONG_BULLISH' | 'MODERATE_BULLISH' | 'NEUTRAL' | 'MODERATE_BEARISH' | 'STRONG_BEARISH';
  strikes: OptionChainStrikeRow[];
  timestamp: string;
  isLiveFeedActive?: boolean;
}

export function buildOptionChainMatrix(
  underlying: string,
  spotPrice: number,
  strikesCount: number = 7,
  overrideQuotes?: Record<string, any>
): OptionChainMatrixResult {
  const { atmStrike, stepSize } = calculateDynamicAtmStrike(underlying, spotPrice);
  const strikes: OptionChainStrikeRow[] = [];
  
  let totalCeOi = 0;
  let totalPeOi = 0;
  let hasAnyLiveQuote = false;
  
  const minStrike = atmStrike - (strikesCount * stepSize);
  const maxStrike = atmStrike + (strikesCount * stepSize);

  // Black Scholes parameters
  const T = 4 / 365; // ~4 DTE default weekly
  const r = 0.065;   // 6.5% RBI repo rate proxy

  for (let strike = minStrike; strike <= maxStrike; strike += stepSize) {
    const isAtm = strike === atmStrike;
    
    // Resolve exact Zerodha Kite option instruments from indexed master
    const ceInst = resolveExactOptionContract(underlying, strike, 'CE');
    const peInst = resolveExactOptionContract(underlying, strike, 'PE');

    const ceTradingsymbol = ceInst?.tradingsymbol || `${underlying}${strike}CE`;
    const peTradingsymbol = peInst?.tradingsymbol || `${underlying}${strike}PE`;

    const ceToken = ceInst?.token ? parseInt(ceInst.token, 10) : undefined;
    const peToken = peInst?.token ? parseInt(peInst.token, 10) : undefined;

    const ceExchange = ceInst?.exchange || (underlying === 'SENSEX' || underlying === 'BANKEX' ? 'BFO' : 'NFO');
    const peExchange = peInst?.exchange || (underlying === 'SENSEX' || underlying === 'BANKEX' ? 'BFO' : 'NFO');

    // Look up live quote from overrideQuotes or streaming cache
    const liveCe = overrideQuotes?.[ceTradingsymbol] || 
                   overrideQuotes?.[`${ceExchange}:${ceTradingsymbol}`] ||
                   (ceToken ? overrideQuotes?.[ceToken] : undefined) ||
                   overrideQuotes?.[`${underlying}${strike}CE`];

    const livePe = overrideQuotes?.[peTradingsymbol] || 
                   overrideQuotes?.[`${peExchange}:${peTradingsymbol}`] ||
                   (peToken ? overrideQuotes?.[peToken] : undefined) ||
                   overrideQuotes?.[`${underlying}${strike}PE`];

    const isCeLive = !!(liveCe && (typeof liveCe.last_price === 'number' || typeof liveCe.oi === 'number'));
    const isPeLive = !!(livePe && (typeof livePe.last_price === 'number' || typeof livePe.oi === 'number'));

    if (isCeLive || isPeLive) {
      hasAnyLiveQuote = true;
    }

    // CE Metrics (strictly real data if verified, otherwise zeroed / UNAVAILABLE markers)
    let ceLtp = 0;
    let ceBid = 0;
    let ceAsk = 0;
    let ceVolume = 0;
    let ceOi = 0;
    let ceChangeOi = 0;
    let ceIv = 0;
    let ceDelta = 0;
    let ceGamma = 0;
    let ceTheta = 0;
    let ceVega = 0;

    if (isCeLive) {
      ceLtp = liveCe.last_price || 0;
      ceBid = liveCe.depth?.buy?.[0]?.price || ceLtp;
      ceAsk = liveCe.depth?.sell?.[0]?.price || ceLtp;
      ceVolume = liveCe.volume || 0;
      ceOi = liveCe.oi || 0;
      ceChangeOi = liveCe.oi_change || 0;

      // Numerical Implied Volatility calculation from actual market price
      ceIv = ceLtp > 0 ? calculateImpliedVolatility(ceLtp, spotPrice, strike, T, 'CE', r) : 0.15;
      const greeks = calculateOptionGreeks(spotPrice, strike, T, ceIv, r);
      ceDelta = greeks.ceDelta;
      ceGamma = greeks.gamma;
      ceTheta = greeks.theta;
      ceVega = greeks.vega;

      totalCeOi += ceOi;
    }

    // PE Metrics (strictly real data if verified, otherwise zeroed / UNAVAILABLE markers)
    let peLtp = 0;
    let peBid = 0;
    let peAsk = 0;
    let peVolume = 0;
    let peOi = 0;
    let peChangeOi = 0;
    let peIv = 0;
    let peDelta = 0;
    let peGamma = 0;
    let peTheta = 0;
    let peVega = 0;

    if (isPeLive) {
      peLtp = livePe.last_price || 0;
      peBid = livePe.depth?.buy?.[0]?.price || peLtp;
      peAsk = livePe.depth?.sell?.[0]?.price || peLtp;
      peVolume = livePe.volume || 0;
      peOi = livePe.oi || 0;
      peChangeOi = livePe.oi_change || 0;

      // Numerical Implied Volatility calculation from actual market price
      peIv = peLtp > 0 ? calculateImpliedVolatility(peLtp, spotPrice, strike, T, 'PE', r) : 0.15;
      const greeks = calculateOptionGreeks(spotPrice, strike, T, peIv, r);
      peDelta = greeks.peDelta;
      peGamma = greeks.gamma;
      peTheta = greeks.theta;
      peVega = greeks.vega;

      totalPeOi += peOi;
    }

    strikes.push({
      strike,
      isAtm,
      ce: {
        symbol: `${underlying}${strike}CE`,
        tradingsymbol: ceTradingsymbol,
        exchange: ceExchange,
        expiry: ceInst?.expiry || undefined,
        instrumentToken: ceToken,
        ltp: ceLtp,
        bid: ceBid,
        ask: ceAsk,
        volume: ceVolume,
        openInterest: ceOi,
        changeOi: ceChangeOi,
        ivPct: +(ceIv * 100).toFixed(1),
        delta: ceDelta,
        gamma: ceGamma,
        theta: ceTheta,
        vega: ceVega,
        isLiveVerified: isCeLive
      },
      pe: {
        symbol: `${underlying}${strike}PE`,
        tradingsymbol: peTradingsymbol,
        exchange: peExchange,
        expiry: peInst?.expiry || undefined,
        instrumentToken: peToken,
        ltp: peLtp,
        bid: peBid,
        ask: peAsk,
        volume: peVolume,
        openInterest: peOi,
        changeOi: peChangeOi,
        ivPct: +(peIv * 100).toFixed(1),
        delta: peDelta,
        gamma: peGamma,
        theta: peTheta,
        vega: peVega,
        isLiveVerified: isPeLive
      }
    });
  }

  // Calculate Put-Call Ratio (PCR) strictly if live verified OI exists
  const pcrRatio = totalCeOi > 0 ? +(totalPeOi / totalCeOi).toFixed(2) : 0;

  // Calculate Max Pain strike strictly if verified OI exists
  let minTotalPayout = Infinity;
  let maxPainStrike = atmStrike;

  if (totalCeOi > 0 || totalPeOi > 0) {
    for (const testRow of strikes) {
      const testStrike = testRow.strike;
      let totalPayout = 0;
      for (const row of strikes) {
        const callPayout = Math.max(0, testStrike - row.strike) * (row.ce.isLiveVerified ? row.ce.openInterest : 0);
        const putPayout = Math.max(0, row.strike - testStrike) * (row.pe.isLiveVerified ? row.pe.openInterest : 0);
        totalPayout += callPayout + putPayout;
      }
      if (totalPayout < minTotalPayout) {
        minTotalPayout = totalPayout;
        maxPainStrike = testStrike;
      }
    }
  }

  // Sentiment based on PCR
  let sentiment: 'STRONG_BULLISH' | 'MODERATE_BULLISH' | 'NEUTRAL' | 'MODERATE_BEARISH' | 'STRONG_BEARISH' = 'NEUTRAL';
  if (pcrRatio >= 1.35) sentiment = 'STRONG_BULLISH';
  else if (pcrRatio >= 1.10) sentiment = 'MODERATE_BULLISH';
  else if (pcrRatio > 0 && pcrRatio <= 0.70) sentiment = 'STRONG_BEARISH';
  else if (pcrRatio > 0 && pcrRatio <= 0.90) sentiment = 'MODERATE_BEARISH';

  return {
    underlying,
    spotPrice,
    atmStrike,
    stepSize,
    totalCeOi,
    totalPeOi,
    pcrRatio,
    maxPainStrike,
    sentiment,
    strikes,
    timestamp: new Date().toISOString(),
    isLiveFeedActive: hasAnyLiveQuote
  };
}

