// test/alpacaOrderApi.ts
// Tests for the pure Alpaca order API helpers (GG-MD-ORD-001).

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  toAlpacaSide,
  toAlpacaType,
  normalizeAlpacaOrderStatus,
} from '../src/utils/alpacaOrderApi.js';

test('toAlpacaSide maps BUY/SELL', () => {
  assert.equal(toAlpacaSide('BUY'), 'buy');
  assert.equal(toAlpacaSide('SELL'), 'sell');
});

test('toAlpacaType maps MARKET/LIMIT/SL_MARKET', () => {
  assert.equal(toAlpacaType('MARKET'), 'market');
  assert.equal(toAlpacaType('LIMIT'), 'limit');
  assert.equal(toAlpacaType('SL_MARKET'), 'stop');
});

test('normalizeAlpacaOrderStatus: filled becomes COMPLETE with fill data', () => {
  const out = normalizeAlpacaOrderStatus(
    { status: 'filled', filled_qty: '10', filled_avg_price: '150.50' },
    0,
    0,
    'PENDING'
  );
  assert.equal(out.status, 'COMPLETE');
  assert.equal(out.filledQuantity, 10);
  assert.equal(out.averagePrice, 150.5);
  // Alpaca sends fill fields as strings; a real fill must still verify.
  assert.equal(out.fillDetailsVerified, true);
});

test('normalizeAlpacaOrderStatus: numeric fill fields also verify', () => {
  const out = normalizeAlpacaOrderStatus(
    { status: 'filled', filled_qty: 2, filled_avg_price: 100.25 },
    0,
    0,
    'PENDING'
  );
  assert.equal(out.fillDetailsVerified, true);
});

test('normalizeAlpacaOrderStatus: absent/blank/zero fill fields stay unverified', () => {
  assert.equal(normalizeAlpacaOrderStatus({ status: 'filled' }, 7, 99.9).fillDetailsVerified, false);
  assert.equal(normalizeAlpacaOrderStatus({ status: 'filled', filled_qty: '', filled_avg_price: '' }, 7, 99.9).fillDetailsVerified, false);
  assert.equal(normalizeAlpacaOrderStatus({ status: 'filled', filled_qty: '0', filled_avg_price: '0' }, 7, 99.9).fillDetailsVerified, false);
  assert.equal(normalizeAlpacaOrderStatus({ status: 'filled', filled_qty: '1' }, 7, 99.9).fillDetailsVerified, false);
});

test('normalizeAlpacaOrderStatus: rejected/canceled/expired are terminal', () => {
  assert.equal(normalizeAlpacaOrderStatus({ status: 'rejected' }, 0, 0).status, 'REJECTED');
  assert.equal(normalizeAlpacaOrderStatus({ status: 'canceled' }, 0, 0).status, 'CANCELLED');
  assert.equal(normalizeAlpacaOrderStatus({ status: 'expired' }, 0, 0).status, 'EXPIRED');
});

test('normalizeAlpacaOrderStatus: new/partial/unknown remain OPEN (keep polling)', () => {
  assert.equal(normalizeAlpacaOrderStatus({ status: 'new' }, 0, 0).status, 'OPEN');
  assert.equal(normalizeAlpacaOrderStatus({ status: 'partially_filled' }, 0, 0).status, 'OPEN');
  assert.equal(normalizeAlpacaOrderStatus({ status: 'accepted' }, 0, 0).status, 'OPEN');
  assert.equal(normalizeAlpacaOrderStatus({}, 0, 0).status, 'OPEN');
});

test('normalizeAlpacaOrderStatus: falls back when fill fields are absent/invalid', () => {
  const out = normalizeAlpacaOrderStatus({ status: 'filled' }, 7, 99.9);
  assert.equal(out.status, 'COMPLETE');
  assert.equal(out.filledQuantity, 7);
  assert.equal(out.averagePrice, 99.9);
});
