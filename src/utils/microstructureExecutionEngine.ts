import { MicrostructureExecutionLog, SmartContractSelectionVerdict, MarketRegime } from '../types';
import { calculateTransactionCosts } from './riskGate';
import { calculateBlackScholes } from './quantEngine';
import { resolveStrategyVersion } from './strategyAttribution.js';

const MICROSTRUCTURE_LOGS_KEY = 'marinedrive_microstructure_logs';

/**
 * Microstructure Execution Logger:
 * Records signal price, best bid/ask, depth, requested price, actual fill, latency, slippage, and friction costs.
 */
export function recordMicrostructureExecution(params: {
  symbol: string;
  direction: 'BUY' | 'SELL';
  signalPrice: number;
  bestBid: number;
  bestAsk: number;
  marketDepthTop5Ratio?: number;
  requestedPrice: number;
  actualFillPrice: number;
  executionLatencyMs: number;
  partialFillsCount?: number;
  orderStatus: 'COMPLETE' | 'PARTIAL' | 'REJECTED' | 'CANCELLED';
  rejectionReason?: string;
  marketRegime?: MarketRegime;
  strategyVersion?: string;
  lotSize?: number;
}): MicrostructureExecutionLog {
  const now = Date.now();
  const bidAskSpreadUSD = +(Math.abs(params.bestAsk - params.bestBid)).toFixed(2);
  const midPrice = (params.bestAsk + params.bestBid) / 2 || params.signalPrice;
  const bidAskSpreadPct = midPrice > 0 ? +((bidAskSpreadUSD / midPrice) * 100).toFixed(2) : 0;
  const slippageUSD = +(params.actualFillPrice - params.requestedPrice).toFixed(2);
  const slippagePct = params.requestedPrice > 0 ? +((slippageUSD / params.requestedPrice) * 100).toFixed(2) : 0;

  // Indian statutory costs breakdown
  const qty = params.lotSize || 50;
  const entryP = params.actualFillPrice || params.signalPrice;
  const exitP = params.actualFillPrice ? +(params.actualFillPrice * 1.05).toFixed(2) : +(params.signalPrice * 1.05).toFixed(2);
  const costBreakdown = calculateTransactionCosts(entryP, exitP, qty, 'OPTION', params.symbol.includes('SENSEX') || params.symbol.includes('BANKEX') ? 'BSE' : 'NSE');

  const timeBucket = getTimeBucket(new Date(now));

  const log: MicrostructureExecutionLog = {
    id: `micro-${now}-${Math.floor(Math.random() * 1000)}`,
    timestampMs: now,
    timestampStr: new Date(now).toLocaleTimeString(),
    symbol: params.symbol,
    direction: params.direction,
    signalPrice: params.signalPrice,
    bestBid: params.bestBid,
    bestAsk: params.bestAsk,
    bidAskSpreadUSD,
    bidAskSpreadPct,
    marketDepthTop5Ratio: params.marketDepthTop5Ratio || 1.2,
    requestedPrice: params.requestedPrice,
    actualFillPrice: params.actualFillPrice,
    slippageUSD,
    slippagePct,
    executionLatencyMs: params.executionLatencyMs,
    partialFillsCount: params.partialFillsCount || 0,
    orderStatus: params.orderStatus,
    rejectionReason: params.rejectionReason,
    brokerageUSD: costBreakdown.brokerageUSD,
    sttUSD: costBreakdown.legacySttUSD,
    exchangeChargesUSD: costBreakdown.exchangeFeeUSD,
    gstUSD: costBreakdown.legacyGstUSD,
    sebiTurnoverUSD: costBreakdown.legacySebiFeeUSD,
    stampDutyUSD: costBreakdown.legacyStampDutyUSD,
    totalStatutoryCostsUSD: costBreakdown.legacyTotalCostUSD,
    timeBucket,
    marketRegime: params.marketRegime || 'BULL_TREND_STRONG',
    strategyVersion: resolveStrategyVersion(params.strategyVersion),
    netAchievableExpectancyR: computeNetAchievableExpectancy(slippageUSD, costBreakdown.legacyTotalCostUSD, qty)
  };

  try {
    if (typeof localStorage !== 'undefined') {
      const existing = getMicrostructureLogs();
      existing.unshift(log);
      if (existing.length > 500) existing.pop();
      localStorage.setItem(MICROSTRUCTURE_LOGS_KEY, JSON.stringify(existing));
    }
  } catch (e) {
    console.warn('[Microstructure] LocalStorage write failed', e);
  }

  return log;
}

