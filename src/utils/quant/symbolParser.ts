/**
 * Contract and Symbol Parsing Engine for Indian Equities, Index F&O, and Currency/Commodity derivatives
 */

export interface ParsedContractSymbol {
  cleanSym: string;
  underlying: string;
  strike: number;
  optionType: 'CE' | 'PE' | 'EQ';
  isOption: boolean;
  isNifty: boolean;
  isBankNifty: boolean;
  isFinNifty: boolean;
  isMidcpNifty: boolean;
  isSensex: boolean;
}

/**
 * Robust symbol parser for all Indian Derivative & Cash Equities
 */
export function parseContractSymbol(symbol: string): ParsedContractSymbol {
  const cleanSym = symbol.trim().toUpperCase().replace(/\s+/g, '');
  const rawUpper = symbol.trim().toUpperCase();

  const isCE = cleanSym.endsWith('CE') || rawUpper.includes(' CE');
  const isPE = cleanSym.endsWith('PE') || rawUpper.includes(' PE');
  const isOption = isCE || isPE;

  let underlying = 'EQUITY';
  let isNifty = false;
  let isBankNifty = false;
  let isFinNifty = false;
  let isMidcpNifty = false;
  let isSensex = false;

  if (cleanSym.includes('BANKNIFTY')) {
    underlying = 'BANKNIFTY';
    isBankNifty = true;
  } else if (cleanSym.includes('FINNIFTY')) {
    underlying = 'FINNIFTY';
    isFinNifty = true;
  } else if (cleanSym.includes('MIDCPNIFTY')) {
    underlying = 'MIDCPNIFTY';
    isMidcpNifty = true;
  } else if (cleanSym.includes('SENSEX')) {
    underlying = 'SENSEX';
    isSensex = true;
  } else if (cleanSym.includes('NIFTY')) {
    underlying = 'NIFTY';
    isNifty = true;
  } else {
    // If it's a stock option like "RELIANCE 3000 CE" or "RELIANCE3000PE"
    if (isOption) {
      const match = rawUpper.match(/^([A-Z&-]+)\s*(\d+(?:\.\d+)?)\s*(?:CE|PE)$/i) ||
                    cleanSym.match(/^([A-Z&-]+?)(?:\d{2}[A-Z]{3}|\d{6})?(\d{2,5})(?:CE|PE)$/i);
      if (match && match[1]) {
        underlying = match[1];
      } else {
        underlying = cleanSym.replace(/(?:CE|PE)$/i, '').replace(/\d+$/, '');
      }
    } else {
      underlying = cleanSym;
    }
  }

  // Extract Strike Price
  let strike = 0;
  if (isOption) {
    // Matches formats like NIFTY25FEB24600CE, NIFTY 24600 CE, RELIANCE 3000 PE, BANKNIFTY52000PE
    const match = rawUpper.match(/(\d+(?:\.\d+)?)\s*(?:CE|PE)$/i) ||
                  cleanSym.match(/(?:[A-Z&-]+)?(?:\d{2}[A-Z]{3}|\d{6})?(\d{2,5})(?:CE|PE)/i) ||
                  rawUpper.match(/(\d{2,5})/);
    if (match && match[1]) {
      strike = parseFloat(match[1]);
    } else {
      strike = isBankNifty ? 52000 : isSensex ? 80800 : isFinNifty ? 23500 : 24600;
    }
  }

  return {
    cleanSym,
    underlying,
    strike,
    optionType: isCE ? 'CE' : isPE ? 'PE' : 'EQ',
    isOption,
    isNifty,
    isBankNifty,
    isFinNifty,
    isMidcpNifty,
    isSensex
  };
}
