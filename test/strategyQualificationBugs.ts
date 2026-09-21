// Regression: strategies that could NEVER qualify due to self-referential /
// impossible conditions must now qualify under valid market shapes.
//   - BULL_FLAG_BREAKOUT_V1: flag window included the breakout bar.
//   - DONCHIAN_BREAKOUT_V1: channel included the current bar.
//   - OBV_DIVERGENCE_V1: bullish branch compared OBV to a window max (impossible).

import assert from 'node:assert/strict';
import test from 'node:test';

import { STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';
import type { CandleData } from '../src/types.js';

function candle(close: number, opts: { high?: number; low?: number; volume?: number } = {}): CandleData {
  return {
    time: '',
    timestamp: 0,
    open: close,
    high: opts.high ?? close + 0.25,
    low: opts.low ?? close - 0.25,
    close,
    volume: opts.volume ?? 1000
  } as CandleData;
}

test('BULL_FLAG_BREAKOUT_V1 qualifies on an impulse + tight flag + breakout', () => {
  const candles: CandleData[] = [];
  for (let i = 0; i < 21; i++) candles.push(candle(100));
  for (const c of [100.8, 101.6, 102.4, 103.2, 104.0]) candles.push(candle(c)); // impulse 21..25
  candles.push(candle(103.95, { high: 104.15, low: 103.75 })); // flag 26
  candles.push(candle(104.0, { high: 104.2, low: 103.8 })); // flag 27
  candles.push(candle(103.97, { high: 104.17, low: 103.77 })); // flag 28
  candles.push(candle(104.0)); // current bar 29 (excluded from flag)
  const signal = STRATEGY_REGISTRY['BULL_FLAG_BREAKOUT_V1'].evaluateSignal(candles, 104.5, 1.5, false);
  assert.equal(signal.isQualified, true, 'bull flag breakout must qualify');
  assert.equal(signal.direction, 'BUY');
});

test('DONCHIAN_BREAKOUT_V1 qualifies when price clears the prior 20-bar high', () => {
  const candles: CandleData[] = [];
  for (let i = 0; i < 25; i++) candles.push(candle(100, { high: 100.5, low: 99.5 }));
  const signal = STRATEGY_REGISTRY['DONCHIAN_BREAKOUT_V1'].evaluateSignal(candles, 102, 1.5, false);
  assert.equal(signal.isQualified, true, 'Donchian breakout must qualify above the prior channel');
  assert.equal(signal.direction, 'BUY');
});

test('OBV_DIVERGENCE_V1 bullish branch qualifies on price lower-low with OBV higher-low', () => {
  const candles: CandleData[] = [];
  for (let i = 0; i < 20; i++) candles.push(candle(100, { high: 101, low: 100, volume: 1 }));
  candles.push(candle(98, { high: 100, low: 98, volume: 1 })); // prior low at index 20
  candles.push(candle(100, { high: 101, low: 99, volume: 1 }));
  candles.push(candle(102, { high: 103, low: 101, volume: 1 }));
  candles.push(candle(104, { high: 105, low: 103, volume: 1 }));
  candles.push(candle(97, { high: 104, low: 96.5, volume: 1 })); // new low, OBV still higher
  const signal = STRATEGY_REGISTRY['OBV_DIVERGENCE_V1'].evaluateSignal(candles, 97, 1.5, false);
  assert.equal(signal.isQualified, true, 'bullish OBV divergence must qualify');
  assert.equal(signal.direction, 'BUY');
});
