import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTradeSignal } from '../src/types';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation';

function signal(overrides: Partial<LiveTradeSignal>): LiveTradeSignal {
  return {
    id: overrides.symbol || 'SIG',
    symbol: overrides.symbol || 'NIFTY26SEP24800CE',
    category: 'NIFTY_FNO',
    assetName: overrides.assetName || overrides.symbol || 'NIFTY26SEP24800CE',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 120,
    stopLossPrice: 90,
    winProbabilityPct: 50,
    riskRewardRatio: overrides.riskRewardRatio ?? 1,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ZERODHA_KITE_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 24800,
    underlyingSymbol: overrides.underlyingSymbol || 'NIFTY',
    goldenGateScore: overrides.goldenGateScore ?? 50,
    netExpectedValueINR: overrides.netExpectedValueINR ?? 100,
    expectedTimeHorizon: '15m',
    likelihoodCalculation: { expectedValueINR: overrides.netExpectedValueINR ?? 100 } as any,
    zerodhaPayload: {
      tradingsymbol: overrides.symbol || 'NIFTY26SEP24800CE',
      exchange: 'NFO',
      transaction_type: 'BUY',
      quantity: 65,
      order_type: 'LIMIT',
      product: 'MIS',
      price: 100
    },
    ...overrides
  };
}

test('Shadow auto-trader diversifies first batch across underlying and expiry buckets', () => {
  const ranked = rankAutoTraderCandidates([
    signal({ symbol: 'BANKNIFTY26SEP52000CE', underlyingSymbol: 'BANKNIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueINR: 900 }),
    signal({ symbol: 'BANKNIFTY26SEP52100PE', underlyingSymbol: 'BANKNIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueINR: 800 }),
    signal({ symbol: 'NIFTY26SEP24800CE', underlyingSymbol: 'NIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueINR: 300 }),
    signal({ symbol: 'NIFTY26OCT25000PE', underlyingSymbol: 'NIFTY', expiryOrStrike: 'MONTHLY', netExpectedValueINR: 250 })
  ], 'SHADOW', 3);

  assert.deepEqual(ranked.map(s => s.symbol), [
    'BANKNIFTY26SEP52000CE',
    'NIFTY26SEP24800CE',
    'NIFTY26OCT25000PE'
  ]);
});

test('Live auto-trader keeps strict global EV ranking', () => {
  const ranked = rankAutoTraderCandidates([
    signal({ symbol: 'BANKNIFTY26SEP52000CE', underlyingSymbol: 'BANKNIFTY', netExpectedValueINR: 900 }),
    signal({ symbol: 'BANKNIFTY26SEP52100PE', underlyingSymbol: 'BANKNIFTY', netExpectedValueINR: 800 }),
    signal({ symbol: 'NIFTY26SEP24800CE', underlyingSymbol: 'NIFTY', netExpectedValueINR: 300 })
  ], 'LIVE', 2);

  assert.deepEqual(ranked.map(s => s.symbol), ['BANKNIFTY26SEP52000CE', 'BANKNIFTY26SEP52100PE']);
});
