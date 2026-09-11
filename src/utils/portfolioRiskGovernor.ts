import type { ActivePosition, LiveTradeSignal } from '../types.js';
import { inferStrategyMandate, type StrategyMandateMetadata } from '../config/strategyMandates.js';
import { LIVE_DAILY_LOSS_LIMIT_PCT } from '../config/riskPolicy.js';
import { calculatePortfolioGreeks } from './optionEngine.js';
import { isOptionSymbol, occOptionChar, US_OPTION_LOT_SIZE } from './occOptionParser.js';

export type PortfolioRiskDecision = 'ALLOW' | 'REDUCE' | 'BLOCK';

export interface PortfolioRiskCandidate {
  symbol: string;
  underlying?: string;
  direction: 'BUY' | 'SELL';
  optionStyle?: 'CALL' | 'PUT' | 'EQUITY';
  entryPrice: number;
  stopLossPrice?: number;
  quantity: number;
  lotSize?: number;
  strategyVersion?: string;
  strategyMandate?: StrategyMandateMetadata;
  eventState?: string;
  spreadPct?: number;
  liquidityVerified?: boolean;
}

export interface PortfolioRiskGovernorInput {
  mode: 'SHADOW' | 'LIVE';
  activePositions: ActivePosition[];
  candidate: PortfolioRiskCandidate;
  accountEquityINR?: number;
  dailyRealizedPnlINR?: number;
  learningOverrideRequested?: boolean;
}

export interface PortfolioRiskGovernorResult {
  decision: PortfolioRiskDecision;
  approved: boolean;
  adjustedQuantity: number;
  portfolioHeatPctAfter: number;
  candidateRiskINR: number;
  reasonCodes: string[];
  explanation: string;
  concentration: {
    sameUnderlyingCount: number;
    sameDirectionCount: number;
    sameStrategyMandateCount: number;
    eventExposureCount: number;
    leveragedOptionsCount: number;
  };
  portfolioGreeks: ReturnType<typeof calculatePortfolioGreeks>;
  learningOverrideAllowed: false;
}

const LIVE_MAX_HEAT_PCT = 1.5;
const LIVE_SOFT_HEAT_PCT = 1.0;
const SHADOW_MAX_HEAT_PCT = 8.0;
const SHADOW_SOFT_HEAT_PCT = 5.0;
const LIVE_MAX_SAME_UNDERLYING = 2;
const SHADOW_MAX_SAME_UNDERLYING = 8;
const LIVE_MAX_SAME_DIRECTION = 3;
const SHADOW_MAX_SAME_DIRECTION = 12;
// Greeks dimension: measure momentum-of-risk beyond position count. A heavily
// directional cumulative delta, or a gamma/vega footprint large relative to the
// account, tightens approval even when the simple position count is below limits.
// Units: share-equivalent delta (1 SPY call at 0.5 delta = 50). Thresholds then
// bound the directional book to ~6 (live) / ~12 (shadow) half-delta contracts.
const LIVE_MAX_ABS_NET_DELTA = 300.0;
const SHADOW_MAX_ABS_NET_DELTA = 600.0;
const MAX_GREEKS_EXPOSURE_TO_EQUITY = 0.5;

function isOptionItem(item: { optionStyle?: string; tradingsymbol?: string; symbol?: string }): boolean {
  if (item.optionStyle === 'CALL' || item.optionStyle === 'PUT') return true;
  return isOptionSymbol(item.tradingsymbol) || isOptionSymbol(item.symbol);
}

function optionStyleOf(item: { tradingsymbol?: string; symbol?: string }): 'CALL' | 'PUT' | 'EQUITY' {
  const occ = occOptionChar(item.tradingsymbol || item.symbol);
  if (occ === 'P' || /PE$/i.test(item.tradingsymbol || '')) return 'PUT';
  if (occ === 'C' || /CE$/i.test(item.tradingsymbol || '')) return 'CALL';
  return 'EQUITY';
}

