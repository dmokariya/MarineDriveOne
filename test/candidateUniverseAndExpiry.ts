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
    inst: { token: '101', tradingsymbol: 'NIFTY2682824500CE', name: 'NIFTY', instrument_type: 'CE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 25, tick_size: 0.05 },
    expectedCat: 'NIFTY_OPTIONS'
  },
  {
    inst: { token: '102', tradingsymbol: 'BANKNIFTY2682852000PE', name: 'BANKNIFTY', instrument_type: 'PE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 15, tick_size: 0.05 },
    expectedCat: 'BANKNIFTY_OPTIONS'
  },
  {
    inst: { token: '103', tradingsymbol: 'FINNIFTY2682823800CE', name: 'FINNIFTY', instrument_type: 'CE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 25, tick_size: 0.05 },
    expectedCat: 'FINNIFTY_OPTIONS'
  },
  {
    inst: { token: '104', tradingsymbol: 'SENSEX2682981000PE', name: 'SENSEX', instrument_type: 'PE', segment: 'BFO-OPT', exchange: 'BFO', lot_size: 10, tick_size: 0.05 },
    expectedCat: 'SENSEX_OPTIONS'
  },
  {
    inst: { token: '105', tradingsymbol: 'MIDCPNIFTY2682813000CE', name: 'MIDCPNIFTY', instrument_type: 'CE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 50, tick_size: 0.05 },
    expectedCat: 'MIDCPNIFTY_OPTIONS'
  },
  {
    inst: { token: '106', tradingsymbol: 'BANKEX2682961000PE', name: 'BANKEX', instrument_type: 'PE', segment: 'BFO-OPT', exchange: 'BFO', lot_size: 15, tick_size: 0.05 },
    expectedCat: 'BANKEX_OPTIONS'
  },
  {
    inst: { token: '107', tradingsymbol: 'NIFTY26AUGFUT', name: 'NIFTY', instrument_type: 'FUT', segment: 'NFO-FUT', exchange: 'NFO', lot_size: 25, tick_size: 0.05 },
    expectedCat: 'INDEX_FUTURES'
  },
  {
    inst: { token: '108', tradingsymbol: 'RELIANCE26AUG3000CE', name: 'RELIANCE', instrument_type: 'CE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 250, tick_size: 0.05 },
    expectedCat: 'STOCK_CALL_OPTIONS'
  },
  {
    inst: { token: '109', tradingsymbol: 'TCS26AUG4200PE', name: 'TCS', instrument_type: 'PE', segment: 'NFO-OPT', exchange: 'NFO', lot_size: 175, tick_size: 0.05 },
    expectedCat: 'STOCK_PUT_OPTIONS'
  },
  {
    inst: { token: '110', tradingsymbol: 'HDFCBANK26AUGFUT', name: 'HDFCBANK', instrument_type: 'FUT', segment: 'NFO-FUT', exchange: 'NFO', lot_size: 550, tick_size: 0.05 },
    expectedCat: 'STOCK_FUTURES'
  },
  {
    inst: { token: '111', tradingsymbol: 'INFY', name: 'INFY', instrument_type: 'EQ', segment: 'NSE', exchange: 'NSE', lot_size: 1, tick_size: 0.05 },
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
const capped = applyBoundedUniverseQuotas(candidates, { NIFTY_OPTIONS: 1 });
const niftyOptionsInCapped = capped.filter(c => c.category === 'NIFTY_OPTIONS');
assert.equal(niftyOptionsInCapped.length, 1);
assert.equal(niftyOptionsInCapped[0].instrumentToken, 'TOK_0', 'Priority 0 open position must be retained within capped limit');

console.log('✓ Bounded universe quotas & priority retention verified.');

// 5. Category Coverage Report
const liveQuotes = {
  NIFTY2682824500CE: { lastPrice: 125.5, depth: { buy: [{ price: 125 }], sell: [{ price: 125.5 }] } },
  BANKNIFTY2682852000PE: { lastPrice: 280.0, depth: { buy: [{ price: 279 }], sell: [{ price: 280 }] } }
};
const evaluated = new Set(['NIFTY2682824500CE', 'BANKNIFTY2682852000PE']);
const shadowEligible = new Set(['NIFTY2682824500CE']);

const report = generateUniverseCoverageReport(candidates, liveQuotes, evaluated, shadowEligible, 1724918400000);
assert.equal(report.totalDiscovered, 11);
assert.equal(report.totalQuoted, 2);
assert.equal(report.totalEvaluated, 2);
assert.equal(report.totalShadowEligible, 1);

assert.equal(report.categories.NIFTY_OPTIONS.discovered, 1);
assert.equal(report.categories.NIFTY_OPTIONS.quoted, 1);
assert.equal(report.categories.NIFTY_OPTIONS.evaluated, 1);
assert.equal(report.categories.NIFTY_OPTIONS.shadowEligible, 1);
assert.equal(report.categories.NIFTY_OPTIONS.unavailableReason, undefined);

assert.equal(report.categories.BANKNIFTY_OPTIONS.discovered, 1);
assert.equal(report.categories.BANKNIFTY_OPTIONS.quoted, 1);
assert.equal(report.categories.BANKNIFTY_OPTIONS.evaluated, 1);
assert.equal(report.categories.BANKNIFTY_OPTIONS.shadowEligible, 0);
assert.equal(report.categories.BANKNIFTY_OPTIONS.unavailableReason, 'No candidate currently met execution quote and strategy match criteria.');

assert.equal(report.categories.STOCK_FUTURES.discovered, 1);
assert.equal(report.categories.STOCK_FUTURES.quoted, 0);
assert.equal(report.categories.STOCK_FUTURES.unavailableReason, 'Waiting for live market quotes.');

console.log('✓ Universe coverage report generation verified.');
console.log('All 5 candidate universe and expiry tests PASSED!');
