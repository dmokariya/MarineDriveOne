import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateRelativeStrength } from '../src/utils/regimeRouter.js';
import { canonicalMarketSymbol } from '../src/utils/liveMarketPresentation.js';
import { mapAlpacaExchange } from '../src/utils/alpacaReconciliation.js';

function candles(closes: number[]) {
  return closes.map((close, i) => ({
    timestampMs: i * 60_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 100
  })) as any[];
}

test('relative strength is not fabricated when benchmark history is missing', () => {
  const asset = candles([100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
  const report = calculateRelativeStrength('AAPL', 110, asset);

  assert.equal(report.rsRatioVsNifty, 1);
  assert.equal(report.rsTrend, 'MARKET_PERFORMER');
  assert.match(report.summary, /RS vs SPY unavailable/);
  assert.match(report.summary, /Breadth unavailable/);
});

test('relative strength is measured against SPY only when both histories exist', () => {
  const asset = candles([100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 120]);
  const benchmark = candles([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100]);
  const report = calculateRelativeStrength('AAPL', 120, asset, {}, {}, benchmark);

  assert.ok(report.rsRatioVsNifty > 1.01);
  assert.match(report.summary, /RS Ratio .* vs SPY/);
});

test('breadth counts only live price+VWAP pairs and never invents a baseline', () => {
  const asset = candles([100, 100, 100]);
  const report = calculateRelativeStrength('AAPL', 100, asset, {}, {
    AAPL: { lastPrice: 10, vwap: 9 },
    MSFT: { last_price: 10, vwap: 11 }
  });

  assert.equal(report.heavyweightsAboveVwapCount, 1);
  assert.equal(report.constituentBreadthPct, 50);
  assert.match(report.summary, /1\/2 sampled heavyweights above VWAP/);
});

test('US display symbols carry no India aliases or exchange defaults', () => {
  assert.equal(canonicalMarketSymbol('NASDAQ:SPY'), 'SPY');
  assert.equal(canonicalMarketSymbol(' spy '), 'SPY');
  assert.equal(canonicalMarketSymbol('NFO:NSE:NIFTY 50'), 'NIFTY50');
  assert.equal(mapAlpacaExchange('SPY'), 'NASDAQ');
  assert.equal(mapAlpacaExchange('AAPL260116C00150000'), 'CBOE');
});