function normalizeUnderlying(symbol: string, fallback?: string): string {
  const raw = String(fallback || symbol || '').toUpperCase().replace(/^(NFO:|NSE:|BSE:|BFO:)/, '');
  const known = ['QQQ', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'SPY'];
  return known.find((u) => raw.includes(u)) || raw.replace(/\d.*$/, '').replace(/(?:CE|PE)$/i, '') || 'UNKNOWN';
}

function directionalSide(item: Pick<PortfolioRiskCandidate, 'direction' | 'optionStyle'>): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  if (item.optionStyle === 'PUT') return item.direction === 'BUY' ? 'BEARISH' : 'BULLISH';
  if (item.optionStyle === 'CALL' || item.optionStyle === 'EQUITY') return item.direction === 'BUY' ? 'BULLISH' : 'BEARISH';
  return item.direction === 'BUY' ? 'BULLISH' : 'BEARISH';
}

function positionRiskINR(pos: ActivePosition): number {
  const qty = Math.max(0, Number(pos.quantity) || 0);
  const entry = Math.max(0, Number(pos.entryPrice) || 0);
  const stop = Number(pos.stopLossPrice || pos.initialStopLossPrice);
  if (!qty || !entry || !Number.isFinite(stop) || stop <= 0) return 0;
  const shares = qty * (isOptionItem(pos) ? US_OPTION_LOT_SIZE : 1);
  return +(Math.abs(entry - stop) * shares).toFixed(2);
}

function candidateRiskINR(candidate: PortfolioRiskCandidate, quantity = candidate.quantity): number {
  const qty = Math.max(0, Number(quantity) || 0);
  const entry = Math.max(0, Number(candidate.entryPrice) || 0);
  const stop = Number(candidate.stopLossPrice);
  if (!qty || !entry || !Number.isFinite(stop) || stop <= 0) return 0;
  const shares = qty * (isOptionItem(candidate) ? US_OPTION_LOT_SIZE : 1);
  return +(Math.abs(entry - stop) * shares).toFixed(2);
}

function reduceToHeatLimit(candidate: PortfolioRiskCandidate, accountEquity: number, existingRisk: number, limitPct: number): number {
  const lot = Math.max(1, Math.floor(Number(candidate.lotSize) || 1));
  const perUnitRisk = Math.abs(Number(candidate.entryPrice) - Number(candidate.stopLossPrice));
  if (!Number.isFinite(perUnitRisk) || perUnitRisk <= 0) return 0;
  const remainingRisk = Math.max(0, accountEquity * (limitPct / 100) - existingRisk);
  // Option quantity is contract-denominated (1 contract = 100 shares) and the
  // returned adjustedQuantity must stay in contracts for the Alpaca order qty.
  if (isOptionItem(candidate)) {
    return Math.max(0, Math.floor(remainingRisk / (perUnitRisk * US_OPTION_LOT_SIZE)));
  }
  const rawQty = Math.floor(remainingRisk / perUnitRisk);
  return Math.floor(rawQty / lot) * lot;
}

