import assert from 'node:assert/strict';
import {
  classifyCanonicalCategory,
  classifyExpirySeries,
  buildCanonicalCandidateUniverse,
  applyBoundedUniverseQuotas,
  generateUniverseCoverageReport,
  ALL_CANONICAL_CATEGORIES,
  CanonicalMasterInstrument,
  UNIVERSE_CATEGORY_LIMITS
} from '../src/utils/quant/candidateUniverse.js';

console.log('--- RUNNING CANDIDATE UNIVERSE & EXPIRY CLASSIFICATION TESTS ---');

// 1. Classification of all 11 required categories
const fixtures: Array<{ inst: CanonicalMasterInstrument; expectedCat: string }> = [
  {
    inst: { token: '101', tradingsymbol: 'SPY260816C00580000', name: 'SPY', instrument_type: 'CE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'SPY_OPTIONS'
  },
  {
    inst: { token: '102', tradingsymbol: 'QQQ260816P00510000', name: 'QQQ', instrument_type: 'PE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'QQQ_OPTIONS'
  },
  {
    inst: { token: '103', tradingsymbol: 'DIA260816C00440000', name: 'DIA', instrument_type: 'CE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'DIA_OPTIONS'
  },
  {
    inst: { token: '104', tradingsymbol: 'IWM260816P00220000', name: 'IWM', instrument_type: 'PE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'IWM_OPTIONS'
  },
  {
    inst: { token: '105', tradingsymbol: 'XLK260816C00230000', name: 'XLK', instrument_type: 'CE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'XLK_OPTIONS'
  },
  {
    inst: { token: '106', tradingsymbol: 'XLF260816P00048000', name: 'XLF', instrument_type: 'PE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'XLF_OPTIONS'
  },
  {
    inst: { token: '107', tradingsymbol: 'SPY260816FUT', name: 'SPY', instrument_type: 'FUT', segment: 'CBOE-FUT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'ETF_FUTURES'
  },
  {
    inst: { token: '108', tradingsymbol: 'AAPL260816C00220000', name: 'AAPL', instrument_type: 'CE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'STOCK_CALL_OPTIONS'
  },
  {
    inst: { token: '109', tradingsymbol: 'TSLA260816P00250000', name: 'TSLA', instrument_type: 'PE', segment: 'CBOE-OPT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'STOCK_PUT_OPTIONS'
  },
  {
    inst: { token: '110', tradingsymbol: 'NVDA260816FUT', name: 'NVDA', instrument_type: 'FUT', segment: 'CBOE-FUT', exchange: 'CBOE', lot_size: 100, tick_size: 0.01 },
    expectedCat: 'STOCK_FUTURES'
  },
  {
    inst: { token: '111', tradingsymbol: 'MSFT', name: 'MSFT', instrument_type: 'EQ', segment: 'NASDAQ', exchange: 'NASDAQ', lot_size: 1, tick_size: 0.01 },
    expectedCat: 'CASH_EQUITIES'
  }
];

for (const { inst, expectedCat } of fixtures) {
  const cat = classifyCanonicalCategory(inst);
  assert.equal(cat, expectedCat, `Failed to classify ${inst.tradingsymbol} as ${expectedCat}`);
}
console.log('✓ All 11 canonical categories classified successfully.');

// 2. Weekly vs Monthly Expiry classification using official active expiry set
const activeNiftyExpiries = [
  '2026-08-06', // week 1
  '2026-08-13', // week 2
  '2026-08-20', // week 3
  '2026-08-27', // month-end (monthly)
  '2026-09-03', // week 1 of sep
  '2026-09-24'  // month-end of sep (monthly)
];

// Weekly classification
assert.equal(classifyExpirySeries('2026-08-06', activeNiftyExpiries), 'WEEKLY');
assert.equal(classifyExpirySeries('2026-08-13', activeNiftyExpiries), 'WEEKLY');
assert.equal(classifyExpirySeries('2026-08-20', activeNiftyExpiries), 'WEEKLY');
assert.equal(classifyExpirySeries('2026-09-03', activeNiftyExpiries), 'WEEKLY');

// Monthly classification
assert.equal(classifyExpirySeries('2026-08-27', activeNiftyExpiries), 'MONTHLY');
assert.equal(classifyExpirySeries('2026-09-24', activeNiftyExpiries), 'MONTHLY');

// Unknown/invalid/missing cases
assert.equal(classifyExpirySeries(undefined, activeNiftyExpiries), 'UNKNOWN');
assert.equal(classifyExpirySeries('', activeNiftyExpiries), 'UNKNOWN');
assert.equal(classifyExpirySeries('INVALID_DATE', activeNiftyExpiries), 'UNKNOWN');
assert.equal(classifyExpirySeries('2026-08-15', activeNiftyExpiries), 'UNKNOWN', 'Date not in official active list must be UNKNOWN');
assert.equal(classifyExpirySeries('2026-08-27', []), 'UNKNOWN', 'Empty active list must fail closed to UNKNOWN');

console.log('✓ Weekly, Monthly, and UNKNOWN expiry classification verified.');

// 3. Build Canonical Candidate Universe & Priority
const sampleInstruments: CanonicalMasterInstrument[] = [
  ...fixtures.map((f, idx) => ({
    ...f.inst,
    token: `TOK_${idx}`,
    expiry: idx < 6 ? '2026-08-20' : idx < 10 ? '2026-08-27' : undefined
  }))
];

const openTokens = new Set(['TOK_0']); // NIFTY CE is an open position
const candidates = buildCanonicalCandidateUniverse(sampleInstruments, openTokens);
assert.equal(candidates.length, 11);

const openCandidate = candidates.find(c => c.instrumentToken === 'TOK_0');
assert.ok(openCandidate);
assert.equal(openCandidate.priority, 0, 'Open position candidate must have highest priority 0');

const regularCandidate = candidates.find(c => c.instrumentToken === 'TOK_1');
assert.ok(regularCandidate);
assert.equal(regularCandidate.priority, 1, 'Regular candidate should have standard priority 1');

console.log('✓ Candidate universe builder & open-position subscription priority verified.');

// 4. Bounded Quota Limits
const capped = applyBoundedUniverseQuotas(candidates, { SPY_OPTIONS: 1 });
const niftyOptionsInCapped = capped.filter(c => c.category === 'SPY_OPTIONS');
assert.equal(niftyOptionsInCapped.length, 1);
assert.equal(niftyOptionsInCapped[0].instrumentToken, 'TOK_0', 'Priority 0 open position must be retained within capped limit');

console.log('✓ Bounded universe quotas & priority retention verified.');

// 5. Category Coverage Report
const liveQuotes = {
  SPY260816C00580000: { lastPrice: 125.5, depth: { buy: [{ price: 125 }], sell: [{ price: 125.5 }] } },
  QQQ260816P00510000: { lastPrice: 280.0, depth: { buy: [{ price: 279 }], sell: [{ price: 280 }] } }
};
const evaluated = new Set(['SPY260816C00580000', 'QQQ260816P00510000']);
const shadowEligible = new Set(['SPY260816C00580000']);

const report = generateUniverseCoverageReport(candidates, liveQuotes, evaluated, shadowEligible, 1724918400000);
assert.equal(report.totalDiscovered, 11);
assert.equal(report.totalQuoted, 2);
assert.equal(report.totalEvaluated, 2);
assert.equal(report.totalShadowEligible, 1);

assert.equal(report.categories.SPY_OPTIONS.discovered, 1);
assert.equal(report.categories.SPY_OPTIONS.quoted, 1);
assert.equal(report.categories.SPY_OPTIONS.evaluated, 1);
assert.equal(report.categories.SPY_OPTIONS.shadowEligible, 1);
assert.equal(report.categories.SPY_OPTIONS.unavailableReason, undefined);

assert.equal(report.categories.QQQ_OPTIONS.discovered, 1);
assert.equal(report.categories.QQQ_OPTIONS.quoted, 1);
assert.equal(report.categories.QQQ_OPTIONS.evaluated, 1);
assert.equal(report.categories.QQQ_OPTIONS.shadowEligible, 0);
assert.equal(report.categories.QQQ_OPTIONS.unavailableReason, 'No candidate currently met execution quote and strategy match criteria.');

assert.equal(report.categories.STOCK_FUTURES.discovered, 1);
assert.equal(report.categories.STOCK_FUTURES.quoted, 0);
assert.equal(report.categories.STOCK_FUTURES.unavailableReason, 'Waiting for live market quotes.');

console.log('✓ Universe coverage report generation verified.');
console.log('All 5 candidate universe and expiry tests PASSED!');
