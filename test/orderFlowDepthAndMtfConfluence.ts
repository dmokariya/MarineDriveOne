// test/orderFlowDepthAndMtfConfluence.ts
// Unit verification suite for:
// 1. Order Flow Level-2 Depth Imbalance (top-5 bid/ask volume ratios, institutional absorption, flow bias)
// 2. Multi-Timeframe (MTF) Trend Confluence (1m, 5m, 15m resampling and directional alignment)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDepthImbalance } from '../src/utils/quant/orderFlowDepth';
import { resampleCandles, evaluateMultiTimeframeAlignment } from '../src/utils/quant/multiTimeframeConfluence';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator';
import { CandleData } from '../src/types';

test('Order Flow Depth: calculates top-5 bid/ask ratio and detects strong buy flow pressure', () => {
  const depth = {
    buy: [
      { price: 120.0, quantity: 450, orders: 12 },
      { price: 119.5, quantity: 300, orders: 8 },
      { price: 119.0, quantity: 250, orders: 6 }
    ],
    sell: [
      { price: 120.5, quantity: 100, orders: 4 },
      { price: 121.0, quantity: 100, orders: 3 },
      { price: 121.5, quantity: 100, orders: 2 }
    ]
  };

  const result = calculateDepthImbalance(depth, 120.0, 'BUY');

  assert.equal(result.totalBidQty, 1000);
  assert.equal(result.totalAskQty, 300);
  assert.ok(result.imbalanceRatio > 3.0, 'Imbalance ratio should exceed 3.0');
  assert.ok(result.imbalanceNormalized > 0.35, 'Normalized imbalance should reflect strong buy bias');
  assert.equal(result.flowBias, 'STRONG_BUY_PRESSURE');
  assert.ok(result.scoreAdjustment > 0, 'Buy order should receive positive score adjustment');
});

test('Order Flow Depth: detects strong sell pressure and penalizes buy direction', () => {
  const depth = {
    buy: [
      { price: 100.0, quantity: 50, orders: 2 },
      { price: 99.5, quantity: 50, orders: 2 }
    ],
    sell: [
      { price: 100.5, quantity: 600, orders: 15 },
      { price: 101.0, quantity: 400, orders: 10 }
    ]
  };

  const buyOrderResult = calculateDepthImbalance(depth, 100.0, 'BUY');
  assert.equal(buyOrderResult.flowBias, 'STRONG_SELL_PRESSURE');
  assert.ok(buyOrderResult.scoreAdjustment < 0, 'BUY signal should be penalized under heavy ask pressure');

  const sellOrderResult = calculateDepthImbalance(depth, 100.0, 'SELL');
  assert.ok(sellOrderResult.scoreAdjustment > 0, 'SELL signal should receive bonus under heavy ask pressure');
});

test('MTF Confluence: resamples 1-minute candles into 5-minute and 15-minute bars', () => {
  // Base time aligned to exact 15m boundary (09:00:00.000)
  const baseTime = Math.floor(1725000000000 / (15 * 60 * 1000)) * (15 * 60 * 1000);
  const candles1m: CandleData[] = [];

  for (let i = 0; i < 30; i++) {
    candles1m.push({
      time: `09:${i < 10 ? '0' + i : i}`,
      timestamp: baseTime + i * 60 * 1000,
      open: 24500 + i * 2,
      high: 24500 + i * 2 + 5,
      low: 24500 + i * 2 - 2,
      close: 24500 + i * 2 + 3,
      volume: 1000
    });
  }

  const candles5m = resampleCandles(candles1m, 5);
  assert.equal(candles5m.length, 6, '30 1m candles should produce 6 5m bars');
  assert.equal(candles5m[0].open, candles1m[0].open);
  assert.equal(candles5m[0].close, candles1m[4].close);
  assert.equal(
    candles5m[0].time,
    new Date(candles5m[0].timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    'cached formatter must preserve the original time label'
  );

  const candles15m = resampleCandles(candles1m, 15);
  assert.equal(candles15m.length, 2, '30 1m candles should produce 2 15m bars');
  assert.equal(candles15m[0].open, candles1m[0].open);
  assert.equal(candles15m[0].close, candles1m[14].close);
});

test('MTF Confluence: validates bullish trend alignment across timeframes', () => {
  const baseTime = 1725000000000;
  const candles1m: CandleData[] = [];

  // Strong ascending price action
  for (let i = 0; i < 45; i++) {
    candles1m.push({
      time: `09:${i < 10 ? '0' + i : i}`,
      timestamp: baseTime + i * 60 * 1000,
      open: 24500 + i * 5,
      high: 24500 + i * 5 + 8,
      low: 24500 + i * 5 - 1,
      close: 24500 + i * 5 + 6,
      volume: 2000
    });
  }

  const mtf = evaluateMultiTimeframeAlignment(candles1m, 'BUY');

  assert.equal(mtf.overallDirection, 'BULLISH');
  assert.equal(mtf.isAligned, true);
  assert.ok(mtf.alignmentScore >= 70, 'Aligned trend should have high alignment score');
  assert.ok(mtf.scoreAdjustment > 0, 'Aligned bullish trend should give positive score boost');
  assert.equal(mtf.counterTrendWarning, false);
});

test('MTF Confluence: detects counter-trend trade attempt and triggers warning penalty', () => {
  const baseTime = 1725000000000;
  const candles1m: CandleData[] = [];

  // Strong descending price action
  for (let i = 0; i < 45; i++) {
    candles1m.push({
      time: `09:${i < 10 ? '0' + i : i}`,
      timestamp: baseTime + i * 60 * 1000,
      open: 24500 - i * 5,
      high: 24500 - i * 5 + 2,
      low: 24500 - i * 5 - 8,
      close: 24500 - i * 5 - 6,
      volume: 2000
    });
  }

  // Attempting to BUY into a strong bearish MTF regime
  const mtf = evaluateMultiTimeframeAlignment(candles1m, 'BUY');

  assert.equal(mtf.overallDirection, 'BEARISH');
  assert.equal(mtf.counterTrendWarning, true);
  assert.ok(mtf.scoreAdjustment < 0, 'Counter-trend BUY should receive negative score penalty');
});

test('Integrated Contract Evaluator: incorporates Depth Imbalance & MTF into live signal scoring', () => {
  const baseTime = 1725000000000;
  const candles1m: CandleData[] = [];

  for (let i = 0; i < 35; i++) {
    candles1m.push({
      time: `09:${i < 10 ? '0' + i : i}`,
      timestamp: baseTime + i * 60 * 1000,
      open: 24600 + i * 3,
      high: 24600 + i * 3 + 5,
      low: 24600 + i * 3 - 2,
      close: 24600 + i * 3 + 4,
      volume: 1500
    });
  }

  const liveQuoteWithBuyDepth = {
    tradingsymbol: 'NIFTY 24600 CE',
    lastPrice: 125,
    volume: 55000,
    depth: {
      buy: [{ price: 124.9, quantity: 800, orders: 10 }],
      sell: [{ price: 125.1, quantity: 150, orders: 4 }]
    }
  };

  const evalResult = evaluateContractQuantMetrics(
    'NIFTY 24600 CE',
    125,
    liveQuoteWithBuyDepth,
    { NIFTY: 24700, 'INDIA VIX': 13.8 },
    candles1m
  );

  assert.ok(typeof evalResult.winProbabilityPct === 'number');
  assert.ok(evalResult.winProbabilityPct >= 50, 'High liquidity + MTF aligned setup should have solid win probability');
  assert.equal(evalResult.executionVerdict, 'EXECUTE_ORDER');
});
