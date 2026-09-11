import assert from 'node:assert/strict';
import { classifyExpirySeries } from '../src/utils/quant/candidateUniverse.js';
import { parseContractSymbol } from '../src/utils/quant/symbolParser.js';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator.js';
import { getNearestWeeklyExpiry, getNearestMonthlyExpiry, buildOptionTradingSymbol } from '../src/utils/optionEngine.js';
import { getDynamicTradeableContracts } from '../src/data/contracts.js';

// Shadow expiry-class breadth: the US option ladder emits BOTH weekly and monthly
// contracts (1 contract = 100 shares) and each candidate is classified WEEKLY or
// MONTHLY from its own OCC expiry, so Shadow exploration covers every expiry class.

function ocYymmdd(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${y.slice(2)}${m}${d}`;
}

function testClassifyExpirySeriesBasics() {
  assert.equal(classifyExpirySeries('2026-09-18', ['2026-09-18', '2026-09-25']), 'WEEKLY', 'earlier expiry in a month is weekly');
  assert.equal(classifyExpirySeries('2026-09-25', ['2026-09-18', '2026-09-25']), 'MONTHLY', 'last expiry of the month is monthly');
  assert.equal(classifyExpirySeries('2026-10-02', ['2026-09-18', '2026-09-25']), 'UNKNOWN', 'date outside active set is unknown');
  assert.equal(classifyExpirySeries('2026-09-18', []), 'UNKNOWN', 'no active set -> unknown');
  assert.equal(classifyExpirySeries('18-SEP-2026', ['2026-09-18', '2026-09-25']), 'UNKNOWN', 'non-ISO date -> unknown');
  assert.equal(classifyExpirySeries(undefined, ['2026-09-18', '2026-09-25']), 'UNKNOWN');
}

function testParseOCCExtractsExpiry() {
  const occ = parseContractSymbol('SPY260918C00580000');
  assert.equal(occ.isOption, true);
  assert.equal(occ.underlying, 'SPY');
  assert.equal(occ.strike, 580);
  assert.equal(occ.expirationDate, '2026-09-18', 'OCC symbol must expose its embedded expiry as ISO');
  const legacy = parseContractSymbol('AAPL 220 CE');
  assert.equal(legacy.isOption, true);
  assert.equal(legacy.expirationDate, undefined, 'legacy symbols carry no OCC expiry');
}

function testEvaluatorClassifiesMonthlyFromItsOwnExpiry() {
  const weekly = getNearestWeeklyExpiry('SPY');
  const monthly = getNearestMonthlyExpiry('SPY');
  const monthlySymbol = buildOptionTradingSymbol('SPY', 580, 'CE', monthly);
  const res = evaluateContractQuantMetrics(monthlySymbol, 5.0, { lastPrice: 5.1, changePct: 0.4 }, { SPY: 580 });
  assert.equal(res.expiryDate, monthly.expiryDateStr, 'expiry must come from the contract, not the weekly helper');
  // The last-friday-of-month contract is always the monthly anchor.
  assert.equal(res.expiryClass, 'MONTHLY', `monthly contract classified MONTHLY, got ${res.expiryClass}`);
}

function testEvaluatorClassifiesWeeklyContract() {
  const weekly = getNearestWeeklyExpiry('SPY');
  const monthly = getNearestMonthlyExpiry('SPY');
  const weeklySymbol = buildOptionTradingSymbol('SPY', 580, 'CE', weekly);
  const res = evaluateContractQuantMetrics(weeklySymbol, 5.0, { lastPrice: 5.1, changePct: 0.4 }, { SPY: 580 });
  assert.equal(res.expiryDate, weekly.expiryDateStr, 'expiry must follow the contract symbol');
  if (weekly.expiryDateStr === monthly.expiryDateStr) {
    assert.equal(res.expiryClass, 'MONTHLY', 'on expiry day the single active expiry IS the monthly anchor');
  } else {
    assert.equal(res.expiryClass, 'WEEKLY', `non-anchor Friday is weekly, got ${res.expiryClass}`);
  }
}

function testOCCInputEncodedInSymbolDrivesClassification() {
  // A future date well past both helpers -> cannot be in the active set -> UNKNOWN.
  const futureIso = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10);
  const futureYymmdd = `${futureIso.slice(2, 4)}${futureIso.slice(5, 7)}${futureIso.slice(8, 10)}`;
  const res = evaluateContractQuantMetrics(`QQQ${futureYymmdd}C00510000`, 5.0, { lastPrice: 5.1, changePct: 0.2 }, { QQQ: 510 });
  assert.equal(res.expiryClass, 'UNKNOWN');
}

function testDynamicContractsEmitMonthlyAlongsideWeekly() {
  const weekly = getNearestWeeklyExpiry('SPY');
  const monthly = getNearestMonthlyExpiry('SPY');
  const contracts = getDynamicTradeableContracts({ SPY: 580, QQQ: 510, DIA: 440, IWM: 220, XLK: 230, XLF: 48 });
  const symbolSet = new Set(contracts.map((c) => c.symbol));
  assert.ok(symbolSet.size > 0);
  assert.ok(
    [...symbolSet].some((s) => s.startsWith(`SPY${ocYymmdd(weekly.expiryDateStr)}C`)),
    `weekly SPY call must be in the Shadow candidate pool (got ${[...symbolSet].slice(0, 2)})`
  );
  assert.ok(
    [...symbolSet].some((s) => s.startsWith(`SPY${ocYymmdd(monthly.expiryDateStr)}C`)),
    `monthly SPY call must be in the Shadow candidate pool: ${[...symbolSet].filter((s) => s.startsWith('SPY')).slice(0, 8).join(', ')}`
  );
  const distinctMonths = new Set([...symbolSet].filter((s) => s.startsWith('SPY')).map((s) => s.slice(3, 9)));
  assert.ok(distinctMonths.size >= 2, `SPY ladder should span at least weekly+monthly expiries, got ${distinctMonths.size}`);
}

testClassifyExpirySeriesBasics();
testParseOCCExtractsExpiry();
testEvaluatorClassifiesMonthlyFromItsOwnExpiry();
testEvaluatorClassifiesWeeklyContract();
testOCCInputEncodedInSymbolDrivesClassification();
testDynamicContractsEmitMonthlyAlongsideWeekly();

console.log('shadowExpiryBreadth tests passed');