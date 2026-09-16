// server/instrumentMaster.ts
// LEGACY (India / Zerodha-Kite) instrument resolver — NOT wired into the US app.
//
// MarineDrive US resolves instruments and option contracts from the Alpaca API
// (server/adapters/alpacaAdapter.ts). This module is retained only for the legacy
// India-specific resolver tests; it performs NO startup or periodic network
// fetch and must not be re-enabled for US trading.

export interface KiteInstrument {
  token: string;
  tradingsymbol: string;
  name: string;
  expiry: string;
  strike: number;
  tick_size: number;
  lot_size: number;
  instrument_type: string;
  segment: string;
  exchange: string;
}

const UNDERLYING_LOT_SIZES: Record<string, number> = {
  NIFTY: 25,
  BANKNIFTY: 15,
  FINNIFTY: 25,
  MIDCPNIFTY: 50,
  SENSEX: 10,
  BANKEX: 15
};

const UNDERLYING_ALIASES: Record<string, string> = {
  'NIFTY 50': 'NIFTY',
  'NIFTY50': 'NIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'NIFTYBANK': 'BANKNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NIFTYFINSERVICE': 'FINNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTYMIDSELECT': 'MIDCPNIFTY',
  'BSX': 'SENSEX'
};

function normalizeUnderlying(name: string): string {
  const u = (name || '').trim().toUpperCase();
  return UNDERLYING_ALIASES[u] || u;
}

let instrumentsList: KiteInstrument[] = [];
const exactSymbolMap = new Map<string, KiteInstrument>();
const optionsIndexMap = new Map<string, KiteInstrument[]>();
let lastFetchedAt: number = 0;
let isFetching: boolean = false;

