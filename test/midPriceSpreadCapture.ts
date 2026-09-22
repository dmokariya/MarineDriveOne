import assert from 'node:assert/strict';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator.js';
import { resolveAlpacaEntryRequest } from '../src/utils/alpacaEntryResolution.js';
import type { LiveTradeSignal } from '../src/types.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

function mockOptionSignal(overrides: Partial<LiveTradeSignal> = {}): LiveTradeSignal {
  return {
    id: 'test-sig-1',
    symbol: 'SPY260926C00580000',
    underlyingSymbol: 'SPY',
    category: 'SPY_FNO',
    assetName: 'SPY 580 CE',
    direction: 'BUY',
    optionStyle: 'CALL',
    timeframe: '5m',
    entryPrice: 5.10,
    targetPrice: 7.00,
    stopLossPrice: 4.00,
    winProbabilityPct: 65,
    riskRewardRatio: 1.73,
    confidenceLevel: 'HIGH',
    indicatorConfluence: [],
    timestamp: '10:00:00 AM',
    expectedTimeHorizon: '30 - 45 Mins',
    source: 'ALPACA_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 580,
    expiryDate: '2026-09-26',
    ...overrides
  } as LiveTradeSignal;
}

// 1. evaluateContractQuantMetrics computes midPrice from depth
test('evaluateContractQuantMetrics computes exact midPrice from depth quotes', () => {
  const quote = {
    lastPrice: 5.00,
    volume: 50000,
    depth: {
      buy: [{ price: 4.90, quantity: 200, orders: 5 }],
      sell: [{ price: 5.10, quantity: 200, orders: 5 }]
    }
  };

  const evalRes = evaluateContractQuantMetrics(
    'SPY 580 CE',
    5.00,
    quote,
    { SPY: 580 }
  );

  assert.equal(evalRes.entryPrice, 5.10, 'Institutional entry price is at Best Ask ($5.10)');
  assert.equal(evalRes.midPrice, 5.00, 'Mid-price must be calculated as ($4.90 + $5.10) / 2 = $5.00');
});

// 2. resolveAlpacaEntryRequest prices limit order at midPrice
test('resolveAlpacaEntryRequest prices option limit order at midPrice to capture 50% spread', () => {
  const signalWithMid = mockOptionSignal({
    entryPrice: 5.10,
    midPrice: 5.00
  });

  const res = resolveAlpacaEntryRequest(signalWithMid);
  assert.equal(res.ok, true);
  assert.equal(res.order?.type, 'limit');
  assert.equal(res.order?.limit_price, 5.00, 'Limit order must be placed at mid-price $5.00 instead of ask $5.10');
  
  // Edge captured: ($5.10 ask - $5.00 mid) * 100 multiplier = $10.00 per contract saved!
  const spreadCapturedUSD = +((signalWithMid.entryPrice - (res.order?.limit_price || 0)) * 100).toFixed(2);
  assert.equal(spreadCapturedUSD, 10.00);
});

// 3. Fallback to entryPrice when midPrice is not provided
test('resolveAlpacaEntryRequest falls back to entryPrice when midPrice is absent', () => {
  const signalWithoutMid = mockOptionSignal({
    entryPrice: 3.25,
    midPrice: undefined
  });

  const res = resolveAlpacaEntryRequest(signalWithoutMid);
  assert.equal(res.ok, true);
  assert.equal(res.order?.type, 'limit');
  assert.equal(res.order?.limit_price, 3.25, 'Falls back to entryPrice 3.25 when midPrice is omitted');
});

// 4. Explicit options.midPrice overrides signal
test('resolveAlpacaEntryRequest honors explicit options.midPrice parameter', () => {
  const signal = mockOptionSignal({
    entryPrice: 5.10,
    midPrice: 5.00
  });

  const res = resolveAlpacaEntryRequest(signal, { midPrice: 4.98 });
  assert.equal(res.ok, true);
  assert.equal(res.order?.limit_price, 4.98, 'Explicit option midPrice must override');
});

console.log(`\nAll ${passed} mid-price spread capture tests passed.`);
