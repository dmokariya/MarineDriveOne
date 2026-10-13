// test/multiTimeframeCandles.ts
// Verification for the multi-timeframe candle ladder:
// 1. resampleOHLCV performs true OHLCV aggregation (not subsampling).
// 2. buildTimeframeLadder derives higher intervals, keeps the base, skips finer.
// 3. evaluateMultiTimeframeTrend now spans 5m/15m/30m/1h/4h via real resampling.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CandleData } from '../src/types.js';
import { resampleOHLCV, buildTimeframeLadder } from '../src/utils/quant/candleResampler.js';
import { evaluateMultiTimeframeTrend } from '../src/utils/edgeEngine.js';

function candle(timestamp: number, open: number, high: number, low: number, close: number, volume: number): CandleData {
  return { time: new Date(timestamp).toISOString(), timestamp, open, high, low, close, volume };
}

function monotonicSeries(count: number, start: number, step: number, intervalMs = 300_000): CandleData[] {
  const out: CandleData[] = [];
  for (let i = 0; i < count; i++) {
    const px = start + i * step;
    const ts = i * intervalMs;
    out.push(candle(ts, px, px + 1, px - 1, px + step * 0.5, 100));
  }
  return out;
}

test('resampleOHLCV aggregates open/high/low/close/volume into the bucket', () => {
  const bars = [
    candle(0, 10, 12, 9, 11, 100),
    candle(300_000, 11, 15, 10, 14, 200),
    candle(600_000, 14, 16, 13, 15, 300)
  ];
  const out = resampleOHLCV(bars, 15);
  assert.equal(out.length, 1, 'three 5m bars collapse into one 15m bar');
  assert.equal(out[0].open, 10, 'open is the first bar open');
  assert.equal(out[0].high, 16, 'high is the max');
  assert.equal(out[0].low, 9, 'low is the min');
  assert.equal(out[0].close, 15, 'close is the last bar close');
  assert.equal(out[0].volume, 600, 'volume is summed');
  assert.equal(out[0].timestamp, 0, 'timestamp is the bucket start');
});

test('resampleOHLCV buckets across multiple intervals and sorts oldest-first', () => {
  const bars = [
    candle(900_000, 20, 21, 19, 20, 10),
    candle(0, 10, 12, 9, 11, 100),
    candle(300_000, 11, 15, 10, 14, 200),
    candle(600_000, 14, 16, 13, 15, 300)
  ];
  const out = resampleOHLCV(bars, 15);
  assert.equal(out.length, 2, 'four bars span two 15m buckets');
  assert.deepEqual(out.map((b) => b.timestamp), [0, 900_000], 'buckets ordered oldest-first');
  assert.equal(out[0].volume, 600, 'first bucket summed');
  assert.equal(out[1].volume, 10, 'second bucket isolated');
});

test('resampleOHLCV drops malformed rows and never fabricates a bar', () => {
  const bars = [
    candle(0, 10, 12, 9, 11, 100),
    { ...candle(300_000, 11, 15, 10, 14, 200), close: NaN },
    { ...candle(600_000, 14, 16, 13, 15, 300), high: 1, low: 20 },
    candle(900_000, 15, 17, 14, 16, 400)
  ];
  const out = resampleOHLCV(bars, 15);
  assert.equal(out.length, 2, 'only the two valid bars survive');
  assert.ok(out.every((b) => Number.isFinite(b.close) && b.high >= b.low));
});

test('resampleOHLCV returns cleaned input for interval <= 1', () => {
  const bars = [candle(300_000, 1, 2, 0.5, 1.5, 5), candle(0, 1, 2, 0.5, 1.5, 5)];
  const out = resampleOHLCV(bars, 1);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((b) => b.timestamp), [0, 300_000]);
});

test('buildTimeframeLadder keeps the base interval, resamples higher, skips finer', () => {
  const base = monotonicSeries(40, 100, 0.5, 300_000);
  const ladder = buildTimeframeLadder(base, 15, ['5m', '15m', '30m', '60m']);
  assert.equal(ladder['5m'], undefined, 'cannot synthesize finer than the base');
  assert.equal(ladder['15m']?.length, base.length, 'base interval returned unchanged');
  assert.ok((ladder['30m']?.length ?? 0) < base.length, 'higher interval has fewer bars');
  assert.ok((ladder['60m']?.length ?? 0) < (ladder['30m']?.length ?? 0), '60m coarser than 30m');
});

test('evaluateMultiTimeframeTrend spans five timeframes on a clean uptrend', () => {
  const candles = monotonicSeries(300, 100, 0.2, 300_000);
  const mtf = evaluateMultiTimeframeTrend(candles, candles[candles.length - 1].close);
  assert.equal(mtf.status, 'PERFECT_BULLISH', 'all five timeframes are bullish');
  assert.equal(mtf.alignmentScore, 95);
  assert.ok(mtf.bars.m30, '30m bar is populated');
  assert.ok(mtf.bars.h4, '4h bar is populated');
  assert.equal(mtf.bars.m30?.timeframe, '30m');
  assert.equal(mtf.bars.h4?.timeframe, '4h');
  assert.ok(mtf.summary.includes('30m') && mtf.summary.includes('4h'), 'summary names the new timeframes');
});

test('evaluateMultiTimeframeTrend reads bearish alignment on a clean downtrend', () => {
  const candles = monotonicSeries(300, 200, -0.2, 300_000);
  const mtf = evaluateMultiTimeframeTrend(candles, candles[candles.length - 1].close);
  assert.equal(mtf.status, 'PERFECT_BEARISH', 'all five timeframes are bearish');
  assert.equal(mtf.alignmentScore, 95);
});