export async function fetchAndIndexInstruments(): Promise<void> {
  if (isFetching) return;
  isFetching = true;
  console.log('[Instrument Master] Fetching official live instruments from Zerodha Kite API...');

  try {
    const [nfoRes, bfoRes, nseRes] = await Promise.all([
      fetch('https://api.kite.trade/instruments/NFO').then(r => r.ok ? r.text() : '').catch(() => ''),
      fetch('https://api.kite.trade/instruments/BFO').then(r => r.ok ? r.text() : '').catch(() => ''),
      fetch('https://api.kite.trade/instruments/NSE').then(r => r.ok ? r.text() : '').catch(() => '')
    ]);

    const combinedCsv = `${nfoRes}\n${bfoRes}\n${nseRes}`;
    const lines = combinedCsv.split('\n');
    const newInstruments: KiteInstrument[] = [];
    const newExactMap = new Map<string, KiteInstrument>();
    const newOptionsMap = new Map<string, KiteInstrument[]>();

    for (const line of lines) {
      if (!line || line.startsWith('instrument_token')) continue;
      const parts = line.split(',');
      if (parts.length < 12) continue;

      const rawName = parts[3].replace(/\"/g, '').trim().toUpperCase();
      const cleanName = normalizeUnderlying(rawName);
      const tradingsymbol = parts[2].trim().toUpperCase();
      const expiry = parts[5].trim();
      const strike = parseFloat(parts[6]) || 0;
      const tickSize = parseFloat(parts[7]) || 0.05;
      const lotSize = parseInt(parts[8], 10) || 1;
      const instrumentType = parts[9].trim().toUpperCase();
      const segment = parts[10].trim();
      const exchange = parts[11] ? parts[11].trim().toUpperCase() : 'NSE';

      const inst: KiteInstrument = {
        token: parts[0],
        tradingsymbol,
        name: cleanName,
        expiry,
        strike,
        tick_size: tickSize,
        lot_size: lotSize,
        instrument_type: instrumentType,
        segment,
        exchange
      };

      newInstruments.push(inst);
      newExactMap.set(tradingsymbol, inst);
      newExactMap.set(tradingsymbol.replace(/\s+/g, ''), inst);

      if (instrumentType === 'CE' || instrumentType === 'PE') {
        const keys = [
          `${cleanName}_${strike}_${instrumentType}`,
          `${rawName}_${strike}_${instrumentType}`
        ];
        for (const k of keys) {
          const existing = newOptionsMap.get(k) || [];
          existing.push(inst);
          newOptionsMap.set(k, existing);
        }
      }
    }

    // Sort option contracts by expiry ascending
    for (const [, list] of newOptionsMap.entries()) {
      list.sort((a, b) => (a.expiry || '').localeCompare(b.expiry || ''));
    }

    if (newInstruments.length > 0) {
      instrumentsList = newInstruments;
      exactSymbolMap.clear();
      for (const [k, v] of newExactMap.entries()) {
        exactSymbolMap.set(k, v);
      }
      optionsIndexMap.clear();
      for (const [k, v] of newOptionsMap.entries()) {
        optionsIndexMap.set(k, v);
      }
      lastFetchedAt = Date.now();
      console.log(`[Instrument Master] Successfully indexed ${instrumentsList.length} live instruments from Zerodha Kite.`);
    }
  } catch (err: any) {
    console.error('[Instrument Master] Failed to fetch instruments from Zerodha Kite:', err.message);
  } finally {
    isFetching = false;
  }
}

export function getInstrumentsStatus(): { count: number; lastFetchedAt: number; isReady: boolean } {
  return {
    count: instrumentsList.length,
    lastFetchedAt,
    isReady: instrumentsList.length > 0
  };
}

/**
 * Resolves the exact active Zerodha Kite Option Contract matching underlying, strike, optType, and expiry
 */
export function resolveExactOptionContract(
  underlying: string,
  strike: number,
  optType: 'CE' | 'PE',
  expiryDateStr?: string
): KiteInstrument | null {
  const norm = normalizeUnderlying(underlying);
  const type = optType.toUpperCase() as 'CE' | 'PE';
  const key = `${norm}_${strike}_${type}`;
  const candidates = optionsIndexMap.get(key);

  if (candidates && candidates.length > 0) {
    if (expiryDateStr) {
      const match = candidates.find(c => c.expiry === expiryDateStr);
      if (match) return match;
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const active = candidates.filter(c => !c.expiry || c.expiry >= todayIso);
    if (active.length > 0) {
      return active[0];
    }
    return candidates[0];
  }

  // Fallback to resolveZerodhaInstrument parser
  return resolveZerodhaInstrument(`${underlying} ${strike} ${type}`);
}

/**
 * Resolves ANY user/bot signal string into the exact live Zerodha Kite Instrument
 * Examples:
 *  - "NIFTY 24600 CE" -> { tradingsymbol: "NIFTY2681824600CE", exchange: "NFO", lot_size: 25, tick_size: 0.05 }
 *  - "FINNIFTY26AUG23750CE" -> exact or resolved near strike with valid lot size
 *  - "RELIANCE" -> { tradingsymbol: "RELIANCE", exchange: "NSE", lot_size: 1, tick_size: 0.10 }
 */
export function resolveZerodhaInstrument(inputSymbol: string, preferredExchange?: string): KiteInstrument | null {
  if (!inputSymbol) return null;
  const rawUpper = inputSymbol.trim().toUpperCase();
  const noSpace = rawUpper.replace(/\s+/g, '');

  // 1. Direct exact tradingsymbol match
  if (exactSymbolMap.has(noSpace)) {
    return exactSymbolMap.get(noSpace)!;
  }
  if (exactSymbolMap.has(rawUpper)) {
    return exactSymbolMap.get(rawUpper)!;
  }

  // 2. Parse Derivative Option Pattern: e.g. "NIFTY 24600 CE", "BANKNIFTY 52500 PE", "FINNIFTY26AUG23750CE"
  const optMatch = rawUpper.match(/^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|BANKEX)\s*(\d{4,5})\s*(CE|PE)$/i)
    || noSpace.match(/^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|BANKEX)(?:24|25|26|27)?(?:AUG|SEP|OCT|NOV|DEC|JAN|FEB|MAR|APR|MAY|JUN|JUL|\d{1,3})?(\d{4,5})(CE|PE)$/i);

  if (optMatch) {
    const rawUnderlying = optMatch[1].toUpperCase();
    const underlying = normalizeUnderlying(rawUnderlying);
    const strike = parseFloat(optMatch[2]);
    const optType = optMatch[3].toUpperCase();
    const key = `${underlying}_${strike}_${optType}`;

    const candidates = optionsIndexMap.get(key) || optionsIndexMap.get(`${rawUnderlying}_${strike}_${optType}`);
    if (candidates && candidates.length > 0) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const activeContracts = candidates.filter(c => !c.expiry || c.expiry >= todayIso);
      if (activeContracts.length > 0) {
        return activeContracts[0];
      }
      return candidates[0];
    }

    // 2b. If exact strike is not indexed, search for closest strike for this underlying & optType
    let bestMatch: KiteInstrument | null = null;
    let minDiff = Infinity;
    for (const [mapKey, list] of optionsIndexMap.entries()) {
      if (mapKey.startsWith(`${underlying}_`) && mapKey.endsWith(`_${optType}`)) {
        const parts = mapKey.split('_');
        const candidateStrike = parseFloat(parts[1]);
        if (!isNaN(candidateStrike)) {
          const diff = Math.abs(candidateStrike - strike);
          if (diff < minDiff && list.length > 0) {
            minDiff = diff;
            bestMatch = list[0];
          }
        }
      }
    }

    if (bestMatch && minDiff <= 500) {
      // Use the closest actual Zerodha option contract
      return bestMatch;
    }

    // 2c. Robust synthetic instrument generation for shadow/paper trades or newly listed strikes
    const defaultLotSize = UNDERLYING_LOT_SIZES[underlying] || 1;
    const defaultExchange = underlying === 'SENSEX' || underlying === 'BANKEX' ? 'BFO' : 'NFO';
    const syntheticInst: KiteInstrument = {
      token: `SYN_${noSpace}`,
      tradingsymbol: noSpace,
      name: underlying,
      expiry: new Date().toISOString().slice(0, 10),
      strike: strike,
      tick_size: 0.05,
      lot_size: defaultLotSize,
      instrument_type: optType,
      segment: `${defaultExchange}-OPT`,
      exchange: defaultExchange
    };

    exactSymbolMap.set(noSpace, syntheticInst);
    return syntheticInst;
  }

  // 3. Match Cash Equity: e.g. "RELIANCE", "TCS", "INFY", "HDFCBANK"
  const eqTargetExchange = preferredExchange === 'BSE' ? 'BSE' : 'NSE';
  const eqMatch = instrumentsList.find(i => 
    i.exchange === eqTargetExchange && 
    (i.tradingsymbol === noSpace || i.name === rawUpper || i.tradingsymbol === rawUpper)
  );
  if (eqMatch) return eqMatch;

  // 4. Any exchange cash equity fallback
  const anyEqMatch = instrumentsList.find(i => 
    (i.exchange === 'NSE' || i.exchange === 'BSE') && 
    (i.tradingsymbol === noSpace || i.tradingsymbol === rawUpper)
  );
  if (anyEqMatch) return anyEqMatch;

  // 5. Fallback equity generator for valid NSE/BSE cash tickers
  if (/^[A-Z0-9&-]{2,15}$/.test(noSpace)) {
    const fallbackEquity: KiteInstrument = {
      token: `EQ_${noSpace}`,
      tradingsymbol: noSpace,
      name: noSpace,
      expiry: '',
      strike: 0,
      tick_size: 0.05,
      lot_size: 1,
      instrument_type: 'EQ',
      segment: 'NSE',
      exchange: preferredExchange === 'BSE' ? 'BSE' : 'NSE'
    };
    exactSymbolMap.set(noSpace, fallbackEquity);
    return fallbackEquity;
  }

  return null;
}
