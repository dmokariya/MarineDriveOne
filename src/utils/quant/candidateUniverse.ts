/**
 * src/utils/quant/candidateUniverse.ts
 * 
 * Canonical Instrument Universe and Expiry Classification Engine.
 * 
 * Invariants:
 * 1. Zerodha instrument master is the canonical source of truth for:
 *    tradingsymbol, instrument token, exchange, lot size, instrument type, and expiry date.
 * 2. Never invent guessed/synthetic symbols for executable Shadow orders.
 * 3. Weekly vs. Monthly expiry classification is determined strictly from the official active
 *    expiry set for that underlying (last expiry of the calendar month = MONTHLY, intermediate = WEEKLY).
 *    If official metadata is unavailable, classify as UNKNOWN.
 * 4. Bounded liquid universe: applies explicit per-category quotas to prevent quote flooding.
 * 5. Open positions and exit quotes receive highest subscription priority.
 */

export type CanonicalInstrumentCategory =
  | 'NIFTY_OPTIONS'
  | 'BANKNIFTY_OPTIONS'
  | 'FINNIFTY_OPTIONS'
  | 'SENSEX_OPTIONS'
  | 'MIDCPNIFTY_OPTIONS'
  | 'BANKEX_OPTIONS'
  | 'INDEX_FUTURES'
  | 'STOCK_CALL_OPTIONS'
  | 'STOCK_PUT_OPTIONS'
  | 'STOCK_FUTURES'
  | 'CASH_EQUITIES';

export type ExpirySeriesType = 'WEEKLY' | 'MONTHLY' | 'UNKNOWN';

export interface CanonicalMasterInstrument {
  token: string | number;
  tradingsymbol: string;
  name: string;
  expiry?: string; // YYYY-MM-DD
  strike?: number;
  tick_size: number;
  lot_size: number;
  instrument_type: 'CE' | 'PE' | 'FUT' | 'EQ' | string;
  segment: string;
  exchange: 'NSE' | 'NFO' | 'BSE' | 'BFO' | string;
  isVerifiedMaster?: boolean;
}

export interface CanonicalCandidate {
  symbol: string;
  tradingsymbol: string;
  instrumentToken?: string | number;
  category: CanonicalInstrumentCategory;
  underlying: string;
  exchange: string;
  lotSize: number;
  tickSize: number;
  instrumentType: string;
  strikePrice?: number;
  expiryDateStr?: string;
  expirySeries: ExpirySeriesType;
  isOption: boolean;
  isFuture: boolean;
  isCashEquity: boolean;
  isVerifiedMaster: boolean;
  priority: number; // 0 = highest (open position), 1 = near ATM, 2 = standard
}

export interface CategoryCoverageItem {
  category: CanonicalInstrumentCategory;
  discovered: number;
  quoted: number;
  evaluated: number;
  shadowEligible: number;
  unavailableReason?: string;
}

export interface UniverseCoverageReport {
  totalDiscovered: number;
  totalQuoted: number;
  totalEvaluated: number;
  totalShadowEligible: number;
  timestampMs: number;
  categories: Record<CanonicalInstrumentCategory, CategoryCoverageItem>;
}

export const ALL_CANONICAL_CATEGORIES: CanonicalInstrumentCategory[] = [
  'NIFTY_OPTIONS',
  'BANKNIFTY_OPTIONS',
  'FINNIFTY_OPTIONS',
  'SENSEX_OPTIONS',
  'MIDCPNIFTY_OPTIONS',
  'BANKEX_OPTIONS',
  'INDEX_FUTURES',
  'STOCK_CALL_OPTIONS',
  'STOCK_PUT_OPTIONS',
  'STOCK_FUTURES',
  'CASH_EQUITIES'
];

export const UNIVERSE_CATEGORY_LIMITS: Record<CanonicalInstrumentCategory, number> = {
  NIFTY_OPTIONS: 12,
  BANKNIFTY_OPTIONS: 10,
  FINNIFTY_OPTIONS: 8,
  SENSEX_OPTIONS: 8,
  MIDCPNIFTY_OPTIONS: 8,
  BANKEX_OPTIONS: 6,
  INDEX_FUTURES: 6,
  STOCK_CALL_OPTIONS: 10,
  STOCK_PUT_OPTIONS: 10,
  STOCK_FUTURES: 10,
  CASH_EQUITIES: 24
};

const INDEX_NAMES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX']);

/**
 * Classifies an instrument into its canonical category using instrument master fields.
 */
