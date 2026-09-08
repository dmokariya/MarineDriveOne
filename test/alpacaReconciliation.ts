// test/alpacaReconciliation.ts
// Tests for the pure Alpaca position/order mapping (GG-MD-ORD-001).

import assert from 'node:assert/strict';
import test from 'node:test';
import { mapAlpacaPosition, mapAlpacaOrder, mapAlpacaExchange, isAlpacaOptionSymbol } from '../src/utils/alpacaReconciliation.js';

test('mapAlpacaExchange: OCC option maps to CBOE', () => {
  assert.equal(mapAlpacaExchange('SPY250228C00580000'), 'CBOE');
});

test('mapAlpacaExchange: equity uses fallback/NA SDAQ', () => {
  assert.equal(mapAlpacaExchange('AAPL', 'NASDAQ'), 'NASDAQ');
  assert.equal(mapAlpacaExchange('AAPL', 'NYSE'), 'NYSE');
  assert.equal(mapAlpacaExchange('AAPL'), 'NASDAQ');
});

test('isAlpacaOptionSymbol detects OCC and CE/PE', () => {
  assert.equal(isAlpacaOptionSymbol('SPY250228C00580000'), true);
  assert.equal(isAlpacaOptionSymbol('SPY25FEB580CE'), true);
  assert.equal(isAlpacaOptionSymbol('AAPL'), false);
});

test('mapAlpacaPosition: long position maps correctly', () => {
  const pos = mapAlpacaPosition({
    symbol: 'AAPL',
    qty: '10',
    side: 'long',
    avg_entry_price: '150.5',
    current_price: '151.5',
    unrealized_pl: '10',
    exchange: 'NASDAQ'
  });
  assert.ok(pos);
  assert.equal(pos!.symbol, 'AAPL');
  assert.equal(pos!.direction, 'BUY');
  assert.equal(pos!.quantity, 10);
  assert.equal(pos!.entryPrice, 150.5);
  assert.equal(pos!.exchange, 'NASDAQ');
  assert.equal(pos!.mode, 'LIVE');
});

test('mapAlpacaPosition: short position maps to SELL', () => {
  const pos = mapAlpacaPosition({ symbol: 'TSLA', qty: '-5', side: 'short', avg_entry_price: '250', current_price: '240', unrealized_pl: '50' });
  assert.ok(pos);
  assert.equal(pos!.direction, 'SELL');
  assert.equal(pos!.quantity, 5);
});

test('mapAlpacaPosition: zero quantity returns null', () => {
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: '0' }), null);
});

test('mapAlpacaOrder: filled order maps to FILLED', () => {
  const o = mapAlpacaOrder({ id: 'o1', symbol: 'SPY', side: 'buy', type: 'limit', filled_qty: '100', filled_avg_price: '580.5', status: 'filled' });
  assert.equal(o.status, 'FILLED');
  assert.equal(o.side, 'BUY');
  assert.equal(o.quantity, 100);
  assert.equal(o.verificationStatus, 'UNVERIFIED');
});

test('mapAlpacaOrder: rejected/canceled map to terminal statuses', () => {
  assert.equal(mapAlpacaOrder({ id: 'o2', symbol: 'AAPL', side: 'buy', type: 'market', qty: '1', status: 'rejected' }).status, 'REJECTED');
  assert.equal(mapAlpacaOrder({ id: 'o3', symbol: 'AAPL', side: 'buy', type: 'market', qty: '1', status: 'canceled' }).status, 'CANCELLED');
});
