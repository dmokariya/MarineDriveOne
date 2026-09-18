// src/utils/usTransactionCosts.ts
// US F&O Transaction Cost Model (SEC/FINRA/TAF/OCC + Alpaca $0 commission)
// Replaces calculateTransactionCosts for US market

export type USMarketSegment = 'OPTION' | 'FUTURE' | 'EQUITY_INTRADAY';
export type USExchange = 'NASDAQ' | 'NYSE' | 'NYSE_ARCA' | 'CBOE' | 'AMEX' | 'OPRA' | 'IEX' | 'SIP';

export interface USTransactionCosts {
  brokerageUSD: number;
  secFeeUSD: number;
  tafFeeUSD: number;
  occFeeUSD: number;
  exchangeFeeUSD: number;
  totalCostUSD: number;
}

const US_EXCHANGES: USExchange[] = ['NASDAQ', 'NYSE', 'NYSE_ARCA', 'CBOE', 'AMEX', 'OPRA', 'IEX', 'SIP'];

/**
 * Determines if an exchange is a US exchange
 */
export function isUSExchange(exchange: string): boolean {
  return US_EXCHANGES.includes(exchange.toUpperCase() as USExchange);
}

/**
 * Calculates US F&O regulatory fees and transaction charges
 * SEC Fee (Section 31): 0.00278% of sell turnover
 * FINRA TAF: $0.000166 per share (equity) / per contract (options)
 * OCC Fee: $0.20 per contract (options only)
 * Exchange fees: vary by exchange (included in SEC/TAF for simplicity)
 * Alpaca commission: $0
 */
export function calculateUSFnoTransactionCosts(
  entryPrice: number,
  exitPrice: number,
  quantity: number,
  segment: USMarketSegment = 'OPTION',
  exchange: USExchange = 'OPRA'
): USTransactionCosts {
  const buyTurnover = Math.max(0, entryPrice * quantity);
  const sellTurnover = Math.max(0, exitPrice * quantity);

  // Alpaca $0 commission
  const brokerageUSD = 0;

  // SEC Section 31 fee: 0.00278% of sell turnover (subject to annual adjustment)
  const secRate = 0.0000278;
  const secFeeUSD = +(sellTurnover * secRate).toFixed(4);

  // FINRA Trading Activity Fee (TAF): equity $0.000166/share; options $0.00244/contract.
  // `quantity` is canonical SHARES, so options convert to contracts (÷100) before the
  // per-contract rate (previously the per-share rate was applied to option shares,
  // overstating option TAF ~6.8x).
  const tafFeeUSD = segment === 'EQUITY_INTRADAY'
    ? +(quantity * 0.000166).toFixed(4)
    : +(Math.ceil(quantity / 100) * 0.00244).toFixed(4);

  // OCC Options Clearing Fee: $0.20 per contract (options only)
  const occPerContract = 0.20;
  const occFeeUSD = segment === 'OPTION' ? +(Math.ceil(quantity / 100) * occPerContract).toFixed(2) : 0;

  // Exchange fees are included in SEC/TAF for US market
  const exchangeFeeUSD = 0;

  const totalCostUSD = +(brokerageUSD + secFeeUSD + tafFeeUSD + occFeeUSD + exchangeFeeUSD).toFixed(4);

  return {
    brokerageUSD,
    secFeeUSD,
    tafFeeUSD,
    occFeeUSD,
    exchangeFeeUSD,
    totalCostUSD
  };
}

/**
 * Calculates net P&L after US transaction costs
 */
export function calculateNetPnLUSD(
  entryPrice: number,
  exitPrice: number,
  quantity: number,
  direction: 'BUY' | 'SELL',
  segment: USMarketSegment = 'OPTION',
  exchange: USExchange = 'OPRA'
): { grossPnLUSD: number; netPnLUSD: number; costsUSD: USTransactionCosts } {
  const grossPnLUSD = direction === 'BUY'
    ? (exitPrice - entryPrice) * quantity
    : (entryPrice - exitPrice) * quantity;

  const costs = calculateUSFnoTransactionCosts(entryPrice, exitPrice, quantity, segment, exchange);
  const netPnLUSD = +(grossPnLUSD - costs.totalCostUSD).toFixed(4);

  return { grossPnLUSD, netPnLUSD, costsUSD: costs };
}

/**
 * Converts legacy INR cost structure to USD (for backwards compatibility during migration)
 */
export function convertINRCostsToUSD(inrCosts: {
  brokerageINR: number;
  sttINR: number;
  exchangeFeeINR: number;
  gstINR: number;
  sebiFeeINR: number;
  stampDutyINR: number;
  totalCostINR: number;
}): USTransactionCosts {
  const USD_PER_INR = 1 / 83; // Approximate rate, should come from FX feed
  return {
    brokerageUSD: +(inrCosts.brokerageINR * USD_PER_INR).toFixed(4),
    secFeeUSD: +(inrCosts.sttINR * USD_PER_INR).toFixed(4),
    tafFeeUSD: +(inrCosts.exchangeFeeINR * USD_PER_INR).toFixed(4),
    occFeeUSD: 0,
    exchangeFeeUSD: 0,
    totalCostUSD: +(inrCosts.totalCostINR * USD_PER_INR).toFixed(4)
  };
}