export function getMicrostructureLogs(): MicrostructureExecutionLog[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(MICROSTRUCTURE_LOGS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function getTimeBucket(date: Date): string {
  const h = date.getHours();
  const m = date.getMinutes();
  const time = h * 60 + m;

  if (time >= 555 && time < 585) return '09:15-09:45_OPEN_VOLATILITY';
  if (time >= 585 && time < 690) return '09:45-11:30_MORNING_TREND';
  if (time >= 690 && time < 810) return '11:30-13:30_MIDDAY_CONSOLIDATION';
  if (time >= 810 && time < 915) return '13:30-15:15_AFTERNOON_EXPANSION';
  return '15:15-15:30_EOD_SQUAREOFF';
}

function computeNetAchievableExpectancy(slippageUSD: number, costsUSD: number, qty: number): number {
  // Approximate standard 1R target of 30 pts vs average friction
  const frictionPerPoint = (Math.abs(slippageUSD) * qty + costsUSD) / (qty * 30);
  return +(1.0 - frictionPerPoint).toFixed(2);
}

/**
 * Smart Contract Selector:
 * Evaluates candidate strikes based on Delta sweet-spot (0.50-0.65), spread tolerance (< 0.8%),
 * and Theta decay risk.
 */
export function evaluateSmartContractSelection(params: {
  symbol: string;
  underlyingSpot: number;
  strike: number;
  optionType: 'CE' | 'PE';
  ltp: number;
  bestBid: number;
  bestAsk: number;
  daysToExpiry?: number;
}): SmartContractSelectionVerdict {
  const dte = params.daysToExpiry || 3;
  const tYears = Math.max(0.001, dte / 365.25);
  
  // Calculate Delta
  const bs = calculateBlackScholes({
    spot: params.underlyingSpot,
    strike: params.strike,
    timeToExpiryYears: tYears,
    riskFreeRate: 0.065,
    iv: 0.15,
    isCall: params.optionType === 'CE'
  });

  const delta = +Math.abs(bs.delta).toFixed(2);
  const isDeltaOptimal = delta >= 0.45 && delta <= 0.68;

  // Spread check
  const spreadUSD = Math.abs(params.bestAsk - params.bestBid);
  const spreadPct = params.ltp > 0 ? (spreadUSD / params.ltp) * 100 : 0;
  const isSpreadAcceptable = spreadPct <= 1.2;

  // Theta Decay Risk check
  const thetaRiskPct = params.ltp > 0 ? (Math.abs(bs.thetaPerDay) / params.ltp) * 100 : 0;
  const isThetaSafe = thetaRiskPct < 22; // Under 22% daily premium erosion

  const depthLiquidityScore = isSpreadAcceptable ? 85 : 40;
  const selectionScore = Math.round(
    (isDeltaOptimal ? 40 : 15) +
    (isSpreadAcceptable ? 35 : 10) +
    (isThetaSafe ? 25 : 5)
  );

  let verdict: SmartContractSelectionVerdict['verdict'] = 'APPROVED_FOR_EXECUTION';
  let rationale = `Optimal Contract: Delta=${delta}, Spread=${spreadPct.toFixed(1)}%, ThetaRisk=${thetaRiskPct.toFixed(1)}%/day.`;

  if (!isSpreadAcceptable) {
    verdict = 'REJECTED_WIDE_SPREAD';
    rationale = `Spread too wide (${spreadPct.toFixed(1)}% of premium). High market impact risk.`;
  } else if (!isDeltaOptimal) {
    verdict = 'REJECTED_LOW_DELTA';
    rationale = delta < 0.45 ? `Delta (${delta}) is too far OTM. Low responsiveness to underlying move.` : `Delta (${delta}) is deep ITM. High capital requirement.`;
  } else if (!isThetaSafe) {
    verdict = 'REJECTED_THETA_TRAP';
    rationale = `High Theta decay risk (${thetaRiskPct.toFixed(1)}%/day). Rapid time decay erosion.`;
  }

  return {
    symbol: params.symbol,
    strike: params.strike,
    optionType: params.optionType,
    delta,
    isDeltaOptimal,
    spreadPct: +spreadPct.toFixed(2),
    isSpreadAcceptable,
    thetaDecayRiskPct: +thetaRiskPct.toFixed(1),
    isThetaSafe,
    depthLiquidityScore,
    selectionScore,
    verdict,
    rationale
  };
}