export function evaluatePortfolioRiskGovernor(input: PortfolioRiskGovernorInput): PortfolioRiskGovernorResult {
  const open = input.activePositions.filter((p) => p.status === 'OPEN');
  const accountEquity = Math.max(1, Number(input.accountEquityINR) || 100000);
  const candidateUnderlying = normalizeUnderlying(input.candidate.symbol, input.candidate.underlying);
  const candidateSide = directionalSide(input.candidate);
  const candidateMandate = input.candidate.strategyMandate || inferStrategyMandate(input.candidate.strategyVersion).mandate;
  const isLive = input.mode === 'LIVE';
  const maxHeatPct = isLive ? LIVE_MAX_HEAT_PCT : SHADOW_MAX_HEAT_PCT;
  const softHeatPct = isLive ? LIVE_SOFT_HEAT_PCT : SHADOW_SOFT_HEAT_PCT;
  const maxSameUnderlying = isLive ? LIVE_MAX_SAME_UNDERLYING : SHADOW_MAX_SAME_UNDERLYING;
  const maxSameDirection = isLive ? LIVE_MAX_SAME_DIRECTION : SHADOW_MAX_SAME_DIRECTION;

  const existingRisk = open.reduce((sum, p) => sum + positionRiskINR(p), 0);
  const candidateRisk = candidateRiskINR(input.candidate);
  const riskAfter = existingRisk + candidateRisk;
  const heatAfterPct = +((riskAfter / accountEquity) * 100).toFixed(2);
  const reasonCodes: string[] = [];

  const sameUnderlyingCount = open.filter((p) => normalizeUnderlying(p.symbol, (p as any).underlyingSymbol) === candidateUnderlying).length;
  const sameDirectionCount = open.filter((p) => directionalSide({
    direction: p.direction,
    optionStyle: optionStyleOf(p)
  }) === candidateSide).length;
  const sameStrategyMandateCount = open.filter((p) => {
    const mandate = (p as any).strategyMandate || inferStrategyMandate(p.strategyVersion).mandate;
    return mandate === candidateMandate;
  }).length;
  const eventExposureCount = open.filter((p) => (p as any).eventState === 'EVENT_ACTIVE' || p.entryTimeContext?.eventState === 'EVENT_ACTIVE').length;
  const leveragedOptionsCount = open.filter((p) => isOptionSymbol(p.tradingsymbol || p.symbol)).length;

  const greeksPositions = [
    ...open.map((p) => ({
      tradingsymbol: p.tradingsymbol || p.symbol,
      quantity: Number(p.quantity) || 0,
      currentPrice: Number(p.currentPrice) || Number(p.entryPrice) || 100
    })),
    {
      tradingsymbol: input.candidate.symbol || String(input.candidate.underlying || ''),
      quantity: Number(input.candidate.quantity) || 0,
      delta: input.candidate.optionStyle === 'PUT' ? -0.5 : input.candidate.optionStyle === 'CALL' ? 0.5 : 1.0,
      currentPrice: Number(input.candidate.entryPrice) || 100
    }
  ];
  const portfolioGreeks = calculatePortfolioGreeks(greeksPositions);
  const greeksExposureRatio = Number(accountEquity) > 0 ? portfolioGreeks.totalExposureINR / accountEquity : Infinity;
  const absNetDelta = Math.abs(portfolioGreeks.netDelta);
  const maxAbsNetDelta = isLive ? LIVE_MAX_ABS_NET_DELTA : SHADOW_MAX_ABS_NET_DELTA;
  if (absNetDelta > maxAbsNetDelta) reasonCodes.push('NET_GREEK_EXPOSURE_HIGH');
  if (greeksExposureRatio > MAX_GREEKS_EXPOSURE_TO_EQUITY) reasonCodes.push('GREEKS_EXPOSURE_TOO_LARGE');

  if (candidateRisk <= 0) reasonCodes.push('UNMEASURABLE_CANDIDATE_RISK');
  if (sameUnderlyingCount >= maxSameUnderlying) reasonCodes.push('DUPLICATE_UNDERLYING_CONCENTRATION');
  if (sameDirectionCount >= maxSameDirection) reasonCodes.push('NET_DIRECTIONAL_CONCENTRATION');
  if (sameStrategyMandateCount >= maxSameDirection) reasonCodes.push('STRATEGY_MANDATE_CONCENTRATION');
  if ((input.candidate.eventState === 'EVENT_ACTIVE' || eventExposureCount > 0) && heatAfterPct > softHeatPct) reasonCodes.push('EVENT_CONCENTRATION_WITH_HEAT');
  if (input.candidate.liquidityVerified === false || Number(input.candidate.spreadPct) > 1.5) reasonCodes.push('LIQUIDITY_RISK');
  if (Number(input.dailyRealizedPnlINR) < -(accountEquity * (LIVE_DAILY_LOSS_LIMIT_PCT / 100))) reasonCodes.push('DAILY_DRAWDOWN_ACTIVE');
  if (input.learningOverrideRequested) reasonCodes.push('LEARNING_OVERRIDE_REJECTED');

  if (candidateRisk <= 0 || heatAfterPct > maxHeatPct || reasonCodes.includes('DAILY_DRAWDOWN_ACTIVE')) {
    reasonCodes.push(heatAfterPct > maxHeatPct ? 'PORTFOLIO_HEAT_LIMIT_EXCEEDED' : 'PORTFOLIO_RISK_BLOCK');
    return {
      decision: 'BLOCK',
      approved: false,
      adjustedQuantity: 0,
      portfolioHeatPctAfter: heatAfterPct,
      candidateRiskINR: candidateRisk,
      reasonCodes: Array.from(new Set(reasonCodes)),
      explanation: `Portfolio Risk Governor blocked entry; heat after trade ${heatAfterPct}% and reasons: ${Array.from(new Set(reasonCodes)).join(', ')}.`,
      concentration: { sameUnderlyingCount, sameDirectionCount, sameStrategyMandateCount, eventExposureCount, leveragedOptionsCount },
      portfolioGreeks,
      learningOverrideAllowed: false
    };
  }

  if (heatAfterPct > softHeatPct || reasonCodes.length > 0) {
    const adjustedQuantity = reduceToHeatLimit(input.candidate, accountEquity, existingRisk, softHeatPct);
    if (adjustedQuantity > 0 && adjustedQuantity < input.candidate.quantity) {
      return {
        decision: 'REDUCE',
        approved: true,
        adjustedQuantity,
        portfolioHeatPctAfter: +(((existingRisk + candidateRiskINR(input.candidate, adjustedQuantity)) / accountEquity) * 100).toFixed(2),
        candidateRiskINR: candidateRiskINR(input.candidate, adjustedQuantity),
        reasonCodes: Array.from(new Set([...reasonCodes, 'RISK_REDUCED_TO_PORTFOLIO_LIMIT'])),
        explanation: `Portfolio Risk Governor reduced quantity from ${input.candidate.quantity} to ${adjustedQuantity}.`,
        concentration: { sameUnderlyingCount, sameDirectionCount, sameStrategyMandateCount, eventExposureCount, leveragedOptionsCount },
        portfolioGreeks,
        learningOverrideAllowed: false
      };
    }
    return {
      decision: isLive ? 'BLOCK' : 'ALLOW',
      approved: !isLive,
      adjustedQuantity: isLive ? 0 : input.candidate.quantity,
      portfolioHeatPctAfter: heatAfterPct,
      candidateRiskINR: candidateRisk,
      reasonCodes: Array.from(new Set(reasonCodes)),
      explanation: isLive
        ? `Portfolio Risk Governor blocked Live entry; ${reasonCodes.join(', ')}.`
        : `Portfolio Risk Governor allowed Shadow observation with risk warning: ${reasonCodes.join(', ')}.`,
      concentration: { sameUnderlyingCount, sameDirectionCount, sameStrategyMandateCount, eventExposureCount, leveragedOptionsCount },
      portfolioGreeks,
      learningOverrideAllowed: false
    };
  }

  return {
    decision: 'ALLOW',
    approved: true,
    adjustedQuantity: input.candidate.quantity,
    portfolioHeatPctAfter: heatAfterPct,
    candidateRiskINR: candidateRisk,
    reasonCodes: ['DIVERSIFIED_RISK_OK'],
    explanation: `Portfolio Risk Governor allowed entry; heat after trade ${heatAfterPct}%.`,
    concentration: { sameUnderlyingCount, sameDirectionCount, sameStrategyMandateCount, eventExposureCount, leveragedOptionsCount },
    portfolioGreeks,
    learningOverrideAllowed: false
  };
}
