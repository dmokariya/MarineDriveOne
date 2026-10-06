/**
 * Real-Time Quote Resolver & Intraday Risk Guardian Engine
 * Provides normalized, multi-alias quote resolution across Zerodha Kite prefixes,
 * exchange formats (NFO:, NSE:, BFO:), compact/spaced option contracts, and robust SL/Target tracking.
 */

import { calculateUSFnoTransactionCosts } from './usTransactionCosts';

export interface NormalizedQuote {
  lastPrice: number;
  changePct: number;
  instrumentToken?: number | string;
  lotSize?: number;
  exchange?: 'NSE' | 'BSE' | 'NFO' | 'BFO';
  expiry?: string;
  high?: number;
  low?: number;
  close?: number;
  open?: number;
  volume?: number;
  oi?: number;
  source?: string;
  foundKey?: string;
  timestampMs?: number;
  isLtpAvailable?: boolean;
  isStale?: boolean;
  /**
   * MD-XSECT-EXIT-01: true when an entitled option has a FRESH, two-sided OPRA
   * NBBO (both sides positive size) even though the last trade is stale. This is
   * genuine, fresh, executable market data and may be used as EXIT evidence for
   * an already-open position. It never changes the `source`/entry trust rule.
   */
  nbboTrusted?: boolean;
  nbboTimestampMs?: number;
  ohlc?: { open: number; high: number; low: number; close: number };
  depth?: { buy?: { price?: number; quantity?: number; orders?: number }[]; sell?: { price?: number; quantity?: number; orders?: number }[] };
}

/**
 * Strips exchange prefixes, spaces, and normalizes symbol strings for resilient comparison.
 */
