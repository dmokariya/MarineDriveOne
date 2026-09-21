import { TradeableContract, AssetCategory } from '../types';
import { getNearestWeeklyExpiry, getNearestMonthlyExpiry, calculateDynamicAtmStrike, buildOptionTradingSymbol, UNDERLYING_CONFIGS, ExpiryDetails } from '../utils/optionEngine';

export interface EquityDefinition {
  symbol: string;
  name: string;
  exchange: 'NASDAQ' | 'NYSE' | 'NYSE_ARCA' | 'CBOE';
  category: AssetCategory;
  lotSize: number;
  fnoLotSize: number;
  fnoStepSize: number;
  sector: string;
  baselineSpot: number;
}

export const TOP_LIQUID_EQUITIES: EquityDefinition[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 220 },
  { symbol: 'MSFT', name: 'Microsoft Corp.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 420 },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 140 },
  { symbol: 'TSLA', name: 'Tesla Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Automotive', baselineSpot: 250 },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Discretionary', baselineSpot: 190 },
  { symbol: 'META', name: 'Meta Platforms Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 500 },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 175 },
  { symbol: 'JPM', name: 'JPMorgan Chase & Co.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Financial Services', baselineSpot: 230 },
  { symbol: 'UNH', name: 'UnitedHealth Group Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Healthcare', baselineSpot: 580 },
  { symbol: 'HD', name: 'Home Depot Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Discretionary', baselineSpot: 390 },
  { symbol: 'PG', name: 'Procter & Gamble Co.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Staples', baselineSpot: 170 },
  { symbol: 'BAC', name: 'Bank of America Corp.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Financial Services', baselineSpot: 45 },
  { symbol: 'XOM', name: 'Exxon Mobil Corp.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Energy', baselineSpot: 115 },
  { symbol: 'JNJ', name: 'Johnson & Johnson', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Healthcare', baselineSpot: 155 },
  { symbol: 'V', name: 'Visa Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Financial Services', baselineSpot: 310 },
  { symbol: 'WMT', name: 'Walmart Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Staples', baselineSpot: 85 },
  { symbol: 'MA', name: 'Mastercard Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Financial Services', baselineSpot: 520 },
  { symbol: 'DIS', name: 'Walt Disney Co.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Communication', baselineSpot: 115 },
  { symbol: 'PFE', name: 'Pfizer Inc.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Healthcare', baselineSpot: 28 },
  { symbol: 'KO', name: 'Coca-Cola Co.', exchange: 'NYSE', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Staples', baselineSpot: 68 },
  { symbol: 'NFLX', name: 'Netflix Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Communication', baselineSpot: 700 },
  { symbol: 'AMD', name: 'Advanced Micro Devices', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 170 },
  { symbol: 'COST', name: 'Costco Wholesale Corp.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Consumer Staples', baselineSpot: 950 },
  { symbol: 'AVGO', name: 'Broadcom Inc.', exchange: 'NASDAQ', category: 'EQUITY_INTRADAY', lotSize: 1, fnoLotSize: 100, fnoStepSize: 1, sector: 'Technology', baselineSpot: 1800 },
];

export const DEFAULT_UNDERLYING_SPOTS: Record<string, number> = {
  SPY: 580,
  QQQ: 510,
  DIA: 440,
  IWM: 220,
  XLK: 230,
  XLF: 48,
  VIX: 18.5,
  AAPL: 220,
  MSFT: 420,
  NVDA: 140,
  TSLA: 250,
  AMZN: 190,
  META: 500,
  GOOGL: 175,
  JPM: 230,
  UNH: 580,
  HD: 390,
  PG: 170,
  BAC: 45,
  XOM: 115,
  JNJ: 155,
  V: 310,
  WMT: 85,
  MA: 520,
  DIS: 115,
  PFE: 28,
  KO: 68,
  NFLX: 700,
  AMD: 170,
  COST: 950,
  AVGO: 1800,
};

/**
 * Dynamically generates Option Contracts (ITM2, ITM1, ATM, OTM1, OTM2) for an underlying
 * using the LIVE spot price and the actual upcoming weekly expiry date.
 */
export function generateDynamicOptionLadder(
  underlying: string,
  spotPrice: number,
  expiryInfoParam?: ExpiryDetails
): TradeableContract[] {
  const norm = underlying.toUpperCase().trim();
  const eqDef = TOP_LIQUID_EQUITIES.find(e => e.symbol === norm);
  const config = UNDERLYING_CONFIGS[norm] || {
    stepSize: eqDef?.fnoStepSize || 1,
    exchange: 'CBOE',
    lotSize: eqDef?.fnoLotSize || 100
  };
  const step = config.stepSize;
  const exchange = config.exchange as 'CBOE' | 'NASDAQ';
  const lotSize = config.lotSize;

  const expiryInfo = expiryInfoParam || getNearestWeeklyExpiry(norm);
  const expiryDisplay = expiryInfo.displayStr;
  const atmStrike = Math.round(spotPrice / step) * step;

  let category: AssetCategory = 'SPY_FNO' as AssetCategory;
  if (norm === 'SPY') category = 'SPY_FNO' as AssetCategory;
  else if (norm === 'QQQ') category = 'QQQ_FNO' as AssetCategory;
  else if (norm === 'DIA') category = 'DIA_FNO' as AssetCategory;
  else if (norm === 'IWM') category = 'IWM_FNO' as AssetCategory;
  else if (!['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'].includes(norm)) category = 'STOCK_FNO' as AssetCategory;

  const strikes = [
    { offset: -2 * step, moneynessCE: 'ITM' as const, moneynessPE: 'OTM' as const },
    { offset: -1 * step, moneynessCE: 'ITM' as const, moneynessPE: 'OTM' as const },
    { offset: 0, moneynessCE: 'ATM' as const, moneynessPE: 'ATM' as const },
    { offset: 1 * step, moneynessCE: 'OTM' as const, moneynessPE: 'ITM' as const },
    { offset: 2 * step, moneynessCE: 'OTM' as const, moneynessPE: 'ITM' as const }
  ];

  const contracts: TradeableContract[] = [];

  for (const s of strikes) {
    const strikePrice = atmStrike + s.offset;

    // CE -> CALL, PE -> PUT (keep CE/PE for compat, US uses CALL/PUT)
    const ceSymbol = buildOptionTradingSymbol(norm, strikePrice, 'CE', expiryInfo);
    contracts.push({
      symbol: ceSymbol,
      tradingsymbol: ceSymbol,
      exchange,
      category,
      lotSize,
      lastPrice: 0,
      strikePrice,
      optionType: 'CE',
      expiry: expiryDisplay,
      moneyness: s.moneynessCE,
      isAtmNearStrike: true
    });

    const peSymbol = buildOptionTradingSymbol(norm, strikePrice, 'PE', expiryInfo);
    contracts.push({
      symbol: peSymbol,
      tradingsymbol: peSymbol,
      exchange,
      category,
      lotSize,
      lastPrice: 0,
      strikePrice,
      optionType: 'PE',
      expiry: expiryDisplay,
      moneyness: s.moneynessPE,
      isAtmNearStrike: true
    });
  }

  return contracts;
}

// Memoize the contract universe: it is derived purely from the index spots and is
// recomputed on every SniperHub render AND inside every 15s funnel scan. With the
// 3s quote poll, that is hundreds of object allocations per second for an identical
// result. Cache keyed on the spot tuple (PERF-008).
let memoizedContracts: TradeableContract[] | null = null;
let memoizedContractsKey = '';
function contractsCacheKey(spotIndices?: Record<string, number>): string {
  // Only the spots that drive the ladders matter; order is fixed.
  return ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF']
    .map((k) => `${k}:${spotIndices?.[k] ?? ''}`)
    .join('|');
}

/**
 * The weekly expiry one week after `expiry`. Used to preserve expiry-class breadth
 * during the week whose Friday is also the monthly anchor (weekly == monthly), when
 * the weekly+monthly ladders would otherwise collapse to a single expiry.
 */
function nextWeeklyAfter(expiry: ExpiryDetails): ExpiryDetails {
  const ref = new Date(Date.parse(`${expiry.expiryDateStr}T16:00:00Z`) + 86400000);
  return getNearestWeeklyExpiry('SPY', ref);
}

/**
 * Builds the complete dynamic contract universe using actual live spots and current weekly/monthly expiries.
 */
export function getDynamicTradeableContracts(spotIndices?: Record<string, number>): TradeableContract[] {
  const spySpot = spotIndices?.['SPY'] || DEFAULT_UNDERLYING_SPOTS.SPY;
  const qqqSpot = spotIndices?.['QQQ'] || DEFAULT_UNDERLYING_SPOTS.QQQ;
  const diaSpot = spotIndices?.['DIA'] || DEFAULT_UNDERLYING_SPOTS.DIA;
  const iwmSpot = spotIndices?.['IWM'] || DEFAULT_UNDERLYING_SPOTS.IWM;
  const xlkSpot = spotIndices?.['XLK'] || DEFAULT_UNDERLYING_SPOTS.XLK;
  const xlfSpot = spotIndices?.['XLF'] || DEFAULT_UNDERLYING_SPOTS.XLF;

  const spyWeeklyExpiry = getNearestWeeklyExpiry('SPY');
  const spyMonthlyExpiry = getNearestMonthlyExpiry('SPY');
  const qqqWeeklyExpiry = getNearestWeeklyExpiry('QQQ');
  const qqqMonthlyExpiry = getNearestMonthlyExpiry('QQQ');

  const spyWeeklyOptions = generateDynamicOptionLadder('SPY', spySpot, spyWeeklyExpiry);
  const spyMonthlyOptions = generateDynamicOptionLadder('SPY', spySpot, spyMonthlyExpiry);
  const qqqWeeklyOptions = generateDynamicOptionLadder('QQQ', qqqSpot, qqqWeeklyExpiry);
  const qqqMonthlyOptions = generateDynamicOptionLadder('QQQ', qqqSpot, qqqMonthlyExpiry);

  // Expiry-week collision: when the nearest weekly IS the monthly anchor, the
  // weekly+monthly ladders dedupe to one expiry and Shadow loses an expiry class.
  // Add the NEXT weekly so SPY/QQQ always span >= 2 distinct expiries (still well
  // within the 250-symbol quote cap — see test/quoteCoverage.ts).
  const spyBreadthOptions = spyWeeklyExpiry.expiryDateStr === spyMonthlyExpiry.expiryDateStr
    ? generateDynamicOptionLadder('SPY', spySpot, nextWeeklyAfter(spyWeeklyExpiry))
    : [];
  const qqqBreadthOptions = qqqWeeklyExpiry.expiryDateStr === qqqMonthlyExpiry.expiryDateStr
    ? generateDynamicOptionLadder('QQQ', qqqSpot, nextWeeklyAfter(qqqWeeklyExpiry))
    : [];
  const diaOptions = generateDynamicOptionLadder('DIA', diaSpot);
  const iwmOptions = generateDynamicOptionLadder('IWM', iwmSpot);
  const xlkOptions = generateDynamicOptionLadder('XLK', xlkSpot);
  const xlfOptions = generateDynamicOptionLadder('XLF', xlfSpot);

  const stockOptionContracts: TradeableContract[] = [];
  // Generate option ladders for the most liquid US equities. Capped at 13 so the
  // full request universe stays under the 250-symbol quote cap (see
  // test/quoteCoverage.ts): 6 index underlyings + 13 stock option ladders + 24
  // cash equities ≈ 234 symbols + core spots. Every contract is a real OCC-tradeable
  // US option (not a cosmetic label).
  TOP_LIQUID_EQUITIES.slice(0, 13).forEach((eq) => {
    const eqSpot = spotIndices?.[eq.symbol] || eq.baselineSpot;
    if (eqSpot && eq.fnoLotSize && eq.fnoStepSize) {
      const stockLadder = generateDynamicOptionLadder(eq.symbol, eqSpot);
      stockOptionContracts.push(...stockLadder);
    }
  });

  const equityContracts: TradeableContract[] = TOP_LIQUID_EQUITIES.map((eq) => ({
    symbol: eq.symbol,
    tradingsymbol: eq.symbol,
    exchange: eq.exchange,
    category: eq.category,
    lotSize: eq.lotSize,
    lastPrice: 0,
    isAtmNearStrike: true
  }));

  const seenSymbols = new Set<string>();
  const combined: TradeableContract[] = [];

  for (const c of [
    ...spyWeeklyOptions,
    ...spyMonthlyOptions,
    ...spyBreadthOptions,
    ...qqqWeeklyOptions,
    ...qqqMonthlyOptions,
    ...qqqBreadthOptions,
    ...diaOptions,
    ...iwmOptions,
    ...xlkOptions,
    ...xlfOptions,
    ...stockOptionContracts,
    ...equityContracts
  ]) {
    if (!seenSymbols.has(c.symbol)) {
      seenSymbols.add(c.symbol);
      combined.push(c);
    }
  }

  return combined;
}

/**
 * Memoized wrapper around `getDynamicTradeableContracts`. Returns the cached
 * universe when the index spots are unchanged; rebuilds otherwise.
 */
export function getDynamicTradeableContractsMemo(spotIndices?: Record<string, number>): TradeableContract[] {
  const key = contractsCacheKey(spotIndices);
  if (memoizedContracts && memoizedContractsKey === key) return memoizedContracts;
  memoizedContractsKey = key;
  memoizedContracts = getDynamicTradeableContracts(spotIndices);
  return memoizedContracts;
}

// Initial tradeable universe generated dynamically with current expiries
export const TRADEABLE_CONTRACTS: TradeableContract[] = getDynamicTradeableContracts();
export const EXPANDED_EQUITIES_UNIVERSE = TOP_LIQUID_EQUITIES;
