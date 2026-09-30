// Option execution-depth unit correctness: Alpaca option bid/ask sizes are in
// CONTRACTS while the app's `quantity` is canonical SHARES (100 per contract).
// The eligibility gate must compare like-for-like, or a 1-contract order wrongly
// requires 100 contracts of depth and can never fill.

import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';

function optionQuote(overrides: Record<string, unknown> = {}) {
  return {
    lastPrice: 2.5,
    source: 'ALPACA_LIVE',
    instrumentToken: 'SPY261002P00772000',
    lotSize: 100,
    timestampMs: Date.now(),
    volume: 50,
    oi: 1000,
    depth: {
      buy: [{ price: 2.48, quantity: 20, orders: 1 }],
      sell: [{ price: 2.52, quantity: 20, orders: 1 }]
    },
    ...overrides
  } as any;
}

test('option depth in contracts satisfies a 1-contract (100-share) order', () => {
  const r = evaluateExecutionQuoteEligibility({
    quote: optionQuote(),
    direction: 'BUY',
    quantity: 100,
    requireOpenInterest: true,
    tradingMode: 'SHADOW'
  });
  assert.equal(r.approved, true, r.reason);
  assert.ok(r.executableDepth >= 100, 'scaled depth is expressed in shares');
  assert.ok(Math.abs(r.fillPrice - 2.52) < 1e-9, 'fills at the ask price');
});

test('option order is still rejected when genuine contract depth is insufficient', () => {
  const r = evaluateExecutionQuoteEligibility({
    quote: optionQuote({ depth: { buy: [{ price: 2.48, quantity: 1 }], sell: [{ price: 2.52, quantity: 1 }] } }),
    direction: 'BUY',
    quantity: 200,
    requireOpenInterest: true,
    tradingMode: 'SHADOW'
  });
  assert.equal(r.approved, false, 'a 2-contract order cannot fill on 1 contract of depth');
  assert.match(r.reason, /depth/i);
});

test('equity depth (lotSize 1) is unchanged', () => {
  const quote = {
    lastPrice: 100,
    source: 'ALPACA_LIVE',
    instrumentToken: 'AAPL',
    lotSize: 1,
    timestampMs: Date.now(),
    volume: 1000,
    depth: {
      buy: [{ price: 99.9, quantity: 50, orders: 1 }],
      sell: [{ price: 100.1, quantity: 50, orders: 1 }]
    }
  } as any;
  const ok = evaluateExecutionQuoteEligibility({ quote, direction: 'BUY', quantity: 50, requireOpenInterest: false, tradingMode: 'SHADOW' });
  assert.equal(ok.approved, true, ok.reason);
  assert.equal(ok.executableDepth, 50);
  const tooBig = evaluateExecutionQuoteEligibility({ quote, direction: 'BUY', quantity: 60, requireOpenInterest: false, tradingMode: 'SHADOW' });
  assert.equal(tooBig.approved, false, 'insufficient equity depth still rejected');
});