export function normalizeSymbolKey(sym: string): string {
  if (!sym) return '';
  return sym
    .replace(/^(NFO:|NSE:|BSE:|BFO:|MCX:)/i, '')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

/**
 * Extracts underlying, expiry token, strike, and option type (CE/PE) from an option tradingsymbol.
 * Examples: 'SPY240816C00580000', 'QQQ240816P00510000', 'OPRA:SPY240816C00580000'
 */
export function parseOptionContract(sym: string): {
  isOption: boolean;
  underlying: string;
  expiryToken: string;
  strike: number;
  optionType: 'CE' | 'PE';
} {
  const norm = normalizeSymbolKey(sym);
  const isCE = norm.endsWith('CE');
  const isPE = norm.endsWith('PE');

  if (!isCE && !isPE) {
    return { isOption: false, underlying: norm, expiryToken: '', strike: 0, optionType: 'CE' };
  }

  const optionType: 'CE' | 'PE' = isCE ? 'CE' : 'PE';
  // Match underlying, expiry, strike and type: e.g. SPY 18SEP 580 CE or SPY 580 CE
  const match = norm.match(/^([A-Z&]+)(.*?)(\d{3,6})(?:CE|PE)$/i);
  if (match) {
    const underlying = match[1];
    const expiryToken = match[2];
    const strike = parseInt(match[3], 10);
    return { isOption: true, underlying, expiryToken, strike, optionType };
  }

  const strikeMatch = norm.match(/(\d{3,6})(?:CE|PE)$/i);
  const strike = strikeMatch ? parseInt(strikeMatch[1], 10) : 0;

  let underlying = 'SPY';
  if (norm.startsWith('QQQ')) underlying = 'QQQ';
  else if (norm.startsWith('DIA')) underlying = 'DIA';
  else if (norm.startsWith('IWM')) underlying = 'IWM';
  else if (norm.startsWith('XLK')) underlying = 'XLK';
  else if (norm.startsWith('SPY')) underlying = 'SPY';
  else {
    const m = norm.match(/^[A-Z&]+/);
    if (m) underlying = m[0].replace(/\d.*$/, '');
  }

  return { isOption: true, underlying, expiryToken: '', strike, optionType };
}

/**
 * Strict Quote Resolver:
 * Match prices ONLY by Zerodha instrument token or exact tradingsymbol, including expiry, strike, and option type.
 * If no exact quote exists, reject observation (returns null) rather than using loose substring heuristics.
 */
export function lookupLiveQuote(
  symbol: string,
  tradingsymbol: string | undefined,
  quotes: Record<string, NormalizedQuote>,
  instrumentToken?: number | string
): NormalizedQuote | null {
  if (!quotes || typeof quotes !== 'object') return null;

  // Pass 1: Exact Instrument Token Match
  if (instrumentToken !== undefined && instrumentToken !== null) {
    const tokenKey = String(instrumentToken);
    if (quotes[tokenKey] && typeof quotes[tokenKey].lastPrice === 'number' && quotes[tokenKey].lastPrice > 0) {
      return { ...quotes[tokenKey], foundKey: tokenKey };
    }
  }

  // Pass 2: Direct exact key lookup on symbol
  if (symbol && quotes[symbol] && typeof quotes[symbol].lastPrice === 'number' && quotes[symbol].lastPrice > 0) {
    return { ...quotes[symbol], foundKey: symbol };
  }

  // Pass 3: Direct exact key lookup on tradingsymbol
  if (tradingsymbol && quotes[tradingsymbol] && typeof quotes[tradingsymbol].lastPrice === 'number' && quotes[tradingsymbol].lastPrice > 0) {
    return { ...quotes[tradingsymbol], foundKey: tradingsymbol };
  }

  // Pass 4: Exact exchange prefix lookup (e.g. 'OPRA:SPY240620C00580000')
  const prefixes = ['NFO:', 'NSE:', 'BSE:', 'BFO:', 'MCX:'];
  for (const pref of prefixes) {
    if (symbol) {
      const cleanSym = symbol.replace(/^(NFO:|NSE:|BSE:|BFO:|MCX:)/i, '');
      const withPref = pref + cleanSym;
      if (quotes[withPref] && typeof quotes[withPref].lastPrice === 'number' && quotes[withPref].lastPrice > 0) {
        return { ...quotes[withPref], foundKey: withPref };
      }
    }
    if (tradingsymbol) {
      const cleanTrading = tradingsymbol.replace(/^(NFO:|NSE:|BSE:|BFO:|MCX:)/i, '');
      const withPref = pref + cleanTrading;
      if (quotes[withPref] && typeof quotes[withPref].lastPrice === 'number' && quotes[withPref].lastPrice > 0) {
        return { ...quotes[withPref], foundKey: withPref };
      }
    }
  }

  // Pass 5: Normalized Exact Key Comparison (exact normalized match only, NO loose substring matches)
  const normSym = normalizeSymbolKey(symbol);
  const normTrading = normalizeSymbolKey(tradingsymbol || '');

  for (const [key, q] of Object.entries(quotes)) {
    if (!q || typeof q.lastPrice !== 'number' || q.lastPrice <= 0) continue;
    const normK = normalizeSymbolKey(key);
    if ((normSym && normK === normSym) || (normTrading && normK === normTrading)) {
      return { ...q, foundKey: key };
    }
  }

  // Pass 6: Strict Option Contract Match
  // Requires exact underlying, exact strike, exact optionType, AND exact non-empty matching expiryToken.
  // Never ignores expiry to prevent cross-expiry price leakage.
  const parsedTarget = parseOptionContract(symbol || tradingsymbol || '');
  if (parsedTarget.isOption && parsedTarget.strike > 0 && parsedTarget.expiryToken) {
    for (const [key, q] of Object.entries(quotes)) {
      if (!q || typeof q.lastPrice !== 'number' || q.lastPrice <= 0) continue;
      const qParsed = parseOptionContract(key);
      if (
        qParsed.isOption &&
        qParsed.underlying === parsedTarget.underlying &&
        qParsed.strike === parsedTarget.strike &&
        qParsed.optionType === parsedTarget.optionType &&
        qParsed.expiryToken === parsedTarget.expiryToken
      ) {
        return { ...q, foundKey: key };
      }
    }
  }

  // No exact quote found -> Reject observation strictly rather than guessing
  return null;
}

/**
 * Calculates accurate Real-Time P&L and MTM percentage.
 */
export function calculateRealtimePnL(
  entryPrice: number,
  currentPrice: number,
  quantity: number,
  direction: 'BUY' | 'SELL'
): {
  pnlVal: number;
  pnlPct: number;
  isProfit: boolean;
} {
  if (!entryPrice || entryPrice <= 0 || !currentPrice || currentPrice <= 0) {
    return { pnlVal: 0, pnlPct: 0, isProfit: false };
  }

  const diff = direction === 'BUY' ? currentPrice - entryPrice : entryPrice - currentPrice;
  const pnlVal = +(diff * quantity).toFixed(2);
  const pnlPct = +((diff / entryPrice) * 100).toFixed(2);

  return {
    pnlVal,
    pnlPct,
    isProfit: pnlVal >= 0
  };
}

/**
 * Calculates complete live shadow trade metrics directly from Zerodha LTP.
 * Never uses theoretical prices, target prices, or cached entry prices for current MTM.
 */
export function calculateDynamicShadowMetrics(
  pos: {
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    quantity: number;
    stopLossPrice?: number;
    targetPrice?: number;
    highestPriceReached?: number;
    lowestPriceReached?: number;
    openedAtMs?: number;
  },
  liveLtp: number,
  quoteTimestampMs: number = Date.now()
): {
  currentPrice: number;
  unrealizedPnL: number;
  unrealizedPnLPct: number;
  pnlInR: number;
  highestPriceReached: number;
  lowestPriceReached: number;
  mfe: number;
  mfePct: number;
  mfeR: number;
  mae: number;
  maePct: number;
  maeR: number;
  distanceToSL: number;
  distanceToTarget: number;
  holdingTimeMins: number;
  holdingTimeSecs: number;
  durationFormatted: string;
  quoteAgeSeconds: number;
  isStale: boolean;
  isLtpAvailable: boolean;
} {
  const isBuy = pos.direction === 'BUY';
  const entry = pos.entryPrice > 0 ? pos.entryPrice : liveLtp;
  const currentPrice = liveLtp > 0 ? liveLtp : entry;
  const isLtpAvailable = liveLtp > 0;

  // Realized / Unrealized MTM
  const diff = isBuy ? currentPrice - entry : entry - currentPrice;
  const unrealizedPnL = +(diff * pos.quantity).toFixed(2);
  const unrealizedPnLPct = entry > 0 ? +((diff / entry) * 100).toFixed(2) : 0;

  // Risk Budget & R-Multiple
  const stopLoss = pos.stopLossPrice && pos.stopLossPrice > 0 ? pos.stopLossPrice : (isBuy ? entry * 0.9 : entry * 1.1);
  const riskPerUnit = Math.max(0.1, Math.abs(entry - stopLoss));
  const riskBudgetUSD = Math.max(1, riskPerUnit * pos.quantity);
  const pnlInR = +(unrealizedPnL / riskBudgetUSD).toFixed(2);

  // Peak and Trough Extremes (MFE / MAE)
  const highestPriceReached = Math.max(pos.highestPriceReached || entry, currentPrice);
  const lowestPriceReached = Math.min(pos.lowestPriceReached || entry, currentPrice);

  // MFE (Max Favourable Excursion)
  const mfeDiff = isBuy ? highestPriceReached - entry : entry - lowestPriceReached;
  const mfe = Math.max(0, +(mfeDiff * pos.quantity).toFixed(2));
  const mfePct = entry > 0 ? Math.max(0, +((mfeDiff / entry) * 100).toFixed(2)) : 0;
  const mfeR = Math.max(0, +(mfe / riskBudgetUSD).toFixed(2));

  // MAE (Max Adverse Excursion)
  const maeDiff = isBuy ? entry - lowestPriceReached : highestPriceReached - entry;
  const mae = -Math.max(0, +(maeDiff * pos.quantity).toFixed(2));
  const maePct = entry > 0 ? -Math.max(0, +((maeDiff / entry) * 100).toFixed(2)) : 0;
  const maeR = -Math.max(0, +(Math.abs(mae) / riskBudgetUSD).toFixed(2));

  // Distances to SL and Target
  const distanceToSL = +(Math.abs(currentPrice - (pos.stopLossPrice || stopLoss))).toFixed(2);
  const distanceToTarget = pos.targetPrice ? +(Math.abs(pos.targetPrice - currentPrice)).toFixed(2) : 0;

  // Live Trade Duration
  const now = Date.now();
  const opened = pos.openedAtMs || now;
  const totalElapsedSecs = Math.max(0, Math.floor((now - opened) / 1000));
  const holdingTimeMins = +(totalElapsedSecs / 60).toFixed(1);
  const holdingTimeSecs = totalElapsedSecs;
  const minsPart = Math.floor(totalElapsedSecs / 60);
  const secsPart = totalElapsedSecs % 60;
  const durationFormatted = `${minsPart.toString().padStart(2, '0')}:${secsPart.toString().padStart(2, '0')}`;

  // Quote Freshness
  const quoteAgeSeconds = quoteTimestampMs > 0 ? +((now - quoteTimestampMs) / 1000).toFixed(1) : 999;
  const isStale = quoteAgeSeconds > 3.0 || !isLtpAvailable;

  return {
    currentPrice,
    unrealizedPnL,
    unrealizedPnLPct,
    pnlInR,
    highestPriceReached,
    lowestPriceReached,
    mfe,
    mfePct,
    mfeR,
    mae,
    maePct,
    maeR,
    distanceToSL,
    distanceToTarget,
    holdingTimeMins,
    holdingTimeSecs,
    durationFormatted,
    quoteAgeSeconds,
    isStale,
    isLtpAvailable
  };
}

/**
 * Validates whether an active position has breached Stop Loss, Trailing Stop Loss, or Target,
 * and dynamically ratchets Breakeven (+1.0R) and Chandelier ATR Trailing Stops.
 */
export function evaluateRiskGuardianExit(
  pos: {
    symbol: string;
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    currentPrice: number;
    stopLossPrice: number;
    initialStopLossPrice?: number;
    targetPrice: number;
    trailingStopLossPrice?: number;
    isBreakevenLocked?: boolean;
    highestPriceReached?: number;
    lowestPriceReached?: number;
    holdingTimeMins?: number;
    maxAllowedMins?: number;
    executionStrategyTag?: string;
    legRoleTag?: string;
    isOptionSell?: boolean;
    isDualLeg?: boolean;
  },
  liveLtp: number
): {
  shouldExit: boolean;
  exitReason: 'STOP_LOSS_HIT' | 'TRAILING_STOP_HIT' | 'TARGET_HIT' | 'TIME_STOP_EXPIRED' | null;
  description: string;
  suggestedTSL: number;
  isBreakevenLocked: boolean;
  breakevenLockedPrice: number;
  rMultipleAchieved: number;
} {
  // Fail Closed Policy: If real Zerodha LTP is unavailable, freeze risk evaluation to prevent spurious exits
  if (!liveLtp || liveLtp <= 0) {
    return {
      shouldExit: false,
      exitReason: null,
      description: `LTP UNAVAILABLE (Fail Closed): Verified Zerodha quote missing; risk evaluation frozen.`,
      suggestedTSL: pos.trailingStopLossPrice || pos.stopLossPrice,
      isBreakevenLocked: pos.isBreakevenLocked || false,
      breakevenLockedPrice: pos.entryPrice,
      rMultipleAchieved: 0
    };
  }

  const isBuy = pos.direction === 'BUY';
  const effectivePrice = liveLtp;

  // Preserve initial risk distance (1R)
  const initialSL = pos.initialStopLossPrice || pos.stopLossPrice;
  const initialRiskPerUnit = Math.max(0.20, Math.abs(pos.entryPrice - initialSL));

  // Dynamic Trailing Stop Loss calculation
  const highestPrice = Math.max(pos.highestPriceReached || pos.entryPrice, effectivePrice);
  const lowestPrice = Math.min(pos.lowestPriceReached || pos.entryPrice, effectivePrice);
  const pnlDiff = isBuy ? effectivePrice - pos.entryPrice : pos.entryPrice - effectivePrice;
  const pnlPct = pos.entryPrice > 0 ? (pnlDiff / pos.entryPrice) * 100 : 0;
  const rMultipleAchieved = +(pnlDiff / initialRiskPerUnit).toFixed(2);

  let suggestedTSL = pos.trailingStopLossPrice || pos.stopLossPrice;
  let isBreakevenLocked = pos.isBreakevenLocked || false;
  // Friction buffer covers Zerodha round-trip brokerage & STT ($0.20 - $0.50 on option premium)
  const frictionBuffer = Math.max(0.20, +(pos.entryPrice * 0.004).toFixed(2));
  const breakevenLockedPrice = isBuy ? +(pos.entryPrice + frictionBuffer).toFixed(2) : +(pos.entryPrice - frictionBuffer).toFixed(2);

  // Dual-Leg Strangle Combo Leg Handling:
  const isDualCombo = pos.executionStrategyTag === 'DUAL_STRANGLE_COMBO' || pos.isDualLeg;
  const isOptionSell = pos.executionStrategyTag === 'OPTION_SELLING_WRITER' || pos.isOptionSell;

  if (isOptionSell) {
    // Option Selling / Writing: Target is 80% premium decay; Stop loss is 25% premium rise
    if (pnlPct >= 40.0) {
      isBreakevenLocked = true;
      suggestedTSL = Math.min(suggestedTSL, breakevenLockedPrice);
    }
    if (pnlPct >= 60.0 && suggestedTSL > pos.entryPrice * 0.45) {
      suggestedTSL = +(pos.entryPrice * 0.45).toFixed(2);
    }
  } else if (!isDualCombo) {
    // 1. Level 1 (+1.0R or +8% Gain): Instant Breakeven Lock (Zero Risk Trade)
    if (rMultipleAchieved >= 1.0 || pnlPct >= 8.0) {
      isBreakevenLocked = true;
      if (isBuy) {
        suggestedTSL = Math.max(suggestedTSL, breakevenLockedPrice);
      } else {
        suggestedTSL = Math.min(suggestedTSL, breakevenLockedPrice);
      }
    }

    // 2. Level 2 (+1.5R or +14% Gain): Lock +0.75R Profit Floor
    if (rMultipleAchieved >= 1.5 || pnlPct >= 14.0) {
      const lock075R = isBuy
        ? +(pos.entryPrice + 0.75 * initialRiskPerUnit).toFixed(2)
        : +(pos.entryPrice - 0.75 * initialRiskPerUnit).toFixed(2);
      if (isBuy) {
        suggestedTSL = Math.max(suggestedTSL, lock075R);
      } else {
        suggestedTSL = Math.min(suggestedTSL, lock075R);
      }
    }

    // 3. Level 3 (+2.0R or +20% Gain): ATR Chandelier Ratchet (Locks Peak Price - 1.2x Risk Distance)
    if (rMultipleAchieved >= 2.0 || pnlPct >= 20.0) {
      const chandelierLock = isBuy
        ? +(highestPrice - 1.1 * initialRiskPerUnit).toFixed(2)
        : +(lowestPrice + 1.1 * initialRiskPerUnit).toFixed(2);
      if (isBuy) {
        suggestedTSL = Math.max(suggestedTSL, chandelierLock);
      } else {
        suggestedTSL = Math.min(suggestedTSL, chandelierLock);
      }
    }
  } else {
    // Dual Strangle Combo: Trail aggressively once winning leg surpasses +20% gain
    if (pnlPct >= 20.0) {
      isBreakevenLocked = true;
      const strangleLock = isBuy ? +(pos.entryPrice * 1.08).toFixed(2) : +(pos.entryPrice * 0.92).toFixed(2);
      suggestedTSL = isBuy ? Math.max(suggestedTSL, strangleLock) : Math.min(suggestedTSL, strangleLock);
    }
  }

  // 1. Target Hit check
  if (pos.targetPrice > 0) {
    if (isBuy && effectivePrice >= pos.targetPrice) {
      return {
        shouldExit: true,
        exitReason: 'TARGET_HIT',
        description: `Target hit: Live LTP $${effectivePrice.toFixed(2)} reached target $${pos.targetPrice.toFixed(2)} (+${pnlPct.toFixed(1)}%, ${rMultipleAchieved > 0 ? '+' : ''}${rMultipleAchieved}R)`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    } else if (!isBuy && effectivePrice <= pos.targetPrice) {
      return {
        shouldExit: true,
        exitReason: 'TARGET_HIT',
        description: `Target hit: Live LTP $${effectivePrice.toFixed(2)} reached target $${pos.targetPrice.toFixed(2)} (+${pnlPct.toFixed(1)}%, ${rMultipleAchieved > 0 ? '+' : ''}${rMultipleAchieved}R)`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    }
  }

  // 2. Trailing Stop Loss / Breakeven check
  if (suggestedTSL > 0 && suggestedTSL !== pos.stopLossPrice) {
    if (isBuy && effectivePrice <= suggestedTSL) {
      const isBeHit = isBreakevenLocked && Math.abs(suggestedTSL - breakevenLockedPrice) < 0.5;
      return {
        shouldExit: true,
        exitReason: 'TRAILING_STOP_HIT',
        description: isBeHit
          ? `🛡️ Breakeven Exit Triggered: Live LTP $${effectivePrice.toFixed(2)} pulled back to locked breakeven price $${suggestedTSL.toFixed(2)} (Zero Capital Loss).`
          : `📈 Trailing Stop Loss Hit: Live LTP $${effectivePrice.toFixed(2)} dropped below locked profit floor $${suggestedTSL.toFixed(2)} (+${rMultipleAchieved}R locked).`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    } else if (!isBuy && effectivePrice >= suggestedTSL) {
      const isBeHit = isBreakevenLocked && Math.abs(suggestedTSL - breakevenLockedPrice) < 0.5;
      return {
        shouldExit: true,
        exitReason: 'TRAILING_STOP_HIT',
        description: isBeHit
          ? `🛡️ Breakeven Exit Triggered: Live LTP $${effectivePrice.toFixed(2)} pulled back to locked breakeven price $${suggestedTSL.toFixed(2)} (Zero Capital Loss).`
          : `📈 Trailing Stop Loss Hit: Live LTP $${effectivePrice.toFixed(2)} rose above locked profit floor $${suggestedTSL.toFixed(2)} (+${rMultipleAchieved}R locked).`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    }
  }

  // 3. Hard Stop Loss check
  if (pos.stopLossPrice > 0) {
    if (isBuy && effectivePrice <= pos.stopLossPrice) {
      return {
        shouldExit: true,
        exitReason: 'STOP_LOSS_HIT',
        description: `Stop Loss breached: Live LTP $${effectivePrice.toFixed(2)} fell to/below SL $${pos.stopLossPrice.toFixed(2)} (${pnlPct.toFixed(1)}%)`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    } else if (!isBuy && effectivePrice >= pos.stopLossPrice) {
      return {
        shouldExit: true,
        exitReason: 'STOP_LOSS_HIT',
        description: `Stop Loss breached: Live LTP $${effectivePrice.toFixed(2)} rose to/above SL $${pos.stopLossPrice.toFixed(2)} (${pnlPct.toFixed(1)}%)`,
        suggestedTSL,
        isBreakevenLocked,
        breakevenLockedPrice,
        rMultipleAchieved
      };
    }
  }

  // 4. Time Stop Check (Strategy-driven holding window, 30m default) — Profitable runners never killed
  const maxMins = pos.maxAllowedMins && pos.maxAllowedMins > 0 ? pos.maxAllowedMins : 30;
  const holdingMins = pos.holdingTimeMins || 0;
  if (holdingMins >= maxMins && Math.abs(pnlPct) <= 1.0) {
    return {
      shouldExit: true,
      exitReason: 'TIME_STOP_EXPIRED',
      description: `Auto Time-Stop Worker (${maxMins}-min stagnant PnL −1%..+1%): Position stagnant (${pnlPct.toFixed(1)}%) after ${holdingMins} minutes. Auto-closing to free capital. Profitable runners never killed.`,
      suggestedTSL,
      isBreakevenLocked,
      breakevenLockedPrice,
      rMultipleAchieved
    };
  }

  return {
    shouldExit: false,
    exitReason: null,
    description: `Position Healthy: Live LTP $${effectivePrice.toFixed(2)} (${pnlPct > 0 ? '+' : ''}${pnlPct.toFixed(1)}%, ${rMultipleAchieved > 0 ? '+' : ''}${rMultipleAchieved}R).${isBreakevenLocked ? ' 🛡️ BREAKEVEN LOCKED at $' + suggestedTSL.toFixed(2) : ''}`,
    suggestedTSL,
    isBreakevenLocked,
    breakevenLockedPrice,
    rMultipleAchieved
  };
}

/**
 * Combined Strangle Combo Metrics & Multi-Leg Portfolio Risk Evaluator
 * Evaluates combined-leg P&L, atomic dual-leg execution status, total-premium break-even, and portfolio stop-loss.
 */
export interface CombinedStrangleGroupMetrics {
  comboGroupId: string;
  underlying: string;
  callLeg?: { symbol: string; entryPrice: number; currentPrice: number; quantity: number; pnl: number; pnlPct: number };
  putLeg?: { symbol: string; entryPrice: number; currentPrice: number; quantity: number; pnl: number; pnlPct: number };
  combinedEntryPremium: number;
  combinedCurrentPremium: number;
  combinedGrossPnL: number;
  combinedNetPnL: number;
  combinedPnLPct: number;
  totalBreakEvenMoveRequiredPct: number;
  isAtomicBothLegsFilled: boolean;
  atomicExecutionLatencyMs: number;
  combinedStopLossTriggered: boolean;
  combinedTargetTriggered: boolean;
  status: 'PROFITABLE_EXPANSION' | 'DECAY_CONSOLIDATION' | 'COMBINED_SL_BREACH';
}

export function evaluateCombinedStranglePortfolio(
  positions: Array<{
    id: string;
    comboGroupId?: string;
    legRoleTag?: string;
    symbol: string;
    entryPrice: number;
    currentPrice: number;
    quantity: number;
    status: string;
    direction: 'BUY' | 'SELL';
  }>
): Record<string, CombinedStrangleGroupMetrics> {
  const groups: Record<string, CombinedStrangleGroupMetrics> = {};

  for (const pos of positions) {
    if (!pos.comboGroupId || pos.status !== 'OPEN') continue;
    const gId = pos.comboGroupId;

    if (!groups[gId]) {
      groups[gId] = {
        comboGroupId: gId,
        underlying: pos.symbol.includes('QQQ') ? 'QQQ' : 'SPY',
        combinedEntryPremium: 0,
        combinedCurrentPremium: 0,
        combinedGrossPnL: 0,
        combinedNetPnL: 0,
        combinedPnLPct: 0,
        totalBreakEvenMoveRequiredPct: 0,
        isAtomicBothLegsFilled: false,
        atomicExecutionLatencyMs: 0,
        combinedStopLossTriggered: false,
        combinedTargetTriggered: false,
        status: 'DECAY_CONSOLIDATION'
      };
    }

    const diff = pos.direction === 'BUY' ? pos.currentPrice - pos.entryPrice : pos.entryPrice - pos.currentPrice;
    const legPnL = +(diff * pos.quantity).toFixed(2);
    const legPnLPct = pos.entryPrice > 0 ? +((diff / pos.entryPrice) * 100).toFixed(2) : 0;

    const legData = {
      symbol: pos.symbol,
      entryPrice: pos.entryPrice,
      currentPrice: pos.currentPrice,
      quantity: pos.quantity,
      pnl: legPnL,
      pnlPct: legPnLPct
    };

    const symUpper = pos.symbol.toUpperCase();
    if (pos.legRoleTag === 'STRANGLE_CALL_LEG' || symUpper.includes('CE') || symUpper.includes('CALL')) {
      groups[gId].callLeg = legData;
    } else {
      groups[gId].putLeg = legData;
    }

    groups[gId].combinedEntryPremium += pos.entryPrice;
    groups[gId].combinedCurrentPremium += pos.currentPrice;
    groups[gId].combinedGrossPnL += legPnL;
  }

  for (const [gId, g] of Object.entries(groups)) {
    g.isAtomicBothLegsFilled = Boolean(g.callLeg && g.putLeg);
    // GGMD-28: per-leg US statutory costs (SEC/TAF/OCC, $0 commission) instead
    // of a fixed friction stub. Priced entry -> current mark; an estimated
    // (not yet realized) cost basis for open legs.
    const callCosts = g.callLeg
      ? calculateUSFnoTransactionCosts(g.callLeg.entryPrice, g.callLeg.currentPrice, g.callLeg.quantity, 'OPTION', 'OPRA').totalCostUSD
      : 0;
    const putCosts = g.putLeg
      ? calculateUSFnoTransactionCosts(g.putLeg.entryPrice, g.putLeg.currentPrice, g.putLeg.quantity, 'OPTION', 'OPRA').totalCostUSD
      : 0;
    const roundTripCosts = +(callCosts + putCosts).toFixed(2);
    g.combinedNetPnL = +(g.combinedGrossPnL - roundTripCosts).toFixed(2);
    g.combinedPnLPct = g.combinedEntryPremium > 0 ? +((g.combinedGrossPnL / (g.combinedEntryPremium * (g.callLeg?.quantity || g.putLeg?.quantity || 1))) * 100).toFixed(2) : 0;
    g.totalBreakEvenMoveRequiredPct = g.combinedEntryPremium > 0 ? +((roundTripCosts / g.combinedEntryPremium) * 100).toFixed(2) : 0;

    // Combined Stop Loss: If net total premium drops by > 20%, trigger atomic combo exit
    if (g.combinedPnLPct <= -20.0) {
      g.combinedStopLossTriggered = true;
      g.status = 'COMBINED_SL_BREACH';
    } else if (g.combinedPnLPct >= 25.0) {
      g.combinedTargetTriggered = true;
      g.status = 'PROFITABLE_EXPANSION';
    }
  }

  return groups;
}