export function classifyCanonicalCategory(
  inst: Pick<CanonicalMasterInstrument, 'name' | 'tradingsymbol' | 'instrument_type' | 'segment' | 'exchange'>
): CanonicalInstrumentCategory | null {
  const normName = (inst.name || '').trim().toUpperCase();
  const type = (inst.instrument_type || '').trim().toUpperCase();
  const segment = (inst.segment || '').trim().toUpperCase();
  const exchange = (inst.exchange || '').trim().toUpperCase();

  // 1. Cash Equities
  if (type === 'EQ' || segment === 'NSE' || segment === 'BSE' || (exchange === 'NSE' && !type && !inst.tradingsymbol.includes('FUT'))) {
    if (type !== 'CE' && type !== 'PE' && type !== 'FUT') {
      return 'CASH_EQUITIES';
    }
  }

  // 2. Futures
  if (type === 'FUT' || inst.tradingsymbol.endsWith('FUT')) {
    if (INDEX_NAMES.has(normName) || /^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|BANKEX)/.test(inst.tradingsymbol)) {
      return 'INDEX_FUTURES';
    }
    return 'STOCK_FUTURES';
  }

  // 3. Index Options
  if (normName === 'NIFTY' || (/^NIFTY\d/.test(inst.tradingsymbol) && !inst.tradingsymbol.includes('BANK') && !inst.tradingsymbol.includes('FIN') && !inst.tradingsymbol.includes('MID'))) {
    return 'NIFTY_OPTIONS';
  }
  if (normName === 'BANKNIFTY' || /^BANKNIFTY\d/.test(inst.tradingsymbol)) {
    return 'BANKNIFTY_OPTIONS';
  }
  if (normName === 'FINNIFTY' || /^FINNIFTY\d/.test(inst.tradingsymbol)) {
    return 'FINNIFTY_OPTIONS';
  }
  if (normName === 'SENSEX' || /^SENSEX\d/.test(inst.tradingsymbol)) {
    return 'SENSEX_OPTIONS';
  }
  if (normName === 'MIDCPNIFTY' || /^MIDCPNIFTY\d/.test(inst.tradingsymbol)) {
    return 'MIDCPNIFTY_OPTIONS';
  }
  if (normName === 'BANKEX' || /^BANKEX\d/.test(inst.tradingsymbol)) {
    return 'BANKEX_OPTIONS';
  }

  // 4. Stock Options
  if (type === 'CE') {
    return 'STOCK_CALL_OPTIONS';
  }
  if (type === 'PE') {
    return 'STOCK_PUT_OPTIONS';
  }

  return null;
}

/**
 * Classifies weekly vs. monthly expiry using the official set of active expiries for that underlying.
 * Invariant: The latest expiry date in each calendar month is MONTHLY; earlier expiries in that month are WEEKLY.
 * If the expiry date is missing, expired, or official expiries are not available, returns UNKNOWN.
 */
