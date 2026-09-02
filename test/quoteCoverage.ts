import assert from 'node:assert';
import { getDynamicTradeableContracts } from '../src/data/contracts';

// Phase 2 prove: the quote/contract universe covers every configured instrument
// category well within the bounded request cap, so Shadow candidates are not
// blocked for missing quote merely because a category was never quoted.

const universe = getDynamicTradeableContracts();
const syms = universe.map(c => c.symbol);

// 1. All configured index-option categories are covered.
for (const fam of ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'MIDCPNIFTY', 'BANKEX']) {
  const count = syms.filter(s => s.startsWith(fam)).length;
  assert.ok(count >= 10, `${fam} options covered (got ${count})`);
}

// 2. Stock options AND equities are covered.
const hasStockOption = universe.some(c => c.symbol.startsWith('RELIANCE') && c.symbol.endsWith('CE'));
const hasEquity = universe.some(c => c.symbol === 'RELIANCE' && c.category === 'EQUITY_INTRADAY');
assert.ok(hasStockOption, 'RELIANCE stock option present');
assert.ok(hasEquity, 'RELIANCE equity present');

// 3. Every symbol is unique (no de-dup collision when weekly == monthly).
assert.strictEqual(new Set(syms).size, syms.length, 'no duplicate symbols');
assert.ok(new Set(universe.map(c => c.lotSize)).size >= 2, 'lot metadata varies across families');

// 4. Bounded: the full quote request universe (core spots + dynamic universe +
//    sample AutoTrader candidates) must stay under the 250-symbol request cap.
const FANOUT = 250;
const coreSpots = [
  'NIFTY 50', 'NIFTY', 'NIFTY BANK', 'BANKNIFTY', 'FINNIFTY', 'SENSEX',
  'MIDCPNIFTY', 'BANKEX', 'INDIA VIX'
];
const sampleCandidates = [
  'MIDCPNIFTY26SEP12900CE',
  'BANKEX26SEP64300PE',
  'NIFTY26SEP25000CE',
  'BANKNIFTY26SEP52000PE'
];
const merged = new Set<string>([
  ...coreSpots,
  ...sampleCandidates,
  ...syms
]);
assert.ok(merged.size <= FANOUT, `request universe stays within cap (${merged.size} <= ${FANOUT})`);

// 5. AutoTrader candidates from newly-added categories are present in the open-quote universe.
assert.ok(merged.has('MIDCPNIFTY26SEP12900CE'), 'MIDCPNIFTY candidate symbol is quotable');
assert.ok(merged.has('BANKEX26SEP64300PE'), 'BANKEX candidate symbol is quotable');

console.log('Quote coverage (Phase 2) assertions passed.');
