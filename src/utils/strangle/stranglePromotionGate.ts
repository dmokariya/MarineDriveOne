// src/utils/strangle/stranglePromotionGate.ts
// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero importers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
// Statistical promotion gate for strangle strategy

export interface StranglePerformanceRecord {
  date: string; // YYYY-MM-DD
  trades: number;
  netPnL: number;
}

export interface PromotionGateResult {
  promoted: boolean;
  reasons: string[];
  metrics: {
    totalTrades: number;
    calendarDays: number;
    uniqueTradingDays: number;
    maxSingleDayPnLContribution: number;
  };
}

const MIN_TRADES = 100;
const MIN_CALENDAR_DAYS = 14;
const MIN_UNIQUE_TRADING_DAYS = 10;
const MAX_SINGLE_DAY_PNL_PCT = 0.35; // 35%

export function evaluateStranglePromotionGate(
  records: StranglePerformanceRecord[],
  totalNetPnL: number
): PromotionGateResult {
  const reasons: string[] = [];
  const tradingDays = records.filter(r => r.trades > 0);
  const uniqueTradingDays = tradingDays.length;
  const calendarDays = records.length;
  const totalTrades = records.reduce((sum, r) => sum + r.trades, 0);

  // Calculate max single day P&L contribution
  let maxSingleDayPnL = 0;
  for (const day of tradingDays) {
    const contribution = Math.abs(day.netPnL) / Math.abs(totalNetPnL);
    maxSingleDayPnL = Math.max(maxSingleDayPnL, contribution);
  }

  if (totalTrades < MIN_TRADES) {
    reasons.push(`Insufficient trades: ${totalTrades} < ${MIN_TRADES}`);
  }

  if (calendarDays < MIN_CALENDAR_DAYS) {
    reasons.push(`Insufficient calendar days: ${calendarDays} < ${MIN_CALENDAR_DAYS}`);
  }

  if (uniqueTradingDays < MIN_UNIQUE_TRADING_DAYS) {
    reasons.push(`Insufficient unique trading days: ${uniqueTradingDays} < ${MIN_UNIQUE_TRADING_DAYS}`);
  }

  if (maxSingleDayPnL >= MAX_SINGLE_DAY_PNL_PCT) {
    reasons.push(`Single day P&L contribution ${(maxSingleDayPnL * 100).toFixed(1)}% exceeds ${MAX_SINGLE_DAY_PNL_PCT * 100}% threshold`);
  }

  return {
    promoted: reasons.length === 0,
    reasons,
    metrics: {
      totalTrades,
      calendarDays,
      uniqueTradingDays,
      maxSingleDayPnLContribution: maxSingleDayPnL
    }
  };
}