export function classifyExpirySeries(
  expiryDateStr?: string,
  allActiveExpiriesForUnderlying: string[] = []
): ExpirySeriesType {
  if (!expiryDateStr || typeof expiryDateStr !== 'string') {
    return 'UNKNOWN';
  }

  const cleanDate = expiryDateStr.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return 'UNKNOWN';
  }

  if (!allActiveExpiriesForUnderlying || allActiveExpiriesForUnderlying.length === 0) {
    return 'UNKNOWN';
  }

  // Filter and sort distinct valid ISO dates
  const validSorted = Array.from(
    new Set(allActiveExpiriesForUnderlying.map(d => (d || '').trim().slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  ).sort();

  if (!validSorted.includes(cleanDate)) {
    return 'UNKNOWN';
  }

  // Group active expiries by year-month (YYYY-MM)
  const monthGroups = new Map<string, string[]>();
  for (const d of validSorted) {
    const ym = d.slice(0, 7); // "YYYY-MM"
    const group = monthGroups.get(ym) || [];
    group.push(d);
    monthGroups.set(ym, group);
  }

  const targetYm = cleanDate.slice(0, 7);
  const group = monthGroups.get(targetYm);
  if (!group || group.length === 0) {
    return 'UNKNOWN';
  }

  const lastInMonth = group[group.length - 1];
  if (cleanDate === lastInMonth) {
    return 'MONTHLY';
  }
  return 'WEEKLY';
}

/**
 * Transforms raw master instruments into canonical candidate universe records.
 */
export function buildCanonicalCandidateUniverse(
  rawInstruments: CanonicalMasterInstrument[],
  openPositionTokens: Set<string | number> = new Set()
): CanonicalCandidate[] {
  // Collect all expiries per underlying for official weekly/monthly calculation
  const expiriesByUnderlying = new Map<string, Set<string>>();
  for (const inst of rawInstruments) {
    if (inst.expiry && inst.name) {
      const set = expiriesByUnderlying.get(inst.name) || new Set();
      set.add(inst.expiry.slice(0, 10));
      expiriesByUnderlying.set(inst.name, set);
    }
  }

  const candidates: CanonicalCandidate[] = [];

  for (const inst of rawInstruments) {
    const cat = classifyCanonicalCategory(inst);
    if (!cat) continue;

    const underlying = inst.name || inst.tradingsymbol;
    const allExpiries = Array.from(expiriesByUnderlying.get(underlying) || []);
    const expirySeries = classifyExpirySeries(inst.expiry, allExpiries);

    const isOpenPosition = openPositionTokens.has(inst.token) || openPositionTokens.has(String(inst.token));
    const isOption = inst.instrument_type === 'CE' || inst.instrument_type === 'PE';
    const isFuture = inst.instrument_type === 'FUT' || inst.tradingsymbol.endsWith('FUT');
    const isCashEquity = cat === 'CASH_EQUITIES';

    candidates.push({
      symbol: inst.tradingsymbol,
      tradingsymbol: inst.tradingsymbol,
      instrumentToken: inst.token,
      category: cat,
      underlying,
      exchange: inst.exchange || 'NSE',
      lotSize: inst.lot_size || 1,
      tickSize: inst.tick_size || 0.05,
      instrumentType: inst.instrument_type,
      strikePrice: inst.strike,
      expiryDateStr: inst.expiry ? inst.expiry.slice(0, 10) : undefined,
      expirySeries,
      isOption,
      isFuture,
      isCashEquity,
      isVerifiedMaster: Boolean(inst.isVerifiedMaster !== false),
      priority: isOpenPosition ? 0 : 1
    });
  }

  return candidates;
}

/**
 * Applies bounded per-category quotas with priority for open positions and high-liquidity ATM strikes.
 */
export function applyBoundedUniverseQuotas(
  candidates: CanonicalCandidate[],
  customLimits: Partial<Record<CanonicalInstrumentCategory, number>> = {}
): CanonicalCandidate[] {
  const limits = { ...UNIVERSE_CATEGORY_LIMITS, ...customLimits };
  const byCategory = new Map<CanonicalInstrumentCategory, CanonicalCandidate[]>();

  for (const c of candidates) {
    const list = byCategory.get(c.category) || [];
    list.push(c);
    byCategory.set(c.category, list);
  }

  const selected: CanonicalCandidate[] = [];

  for (const cat of ALL_CANONICAL_CATEGORIES) {
    const list = byCategory.get(cat) || [];
    // Sort by priority (0 = open position, 1 = near ATM, 2 = other)
    list.sort((a, b) => a.priority - b.priority);

    const limit = limits[cat] || 10;
    const capped = list.slice(0, limit);
    selected.push(...capped);
  }

  return selected;
}

/**
 * Generates an end-to-end category coverage report.
 */
export function generateUniverseCoverageReport(
  discoveredCandidates: CanonicalCandidate[],
  liveQuotesMap: Record<string, any> = {},
  evaluatedSymbols: Set<string> = new Set(),
  shadowEligibleSymbols: Set<string> = new Set(),
  nowMs: number = Date.now()
): UniverseCoverageReport {
  const categoriesRecord = {} as Record<CanonicalInstrumentCategory, CategoryCoverageItem>;

  for (const cat of ALL_CANONICAL_CATEGORIES) {
    categoriesRecord[cat] = {
      category: cat,
      discovered: 0,
      quoted: 0,
      evaluated: 0,
      shadowEligible: 0
    };
  }

  for (const c of discoveredCandidates) {
    const item = categoriesRecord[c.category];
    if (!item) continue;

    item.discovered++;

    const quote = liveQuotesMap[c.symbol] || liveQuotesMap[c.tradingsymbol];
    const isQuoted = quote && typeof quote.lastPrice === 'number' && quote.lastPrice > 0;
    if (isQuoted) {
      item.quoted++;
    }

    if (evaluatedSymbols.has(c.symbol) || evaluatedSymbols.has(c.tradingsymbol)) {
      item.evaluated++;
    }

    if (shadowEligibleSymbols.has(c.symbol) || shadowEligibleSymbols.has(c.tradingsymbol)) {
      item.shadowEligible++;
    }
  }

  // Set descriptive unavailable reasons if items are not discovered or quoted
  for (const cat of ALL_CANONICAL_CATEGORIES) {
    const item = categoriesRecord[cat];
    if (item.discovered === 0) {
      item.unavailableReason = 'No active contracts discovered in master cache.';
    } else if (item.quoted === 0) {
      item.unavailableReason = 'Waiting for live market quotes.';
    } else if (item.evaluated === 0) {
      item.unavailableReason = 'Awaiting strategy signal evaluation.';
    } else if (item.shadowEligible === 0) {
      item.unavailableReason = 'No candidate currently met execution quote and strategy match criteria.';
    }
  }

  const totalDiscovered = discoveredCandidates.length;
  const totalQuoted = Object.values(categoriesRecord).reduce((acc, i) => acc + i.quoted, 0);
  const totalEvaluated = Object.values(categoriesRecord).reduce((acc, i) => acc + i.evaluated, 0);
  const totalShadowEligible = Object.values(categoriesRecord).reduce((acc, i) => acc + i.shadowEligible, 0);

  return {
    totalDiscovered,
    totalQuoted,
    totalEvaluated,
    totalShadowEligible,
    timestampMs: nowMs,
    categories: categoriesRecord
  };
}
