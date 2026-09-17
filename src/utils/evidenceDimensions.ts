export type EvidenceInstrumentType = 'OPTION' | 'FUTURE' | 'EQUITY' | 'UNKNOWN';
export type EvidenceOptionType = 'CE' | 'PE' | 'NA' | 'UNKNOWN';
export type EvidencePositionSide = 'LONG' | 'SHORT' | 'UNKNOWN';
export type EvidenceExpiryClass = 'WEEKLY' | 'MONTHLY' | 'NA' | 'UNKNOWN';

export interface EvidenceDimensions {
  underlying: string;
  instrumentType: EvidenceInstrumentType;
  optionType: EvidenceOptionType;
  positionSide: EvidencePositionSide;
  expiryClass: EvidenceExpiryClass;
}

function normalizeExpiryClass(expiryDate?: string): EvidenceExpiryClass {
  if (!expiryDate) return 'UNKNOWN';
  const parsed = new Date(expiryDate);
  if (Number.isNaN(parsed.getTime())) return 'UNKNOWN';

  const day = parsed.getUTCDate();
  const sevenDaysLater = new Date(parsed);
  sevenDaysLater.setUTCDate(day + 7);
  return sevenDaysLater.getUTCMonth() !== parsed.getUTCMonth() ? 'MONTHLY' : 'WEEKLY';
}

/**
 * GGMD-043: US-native evidence dimensions. A symbol is an OPTION when it is an
 * OCC id (`AAPL260116C00150000`) or a display CE/PE symbol (`SPY 580 CE`); the
 * legacy India NFO/BFO exchange gate and NIFTY/BANKNIFTY index list are removed
 * (they misclassified US options as EQUITY). Futures are not a supported US
 * product, so `FUTURE` is retained only as a type member for compatibility.
 */
export function deriveEvidenceDimensions(params: {
  symbol: string;
  exchange?: string;
  direction?: 'BUY' | 'SELL';
  isOptionSell?: boolean;
  expiryDate?: string;
}): EvidenceDimensions {
  const symbol = String(params.symbol || '').toUpperCase().replace(/\s+/g, '');

  const isOcc = /^[A-Z]{1,5}\d{6}[CP]\d{8}$/.test(symbol);
  const cepe = symbol.match(/\d(CE|PE)$/);
  const isOption = isOcc || cepe !== null;

  const optionType: EvidenceOptionType = isOcc
    ? (symbol.match(/\d{6}([CP])\d{8}$/)?.[1] as 'C' | 'P') === 'C' ? 'CE' : 'PE'
    : cepe ? (cepe[1] as 'CE' | 'PE')
      : 'NA';

  const instrumentType: EvidenceInstrumentType = isOption ? 'OPTION' : (symbol ? 'EQUITY' : 'UNKNOWN');

  const underlyingMatch = symbol.match(/^([A-Z]{1,5})/);
  const underlying = underlyingMatch ? underlyingMatch[1] : 'UNKNOWN';

  const positionSide: EvidencePositionSide = params.isOptionSell === true || params.direction === 'SELL'
    ? 'SHORT'
    : params.direction === 'BUY'
      ? 'LONG'
      : 'UNKNOWN';

  const expiryClass: EvidenceExpiryClass = isOption ? normalizeExpiryClass(params.expiryDate) : 'NA';

  return { underlying, instrumentType, optionType, positionSide, expiryClass };
}
