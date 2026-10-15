// MD-EQUITY-SPREAD-ARTIFACT: a SHADOW *equity* quote must be genuinely
// executable market data. IEX snapshot quotes for NYSE names can carry a stale
// one-sided bid (e.g. bid 249 vs last 258.65), producing a phantom multi-%
// "spread" that is not a real book; crossing it manufactured huge negative
// r-multiples in equity Shadow outcomes. Equity Shadow now uses the LIVE 1.5%
// ceiling; options keep the wider 8% Shadow ceiling.

import assert from 'node:assert/strict';
import { evaluateAutoTraderCandidatePolicy } from '../src/utils/autoTraderCandidatePolicy.js';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const eqBase = {
  mode: 'SHADOW' as const,
  executionQuoteApproved: true,
  signalExecutionApproved: true,
  strategyMatched: true,
  netExpectedValueUSD: 100,
  isOption: false
};

test('candidate policy: SHADOW equity phantom spread (3.76%) is rejected', () => {
  const result = evaluateAutoTraderCandidatePolicy({ ...eqBase, spreadPct: 3.76 });
  assert.equal(result.qualified, false);
  assert.equal(result.rejectionCategory, 'SPREAD_FRICTION');
});

test('candidate policy: SHADOW equity tight spread (1%) is allowed', () => {
  assert.equal(evaluateAutoTraderCandidatePolicy({ ...eqBase, spreadPct: 1.0 }).qualified, true);
});

test('candidate policy: SHADOW option wide spread (6.5%) is still broad', () => {
  const result = evaluateAutoTraderCandidatePolicy({ ...eqBase, isOption: true, spreadPct: 6.5 });
  assert.equal(result.qualified, true, 'options keep the wider Shadow ceiling');
});

function quote(lastPrice: number, bid: number, ask: number, lotSize: number) {
  const contracts = lotSize === 100 ? 200 : 100;
  return {
    lastPrice,
    source: 'ALPACA_LIVE',
    instrumentToken: 'X',
    lotSize,
    timestampMs: Date.now(),
    volume: 100_000,
    oi: 500,
    depth: {
      buy: [{ price: bid, quantity: contracts, orders: 1 }],
      sell: [{ price: ask, quantity: contracts, orders: 1 }]
    }
  };
}

test('eligibility: SHADOW equity stale wide bid is rejected (fail closed)', () => {
  const r = evaluateExecutionQuoteEligibility({
    quote: quote(258.65, 249, 258.74, 1),
    direction: 'BUY',
    quantity: 1,
    requireOpenInterest: false,
    tradingMode: 'SHADOW'
  });
  assert.equal(r.approved, false);
  assert.match(r.reason, /Spread .* exceeds SHADOW limit/);
});

test('eligibility: SHADOW equity tight two-sided quote is approved', () => {
  const r = evaluateExecutionQuoteEligibility({
    quote: quote(258.65, 258.6, 258.7, 1),
    direction: 'BUY',
    quantity: 1,
    requireOpenInterest: false,
    tradingMode: 'SHADOW'
  });
  assert.equal(r.approved, true);
});

test('eligibility: SHADOW option spread ceiling is unchanged (4% approved)', () => {
  const r = evaluateExecutionQuoteEligibility({
    quote: quote(2.0, 1.96, 2.04, 100),
    direction: 'BUY',
    quantity: 100,
    requireOpenInterest: true,
    tradingMode: 'SHADOW'
  });
  assert.equal(r.approved, true, 'options keep the existing 5% SHADOW eligibility ceiling');
});

console.log(`\nAll ${passed} equity Shadow spread gate tests passed.`);
