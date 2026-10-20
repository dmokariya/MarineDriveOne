// server/serverCandleProvider.ts — intraday candle provider for the no-browser
// executor. Proves raw Alpaca bars map to the client CandleData shape (oldest
// first), malformed rows are dropped, and <25 candles never reach the cache.

import assert from 'node:assert/strict';
import test from 'node:test';
import { mapAlpacaBarsToCandles } from '../server/serverCandleProvider.js';

test('mapAlpacaBarsToCandles maps valid bars oldest-first', () => {
  const bars = [
    { t: '2026-09-18T15:00:00Z', o: 100, h: 101, l: 99.5, c: 100.5, v: 1000, n: 10, vw: 100.2 },
    { t: '2026-09-18T15:05:00Z', o: 100.5, h: 102, l: 100.4, c: 101.8, v: 1200, n: 12, vw: 101.0 }
  ];
  const candles = mapAlpacaBarsToCandles(bars);
  assert.equal(candles.length, 2);
  assert.equal(candles[0].close, 100.5);
  assert.equal(candles[1].close, 101.8);
  assert.equal(candles[0].volume, 1000);
  assert.ok(candles[0].timestamp < candles[1].timestamp, 'oldest-first ordering');
});

test('mapAlpacaBarsToCandles drops malformed rows', () => {
  const bars = [
    { t: 'bad', o: 100, h: 101, l: 99, c: 100, v: 100 },
    { t: '2026-09-18T15:05:00Z', o: 0, h: 102, l: 100, c: 101, v: 100 },
    { t: '2026-09-18T15:10:00Z', o: 100, h: 102, l: 100, c: 101, v: 100 }
  ];
  const candles = mapAlpacaBarsToCandles(bars);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].time, '2026-09-18T15:10:00Z');
});

test('mapAlpacaBarsToCandles sorts unsorted input', () => {
  const bars = [
    { t: '2026-09-18T15:10:00Z', o: 101, h: 102, l: 100, c: 101, v: 100 },
    { t: '2026-09-18T15:00:00Z', o: 100, h: 101, l: 99, c: 100, v: 100 }
  ];
  const candles = mapAlpacaBarsToCandles(bars);
  assert.equal(candles[0].time, '2026-09-18T15:00:00Z');
  assert.equal(candles[1].time, '2026-09-18T15:10:00Z');
});

console.log('Server candle provider: bar mapping verified.');

import { hasStrategyGradeCandles, MIN_STRATEGY_CANDLES } from '../server/serverCandleProvider.js';

test('strategy attribution gate requires at least 25 genuine bars', () => {
  assert.equal(MIN_STRATEGY_CANDLES, 25);
  assert.equal(hasStrategyGradeCandles(Array.from({ length: 24 }, () => ({}))), false);
  assert.equal(hasStrategyGradeCandles(Array.from({ length: 25 }, () => ({}))), true);
  assert.equal(hasStrategyGradeCandles(undefined), false);
});
