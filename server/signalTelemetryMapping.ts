// server/signalTelemetryMapping.ts
// Maps a produced signal/position into the signal-performance telemetry record so
// the previously-dead telemetry store actually gets populated (US/Alpaca fields;
// unavailable legacy fields default rather than being invented).

import type { LiveTradeSignal, ActivePosition, SignalPerformanceRecord } from '../src/types.js';
import { parseOCCSymbol } from '../src/utils/occOptionParser.js';

const ZERO_ATTRIBUTION = {
  regimeTrend: 0, momentum: 0, volume: 0, optionQuality: 0, liquidity: 0, structure: 0, riskReward: 0, totalScore: 0
};

function dteRegimeFor(dte: number): SignalPerformanceRecord['dteRegime'] {
  if (dte <= 0) return 'EXPIRY_DAY';
  if (dte === 1) return '1_DTE';
  if (dte <= 5) return '2_TO_5_DTE';
  return 'GT_5_DTE';
}

export function buildTelemetryRecord(signal: LiveTradeSignal, pos: ActivePosition, nowMs = Date.now()): SignalPerformanceRecord {
  const symbol = String(signal.symbol || '');
  const occ = parseOCCSymbol(symbol);
  const style = signal.optionStyle;
  const optionType: 'CE' | 'PE' | 'EQ' = occ.isValid
    ? (occ.optionType === 'call' ? 'CE' : 'PE')
    : style === 'CALL' ? 'CE' : style === 'PUT' ? 'PE' : 'EQ';
  const expiryMs = occ.isValid ? occ.expirationDate.getTime() : 0;
  const dte = expiryMs > 0 ? Math.max(0, Math.ceil((expiryMs - nowMs) / 86_400_000)) : 0;
  return {
    id: String(pos.id || signal.id),
    timestamp: new Date(nowMs).toISOString(),
    timestampMs: nowMs,
    underlying: String(signal.underlyingSymbol || occ.rootSymbol || symbol),
    symbol,
    strike: occ.isValid ? occ.strikePrice : 0,
    optionType,
    direction: signal.direction,
    dte,
    dteRegime: dteRegimeFor(dte),
    timeOfDayBucket: 'MORNING_TREND',
    marketRegime: String(signal.marketRegime || 'UNKNOWN'),
    spotPriceAtSignal: Number(signal.spotPriceUsed) || Number(signal.entryPrice) || 0,
    entryPrice: Number(signal.entryPrice) || 0,
    stopLossPrice: Number(signal.stopLossPrice) || 0,
    targetPrice: Number(signal.targetPrice) || 0,
    riskRewardRatio: Number(signal.riskRewardRatio) || 0,
    winProbabilityPct: Number(signal.winProbabilityPct) || 0,
    goldenGateScore: Number(signal.goldenGateScore) || 0,
    attribution: (signal.strategyAttribution as SignalPerformanceRecord['attribution']) || ZERO_ATTRIBUTION,
    spreadPct: Number(signal.spreadPct) || 0,
    ivPct: Number(signal.greeks?.ivPct) || 0,
    delta: Number(signal.greeks?.delta) || 0,
    gamma: Number(signal.greeks?.gamma) || 0,
    theta: Number(signal.greeks?.theta) || 0,
    vega: Number(signal.greeks?.vega) || 0,
    volume: 0,
    openInterest: 0,
    preTradeStatus: 'APPROVED',
    isPaperTrade: pos.mode !== 'LIVE',
    orderId: pos.orderId,
    status: 'ACTIVE',
    mfe: 0,
    mae: 0,
    mfePct: 0,
    maePct: 0
  };
}
