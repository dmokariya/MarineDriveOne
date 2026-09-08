// test/alpacaEntryResolution.ts
// Tests for signal -> Alpaca (OCC) order resolution (GG-MD-ORD-001).

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAlpacaEntryRequest } from '../src/utils/alpacaEntryResolution.js';
import type { LiveTradeSignal } from '../src/types.js';

function signal(over: Partial<LiveTradeSignal> = {}): LiveTradeSignal {
  return {
    id: 's1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    assetName: 'AAPL',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 150,
    targetPrice: 155,
    stopLossPrice: 145,
    winProbabilityPct: 70,
    riskRewardRatio: 2,
    confidenceLevel: 'HIGH',
    indicatorConfluence: [],
    timestamp: '10:30:00 AM',
    expectedTimeHorizon: '30 - 90 Mins',
    source: 'ALPACA_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 150,
    underlyingSymbol: 'AAPL',
    optionStyle: 'EQUITY',
    ...over,
  } as LiveTradeSignal;
}

test('equity signal maps to plain ticker market order', () => {
  const r = resolveAlpacaEntryRequest(signal());
  assert.equal(r.ok, true);
  assert.equal(r.order?.symbol, 'AAPL');
  assert.equal(r.order?.type, 'market');
  assert.equal(r.order?.side, 'buy');
});

test('option signal builds OCC symbol and a limit order', () => {
  const r = resolveAlpacaEntryRequest(
    signal({
      symbol: 'SPY25FEB580CE',
      underlyingSymbol: 'SPY',
      optionStyle: 'CALL',
      direction: 'BUY',
      entryPrice: 3.25,
      expiryDate: '2025-02-28',
    })
  );
  assert.equal(r.ok, true);
  assert.equal(r.order?.symbol, 'SPY250228C00580000');
  assert.equal(r.order?.type, 'limit');
  assert.equal(r.order?.limit_price, 3.25);
  assert.equal(r.order?.qty, 1);
});

test('put option maps to P OCC and sell side', () => {
  const r = resolveAlpacaEntryRequest(
    signal({
      symbol: 'QQQ25MAR480PE',
      underlyingSymbol: 'QQQ',
      optionStyle: 'PUT',
      direction: 'SELL',
      entryPrice: 5.5,
      expiryDate: '2025-03-21',
    })
  );
  assert.equal(r.ok, true);
  assert.equal(r.order?.symbol, 'QQQ250321P00480000');
  assert.equal(r.order?.side, 'sell');
});

test('option without expiry fails closed', () => {
  const r = resolveAlpacaEntryRequest(
    signal({ symbol: 'SPY25FEB580CE', underlyingSymbol: 'SPY', optionStyle: 'CALL' })
  );
  assert.equal(r.ok, false);
  assert.ok(r.reason?.includes('expiry'));
});

test('option without valid strike fails closed', () => {
  const r = resolveAlpacaEntryRequest(
    signal({
      symbol: 'SPY25FEB0CE',
      underlyingSymbol: 'SPY',
      optionStyle: 'CALL',
      expiryDate: '2025-02-28',
    })
  );
  assert.equal(r.ok, false);
  assert.ok(r.reason?.includes('strike'));
});
