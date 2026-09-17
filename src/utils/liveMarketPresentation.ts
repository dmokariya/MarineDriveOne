import type { LiveTradeSignal } from '../types.js';
import { parseOptionContract } from './quoteLookup.js';
import { etDateKey, etMinutesOfDay, ET_TIMEZONE } from './etClock.js';

/** US equity/index options expire at 16:00 ET on their expiry date. DST-safe. */
const OPTION_EXPIRY_CUTOFF_MIN = 16 * 60;

/** True once the contract's expiry date/time (16:00 ET) has passed `now`. */
function isRibbonExpiryPast(expiry: unknown, now: number): boolean {
  const expiryDateStr = expiry ? String(expiry).slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDateStr)) return false; // unknown form: don't filter
  const nowEtDate = etDateKey(now);
  if (expiryDateStr < nowEtDate) return true;            // a prior calendar day in ET
  if (expiryDateStr > nowEtDate) return false;           // a future calendar day in ET
  return etMinutesOfDay(now) >= OPTION_EXPIRY_CUTOFF_MIN; // today: expired only after 16:00 ET
}

export { ET_TIMEZONE as LIVE_RIBBON_TZ };

export function canonicalMarketSymbol(value: string) {
  const symbol = value.toUpperCase().replace(/^(?:(?:NSE|BSE|NFO|BFO):)+/, '').replace(/\s+/g,'');
  return ({ NIFTY50:'NIFTY', NIFTYBANK:'BANKNIFTY', NIFTYFINSERVICE:'FINNIFTY', INDIAVIX:'VIX' } as Record<string,string>)[symbol] || symbol;
}

export function freshMarketQuote(quote: any, now = Date.now()) {
  return quote?.source === 'ALPACA_LIVE' && Number(quote.lastPrice)>0 &&
    Number(quote.timestampMs)>0 && Number(quote.timestampMs)<=now && now-Number(quote.timestampMs)<=10000;
}

export function liveIndexQuote(quotes: Record<string,any>, name: string, now = Date.now()) {
  const targetCanonical = canonicalMarketSymbol(name);
  return Object.entries(quotes).filter(([key, q]) => {
    const keyCanonical = canonicalMarketSymbol(key);
    const symCanonical = canonicalMarketSymbol(q?.tradingsymbol || q?.symbol || '');
    return (keyCanonical === targetCanonical || symCanonical === targetCanonical) && freshMarketQuote(q, now);
  }).sort((a,b)=>b[1].timestampMs-a[1].timestampMs)[0]?.[1];
}

export type RibbonExpiryFilter = 'ALL' | 'NEAR_WEEK' | 'MONTHLY';

export function buildLiveRibbonItems(
  underlying: string,
  spot: number,
  quotes: Record<string,any>,
  signals: LiveTradeSignal[],
  expiryFilterOrNow?: RibbonExpiryFilter | number,
  nowParam?: number
) {
  const expiryFilter: RibbonExpiryFilter = typeof expiryFilterOrNow === 'string' ? expiryFilterOrNow : 'NEAR_WEEK';
  const now = typeof expiryFilterOrNow === 'number' ? expiryFilterOrNow : (typeof nowParam === 'number' ? nowParam : Date.now());
  if (!(spot>0)) return [];
  const targetUnderlying = canonicalMarketSymbol(underlying);
  const unique = new Map<string,any>();

  for (const [key, q] of Object.entries(quotes)) {
    if (!freshMarketQuote(q, now)) continue;
    
    // Resolve contract properties either directly or via parseOptionContract
    let qUnderlying = q?.underlying ? canonicalMarketSymbol(q.underlying) : '';
    let qTradingsymbol = q?.tradingsymbol || (q?.instrumentType ? key : '');
    let qExpiry = q?.expiry;
    let qStrike = Number(q?.strike);
    let qType = q?.instrumentType;

    if (!qUnderlying || !qType || !(qStrike > 0)) {
      const parsed = parseOptionContract(qTradingsymbol || key);
      if (parsed.isOption && parsed.strike > 0) {
        qUnderlying = canonicalMarketSymbol(parsed.underlying);
        qTradingsymbol = qTradingsymbol || key;
        qStrike = parsed.strike;
        qType = parsed.optionType;
      }
    }

    if (qUnderlying !== targetUnderlying || !['CE', 'PE'].includes(qType) || !(qStrike > 0)) continue;

    // US options expire at 16:00 ET (not 15:30 IST). Filter only once that instant
    // has passed in ET, so an expiry-day contract stays on the ribbon through the
    // whole US session instead of vanishing at 06:00 ET.
    if (isRibbonExpiryPast(qExpiry, now)) continue;

    const tokenKey = String(q.instrumentToken || qTradingsymbol || key);
    unique.set(tokenKey, {
      ...q,
      tradingsymbol: qTradingsymbol,
      underlying: qUnderlying,
      strike: qStrike,
      instrumentType: qType,
      expiry: qExpiry || 'CURRENT'
    });
  }

  const all = [...unique.values()].sort((a,b)=>String(a.expiry).localeCompare(String(b.expiry)));
  const uniqueExpiries = Array.from(new Set(all.map(q => q.expiry))).filter(Boolean);
  
  let filtered = all;
  if (expiryFilter === 'NEAR_WEEK') {
    const nearExpiry = uniqueExpiries[0];
    filtered = nearExpiry ? all.filter(q => q.expiry === nearExpiry) : all;
  } else if (expiryFilter === 'MONTHLY') {
    // Last available expiry in ladder is typically the monthly expiry
    const monthlyExpiry = uniqueExpiries[uniqueExpiries.length - 1];
    filtered = monthlyExpiry ? all.filter(q => q.expiry === monthlyExpiry) : all;
  }

  return filtered.sort((a,b)=>Math.abs(a.strike-spot)-Math.abs(b.strike-spot))
    .slice(0,12).map(q=>{
      const signal = signals.find(s=>canonicalMarketSymbol(s.symbol)===canonicalMarketSymbol(q.tradingsymbol));
      return {
        sym: q.tradingsymbol,
        label: `${q.strike} ${q.instrumentType}${q.expiry && q.expiry !== 'CURRENT' ? ` · ${String(q.expiry).slice(0,10)}` : ''}`,
        type: q.instrumentType,
        moneyness: 'LIVE MASTER',
        ltp: q.lastPrice,
        changePct: q.changePct ?? 0,
        oi: q.oi || 0,
        totalBuyQty: q.depth?.buy?.reduce((s:number,d:any)=>s+d.quantity,0)||0,
        totalSellQty: q.depth?.sell?.reduce((s:number,d:any)=>s+d.quantity,0)||0,
        hasLiveQuote: true,
        signal,
        isMustTake: signal?.isMustTakeTrade,
        isAvoid: signal?.isBadTradeWarning,
        confluenceScore: signal?.goldenGateScore ?? 0,
        delta: signal?.greeks?.delta
      };
    });
}
