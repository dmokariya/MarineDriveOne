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

const INDEX_UNDERLYINGS = ['BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTY'];

function normalizeExpiryClass(expiryDate?: string): EvidenceExpiryClass {
  if (!expiryDate) return 'UNKNOWN';
  const parsed = new Date(expiryDate);
  if (Number.isNaN(parsed.getTime())) return 'UNKNOWN';

  const day = parsed.getUTCDate();
  const sevenDaysLater = new Date(parsed);
  sevenDaysLater.setUTCDate(day + 7);
  return sevenDaysLater.getUTCMonth() !== parsed.getUTCMonth() ? 'MONTHLY' : 'WEEKLY';
}

export function deriveEvidenceDimensions(params: {
  symbol: string;
  exchange?: string;
  direction?: 'BUY' | 'SELL';
  isOptionSell?: boolean;
  expiryDate?: string;
}): EvidenceDimensions {
  const symbol = String(params.symbol || '').toUpperCase().replace(/\s+/g, '');
  const isDerivativeExchange = params.exchange === 'NFO' || params.exchange === 'BFO';
  const optionMatch = isDerivativeExchange ? symbol.match(/\d(CE|PE)$/) : null;
  const isFuture = !optionMatch && /(?:FUT|FUTURES?)$/.test(symbol);
  const instrumentType: EvidenceInstrumentType = optionMatch
    ? 'OPTION'
    : isFuture || isDerivativeExchange
      ? 'FUTURE'
      : symbol
        ? 'EQUITY'
        : 'UNKNOWN';

  const indexUnderlying = INDEX_UNDERLYINGS.find((name) => symbol.startsWith(name));
  const equityUnderlying = symbol.match(/^([A-Z&-]+)/)?.[1];
  const underlying = indexUnderlying || equityUnderlying || 'UNKNOWN';
  const optionType: EvidenceOptionType = optionMatch ? optionMatch[1] as 'CE' | 'PE' : instrumentType === 'OPTION' ? 'UNKNOWN' : 'NA';
  const positionSide: EvidencePositionSide = params.isOptionSell === true || params.direction === 'SELL'
    ? 'SHORT'
    : params.direction === 'BUY'
      ? 'LONG'
      : 'UNKNOWN';
  const expiryClass: EvidenceExpiryClass = instrumentType === 'OPTION' || instrumentType === 'FUTURE'
    ? normalizeExpiryClass(params.expiryDate)
    : 'NA';

  return { underlying, instrumentType, optionType, positionSide, expiryClass };
}
