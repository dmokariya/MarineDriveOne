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
    source: 'ALPACA_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 24800,
    underlyingSymbol: overrides.underlyingSymbol || 'NIFTY',
    goldenGateScore: overrides.goldenGateScore ?? 50,
    netExpectedValueUSD: overrides.netExpectedValueUSD ?? 100,
    expectedTimeHorizon: '15m',
    likelihoodCalculation: { expectedValueUSD: overrides.netExpectedValueUSD ?? 100 } as any,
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
    signal({ symbol: 'BANKNIFTY26SEP52000CE', underlyingSymbol: 'BANKNIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueUSD: 900 }),
    signal({ symbol: 'BANKNIFTY26SEP52100PE', underlyingSymbol: 'BANKNIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueUSD: 800 }),
    signal({ symbol: 'NIFTY26SEP24800CE', underlyingSymbol: 'NIFTY', expiryOrStrike: 'WEEKLY', netExpectedValueUSD: 300 }),
    signal({ symbol: 'NIFTY26OCT25000PE', underlyingSymbol: 'NIFTY', expiryOrStrike: 'MONTHLY', netExpectedValueUSD: 250 })
  ], 'SHADOW', 3);

  assert.deepEqual(ranked.map(s => s.symbol), [
    'BANKNIFTY26SEP52000CE',
    'NIFTY26SEP24800CE',
    'NIFTY26OCT25000PE'
  ]);
});

test('Live auto-trader keeps strict global EV ranking', () => {
  const ranked = rankAutoTraderCandidates([
    signal({ symbol: 'BANKNIFTY26SEP52000CE', underlyingSymbol: 'BANKNIFTY', netExpectedValueUSD: 900 }),
    signal({ symbol: 'BANKNIFTY26SEP52100PE', underlyingSymbol: 'BANKNIFTY', netExpectedValueUSD: 800 }),
    signal({ symbol: 'NIFTY26SEP24800CE', underlyingSymbol: 'NIFTY', netExpectedValueUSD: 300 })
  ], 'LIVE', 2);

  assert.deepEqual(ranked.map(s => s.symbol), ['BANKNIFTY26SEP52000CE', 'BANKNIFTY26SEP52100PE']);
});

test('focus strategies (historical OOS survivors) get a bounded SHADOW priority bump', () => {
  const a = signal({ symbol: 'AAA', underlyingSymbol: 'AAA', strategyVersion: 'MEAN_REVERSION_V1' });
  const b = signal({ symbol: 'BBB', underlyingSymbol: 'BBB', strategyVersion: 'RSI_DIVERGENCE_V1' });
  // Equal candidates: default tie-break is alphabetical.
  assert.equal(rankAutoTraderCandidates([b, a], 'SHADOW', 2)[0].symbol, 'AAA');
  // A focus strategy ranks ahead of an otherwise-tied non-focus candidate.
  const focused = rankAutoTraderCandidates([b, a], 'SHADOW', 2, { focusStrategies: new Set(['RSI_DIVERGENCE_V1']) });
  assert.equal(focused[0].symbol, 'BBB');
  // LIVE never sees the research context.
  const live = rankAutoTraderCandidates([b, a], 'LIVE', 2, { focusStrategies: new Set(['RSI_DIVERGENCE_V1']) });
  assert.equal(live[0].symbol, 'AAA');
});

test('Shadow ranking spreads entries away from an already-crowded underlying', () => {
  const crowded = signal({ symbol: 'SPY261030C00770000', underlyingSymbol: 'SPY', goldenGateScore: 60, netExpectedValueUSD: 500 });
  const fresh = signal({ symbol: 'AAPL261030C00200000', underlyingSymbol: 'AAPL', goldenGateScore: 60, netExpectedValueUSD: 500 });
  const ranked = rankAutoTraderCandidates([crowded, fresh], 'SHADOW', 2, {
    entriesTodayByUnderlying: new Map([['SPY', 4]])
  });
  assert.equal(ranked[0].symbol, 'AAPL261030C00200000', 'an equal-score candidate on a less-concentrated underlying ranks first');

  // Without the concentration context the tie falls back to deterministic order.
  const noCtx = rankAutoTraderCandidates([crowded, fresh], 'SHADOW', 2);
  assert.equal(noCtx.length, 2);
});
