// src/utils/alpacaEntryResolution.ts
// Maps a MarineDrive LiveTradeSignal to a broker-native Alpaca order request.
// US options are converted to OCC symbols (SPY250228C00580000); equities pass
// their ticker through. Fails closed (ok:false + reason) whenever the option
// identity is incomplete, so a wrong-contract order can never be dispatched.

import type { LiveTradeSignal } from '../types';
import { parseContractSymbol } from './quant/symbolParser';
import { buildOCCSymbol } from './occOptionParser';
import { AlpacaOrderRequest, toAlpacaSide } from './alpacaOrderApi';

export interface AlpacaEntryResolution {
  ok: boolean;
  reason?: string;
  order?: AlpacaOrderRequest;
}

/** Default sizing: one option contract (100 shares via Alpaca multiplier). */
export const US_OPTION_DEFAULT_CONTRACTS = 1;
/** Default sizing: one share. Actual sizing is applied by the caller (risk governor). */
export const US_EQUITY_DEFAULT_SHARES = 1;

export function resolveAlpacaEntryRequest(
  signal: LiveTradeSignal,
  options?: { midPrice?: number }
): AlpacaEntryResolution {
  const parsed = parseContractSymbol(signal.symbol);
  const style = signal.optionStyle;
  const isOption =
    style === 'CALL' || style === 'PUT' || (style === undefined && parsed.isOption);
  const side = toAlpacaSide(signal.direction);

  if (!isOption) {
    const ticker = (signal.underlyingSymbol || parsed.underlying || signal.symbol)
      .toUpperCase()
      .replace(/\s+/g, '');
    if (!ticker) return { ok: false, reason: 'Equity signal missing symbol' };
    return {
      ok: true,
      order: {
        symbol: ticker,
        qty: US_EQUITY_DEFAULT_SHARES,
        side,
        type: 'market',
        time_in_force: 'day',
      },
    };
  }

  const expiryDate = signal.expiryDate;
  if (!expiryDate) {
    return { ok: false, reason: 'Option signal missing expiry date (cannot build OCC symbol)' };
  }
  const strike = parsed.strike;
  if (!(strike > 0)) {
    return { ok: false, reason: 'Option signal missing valid strike' };
  }
  const underlying = (signal.underlyingSymbol || parsed.underlying).toUpperCase().trim();
  if (!underlying) return { ok: false, reason: 'Option signal missing underlying' };

  const optionType: 'call' | 'put' =
    style === 'PUT' ? 'put' : style === 'CALL' ? 'call' : parsed.optionType === 'PE' ? 'put' : 'call';

  let occ: string;
  try {
    occ = buildOCCSymbol(underlying, new Date(`${expiryDate}T16:00:00Z`), optionType, strike);
  } catch {
    return { ok: false, reason: 'Failed to build OCC symbol from option signal' };
  }

  // Mid-price limit order execution for US options (Phase 2D):
  // When placing an option entry, price the limit order at the mid-price (between bid and ask)
  // to capture 50% of the bid-ask spread instead of forfeiting full spread to market makers at the ask.
  const resolvedLimitPrice = (isOption && typeof (options?.midPrice ?? signal.midPrice) === 'number' && (options?.midPrice ?? signal.midPrice)! > 0)
    ? (options?.midPrice ?? signal.midPrice)!
    : signal.entryPrice;

  return {
    ok: true,
    order: {
      symbol: occ,
      qty: US_OPTION_DEFAULT_CONTRACTS,
      side,
      type: 'limit',
      time_in_force: 'day',
      limit_price: resolvedLimitPrice,
    },
  };
}
