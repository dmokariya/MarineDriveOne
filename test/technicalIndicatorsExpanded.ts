import assert from 'node:assert';
import {
  calculateSMA,
  calculateMACD,
  calculateStochastic,
  calculateCCI,
  calculateWilliamsR,
  calculateMFI,
  calculateOBVSeries,
  calculateDonchian,
  calculateKeltnerChannel,
  calculateIchimoku,
  calculateHullMA,
  toHeikinAshi,
  detectCandlePatterns
} from '../src/utils/technicalIndicators.js';
import type { CandleData } from '../src/types.js';

function candle(ts: number, open: number, high: number, low: number, close: number, volume = 1000): CandleData {
  return { time: new Date(ts).toISOString(), timestamp: ts, open, high, low, close, volume };
}

function trend(base: number, slope: number, n = 60): CandleData[] {
  const out: CandleData[] = [];
  let p = base;
  const t0 = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    p += slope;
    out.push(candle(t0 + i * 60_000, p - slope / 2, p + 0.3, p - 0.3, p, 1000 + i * 10));
  }
  return out;
}

const up = trend(100, 0.4);
const down = trend(100, -0.4);

// 1. SMA reflects direction.
const smaUp = calculateSMA(up, 20);
const smaDown = calculateSMA(down, 20);
assert.ok(smaUp !== undefined && smaDown !== undefined && smaUp > smaDown, 'SMA follows direction');

// 2. MACD histogram sign matches trend; insufficient history fails closed.
const macdUp = calculateMACD(up);
const macdDown = calculateMACD(down);
assert.ok(macdUp && macdUp.histogram > 0, 'MACD histogram positive in uptrend');
assert.ok(macdDown && macdDown.histogram < 0, 'MACD histogram negative in downtrend');
assert.equal(calculateMACD(up.slice(0, 20)), undefined, 'MACD fails closed on short history');

// 3. Oscillators are bounded and present.
const stoch = calculateStochastic(up);
assert.ok(stoch && stoch.k >= 0 && stoch.k <= 100 && stoch.d >= 0 && stoch.d <= 100, 'Stochastic bounded 0..100');
const cciUp = calculateCCI(up);
assert.ok(cciUp !== undefined && cciUp > 0, 'CCI positive in uptrend');
const wrUp = calculateWilliamsR(up);
assert.ok(wrUp !== undefined && wrUp <= 0 && wrUp >= -100, 'Williams %R bounded -100..0');
const mfiUp = calculateMFI(up);
assert.ok(mfiUp !== undefined && mfiUp >= 0 && mfiUp <= 100, 'MFI bounded 0..100');

// 4. OBV rises in an uptrend.
const obv = calculateOBVSeries(up);
assert.ok(obv && obv[obv.length - 1] > obv[0], 'OBV accumulates higher in uptrend');

// 5. Channels are coherent.
const donchian = calculateDonchian(up, 20);
assert.ok(donchian && donchian.upper >= donchian.lower, 'Donchian upper >= lower');
const keltner = calculateKeltnerChannel(up, 20);
assert.ok(keltner && keltner.upper >= keltner.middle && keltner.middle >= keltner.lower, 'Keltner channel ordered');
const ichimoku = calculateIchimoku(up);
assert.ok(ichimoku && ichimoku.tenkanSen !== undefined && ichimoku.kijunSen !== undefined, 'Ichimoku present');

// 6. Hull MA finite; Heikin-Ashi transforms all candles; patterns detect.
const hull = calculateHullMA(up, 9);
assert.ok(hull !== undefined && Number.isFinite(hull), 'Hull MA finite');
const ha = toHeikinAshi(up);
assert.equal(ha.length, up.length, 'Heikin-Ashi preserves length');
assert.ok(ha.every((c) => c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)), 'Heikin-Ashi candles coherent');

// 7. Candle patterns: a hammer (long lower wick, small body) and an engulfing bar.
const hammerBar = candle(Date.now(), 100, 100.05, 97, 99.9); // small body, long lower wick, tiny upper wick
const prevBar = candle(Date.now() - 60_000, 100, 100.5, 99.5, 100.2);
assert.equal(detectCandlePatterns([prevBar, hammerBar]).hammer, true, 'hammer detected');
const bullEngulf = candle(Date.now(), 99, 102, 98.5, 101.5); // engulfs a red bar
const redPrev = candle(Date.now() - 60_000, 101, 101.2, 99.8, 100);
assert.equal(detectCandlePatterns([redPrev, bullEngulf]).bullishEngulfing, true, 'bullish engulfing detected');

console.log('Expanded technical indicators: all primitives verified.');
