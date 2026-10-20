// server/utils/occOptionParser.ts
// OCC Option Symbol Parser for US Equity/ETF Options
// OCC Format: ROOT + YYMMDD + C/P + STRIKE*1000 (8 digits)
// Example: AAPL240920C00150000 = AAPL, 2024-09-20, Call, $150.00 strike

import { etWallTimeToUtcMs } from './etClock.js';

export interface ParsedOCCSymbol {
  rootSymbol: string;
  expirationDate: Date;
  expirationDateStr: string; // YYYY-MM-DD
  optionType: 'call' | 'put';
  strikePrice: number;
  occSymbol: string;
  displaySymbol: string; // Human-readable: "AAPL $150 Call Sep 20 2024"
  isValid: boolean;
  parseError?: string;
}

const OCC_SYMBOL_REGEX = /^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/;

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseOCCSymbol(occSymbol: string): ParsedOCCSymbol {
  const trimmed = occSymbol.trim().toUpperCase();
  
  if (!trimmed) {
    return {
      rootSymbol: '',
      expirationDate: new Date(),
      expirationDateStr: '',
      optionType: 'call',
      strikePrice: 0,
      occSymbol: '',
      displaySymbol: '',
      isValid: false,
      parseError: 'Empty symbol'
    };
  }

  const match = trimmed.match(OCC_SYMBOL_REGEX);
  if (!match) {
    return {
      rootSymbol: '',
      expirationDate: new Date(),
      expirationDateStr: '',
      optionType: 'call',
      strikePrice: 0,
      occSymbol: trimmed,
      displaySymbol: '',
      isValid: false,
      parseError: `Invalid OCC format: ${trimmed}`
    };
  }

  const [, rootSymbol, expStr, typeChar, strikeStr] = match;
  
  const year = 2000 + parseInt(expStr.slice(0, 2), 10);
  const month = parseInt(expStr.slice(2, 4), 10) - 1;
  const day = parseInt(expStr.slice(4, 6), 10);
  
  const expirationDate = new Date(etWallTimeToUtcMs(year, month, day, 16, 0)); // 16:00 ET (PM-settled)
  const expirationDateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  
  const optionType = typeChar === 'C' ? 'call' : 'put';
  const strikePrice = parseInt(strikeStr, 10) / 1000;
  
  const monthName = MONTH_NAMES[month];
  const displaySymbol = `${rootSymbol} $${strikePrice.toFixed(2)} ${optionType === 'call' ? 'Call' : 'Put'} ${monthName} ${day} ${year}`;

  return {
    rootSymbol,
    expirationDate,
    expirationDateStr,
    optionType,
    strikePrice,
    occSymbol: trimmed,
    displaySymbol,
    isValid: true
  };
}

export function buildOCCSymbol(
  rootSymbol: string,
  expirationDate: Date,
  optionType: 'call' | 'put',
  strikePrice: number
): string {
  const root = rootSymbol.toUpperCase().trim();
  if (root.length > 6 || root.length === 0) {
    throw new Error(`Invalid root symbol: ${rootSymbol}`);
  }
  
  const year = expirationDate.getUTCFullYear();
  const month = expirationDate.getUTCMonth();
  const day = expirationDate.getUTCDate();
  
  const expStr = `${String(year).slice(-2)}${String(month + 1).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  const typeChar = optionType === 'call' ? 'C' : 'P';
  const strikeStr = String(Math.round(strikePrice * 1000)).padStart(8, '0');
  
  return `${root}${expStr}${typeChar}${strikeStr}`;
}

export function isTradableOptionContract(contract: {
  expirationDate: Date;
  strikePrice: number;
  optionType: 'call' | 'put';
  rootSymbol: string;
}, nowMs: number = Date.now()): { tradable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const now = new Date(nowMs);
  
  if (contract.expirationDate <= now) {
    reasons.push('EXPIRED');
  }
  
  if (contract.strikePrice <= 0) {
    reasons.push('INVALID_STRIKE');
  }
  
  if (contract.strikePrice > 10000) {
    reasons.push('STRIKE_TOO_HIGH');
  }
  
  const strikeIncrement = getStrikeIncrement(contract.rootSymbol, contract.strikePrice);
  const remainder = (contract.strikePrice * 100) % (strikeIncrement * 100);
  if (remainder !== 0) {
    reasons.push(`INVALID_STRIKE_INCREMENT (expected multiple of ${strikeIncrement})`);
  }
  
  const dte = (contract.expirationDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  if (dte > 365 * 3) {
    reasons.push('EXPIRY_TOO_FAR');
  }
  
  return {
    tradable: reasons.length === 0,
    reasons
  };
}

function getStrikeIncrement(_rootSymbol: string, _strikePrice: number): number {
  // US listed equity/ETF option strikes step in $0.50 at the finest tick
  // (liquid names use $1.00; wider ones use $2.50/$5.00). The previous
  // India-era table forced $5 steps on SPY/QQQ above $200, which wrongly marked
  // real $1 strikes as untradable and hid most of the chain. Validate against
  // the smallest standard US tick so genuine strikes pass while malformed ones
  // are still rejected. Per-root refinement may return a wider step later
  // without changing callers.
  return 0.5;
}

export const US_OPTION_LOT_SIZE = 100;

export function getOptionContractMultiplier(): number {
  return US_OPTION_LOT_SIZE;
}

/**
 * True when the symbol is an option contract: a US OCC symbol
 * (SPY260918C00580000) or a legacy CE/PE-suffixed symbol. Used to apply the
 * 100-share US contract multiplier in risk/sizing math.
 */
export function isOptionSymbol(symbol?: string): boolean {
  const s = String(symbol || '').trim().toUpperCase();
  if (!s) return false;
  if (OCC_SYMBOL_REGEX.test(s)) return true;
  return /(?:CE|PE)$/i.test(s);
}

/** Option type char for an OCC symbol, or undefined when not OCC. */
export function occOptionChar(symbol?: string): 'C' | 'P' | undefined {
  const s = String(symbol || '').trim().toUpperCase();
  const m = s.match(OCC_SYMBOL_REGEX);
  return m ? (m[3] as 'C' | 'P') : undefined;
}

/**
 * Canonical option style of a symbol: CALL / PUT for a US OCC option or a legacy
 * CE/PE symbol, otherwise EQUITY. Use this instead of `symbol.includes('CE'/'PE')`,
 * which misclassifies every OCC option as equity.
 */
export function optionStyleOfSymbol(symbol?: string): 'CALL' | 'PUT' | 'EQUITY' {
  const s = String(symbol || '').trim().toUpperCase();
  if (!s) return 'EQUITY';
  const occ = occOptionChar(s);
  if (occ === 'C') return 'CALL';
  if (occ === 'P') return 'PUT';
  if (/(?:CE)$/i.test(s)) return 'CALL';
  if (/(?:PE)$/i.test(s)) return 'PUT';
  return 'EQUITY';
}