/**
 * Contract and Symbol Parsing Engine for Indian Equities, Index F&O, and Currency/Commodity derivatives
 */

export interface ParsedContractSymbol {
  cleanSym: string;
  underlying: string;
  strike: number;
  optionType: 'CE' | 'PE' | 'EQ';
  isOption: boolean;
  /** ISO date (YYYY-MM-DD) extracted from a US OCC symbol when present. */
  expirationDate?: string;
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

  // GG-MD-SYM-001: US OCC symbol first (SPY250228C00580000). Root + YYMMDD + C/P
  // + 8-digit strike (strike*1000). Parsed to the same canonical fields as the
  // legacy display format so every downstream consumer stays correct.
  const occ = cleanSym.match(/^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/);
  if (occ) {
    const root = occ[1];
    const strike = parseInt(occ[4], 10) / 1000;
    const isCE = occ[3] === 'C';
    const isQqq = root.includes('QQQ');
    const isDia = root.includes('DIA');
    const isIwm = root.includes('IWM');
    const isXlk = root.includes('XLK');
    const isSpy = !isQqq && !isDia && !isIwm && !isXlk && root.includes('SPY');
    const yymmdd = occ[2];
    const expirationDate = yymmdd ? `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}` : undefined;
    return {
      cleanSym,
      underlying: isSpy ? 'SPY' : isQqq ? 'QQQ' : isDia ? 'DIA' : isIwm ? 'IWM' : isXlk ? 'XLK' : root,
      strike,
      optionType: isCE ? 'CE' : 'PE',
      isOption: true,
      expirationDate,
      isSpy,
      isQqq,
      isDia,
      isIwm,
      isXlk,
      isNifty: isSpy,
      isBankNifty: isQqq,
      isFinNifty: isDia,
      isMidcpNifty: isXlk,
      isSensex: isIwm
    };
  }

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
    // Matches formats like SPY18SEP580CE, SPY 580 CE, AAPL 220 PE, QQQ520PE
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
