/**
 * Contract and Symbol Parsing Engine for Indian Equities, Index F&O, and Currency/Commodity derivatives
 */

export interface ParsedContractSymbol {
  cleanSym: string;
  underlying: string;
  strike: number;
  optionType: 'CE' | 'PE' | 'EQ';
  isOption: boolean;
  isSpy: boolean;
  isQqq: boolean;
  isDia: boolean;
  isIwm: boolean;
  isXlk: boolean;
  // compat aliases
  isNifty?: boolean;
  isBankNifty?: boolean;
  isFinNifty?: boolean;
  isMidcpNifty?: boolean;
  isSensex?: boolean;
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
  let isSpy = false;
  let isQqq = false;
  let isDia = false;
  let isIwm = false;
  let isXlk = false;

  if (cleanSym.includes('QQQ')) {
    underlying = 'QQQ';
    isQqq = true;
  } else if (cleanSym.includes('DIA')) {
    underlying = 'DIA';
    isDia = true;
  } else if (cleanSym.includes('IWM')) {
    underlying = 'IWM';
    isIwm = true;
  } else if (cleanSym.includes('XLK')) {
    underlying = 'XLK';
    isXlk = true;
  } else if (cleanSym.includes('SPY')) {
    underlying = 'SPY';
    isSpy = true;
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
      strike = isQqq ? 580 : isIwm ? 220 : isDia ? 440 : 580;
    }
  }

  return {
    cleanSym,
    underlying,
    strike,
    optionType: isCE ? 'CE' : isPE ? 'PE' : 'EQ',
    isOption,
    isSpy,
    isQqq,
    isDia,
    isIwm,
    isXlk,
    // compat: old Indian names map to US equivalents
    isNifty: isSpy,
    isBankNifty: isQqq,
    isFinNifty: isDia,
    isMidcpNifty: isXlk,
    isSensex: isIwm
  };
}
