import assert from 'node:assert/strict';
import {
  classifyMarketRegime6Way,
  classifyLegacyRegime,
  directionalRegimeFromLegacy,
  volatilityRegimeFromLegacy,
  isTrendingRegime,
  isRangeRegime,
  isHighVolatilityRegime,
  isLowVolatilityRegime,
  isUncertainRegime,
  isLearnableRegime,
  isTrendAligned,
  isCounterTrend,
  trendAlignmentLabel
} from '../src/utils/marketRegimeClassifier.js';

// Canonical 6-way classification from honest directional/volatility primitives.

// 1. HIGH volatility overrides direction regardless of trend.
assert.equal(classifyMarketRegime6Way('TREND_UP', 'HIGH').regime6Way, 'HIGH_VOLATILITY');
assert.equal(classifyMarketRegime6Way('TREND_DOWN', 'HIGH').regime6Way, 'HIGH_VOLATILITY');

// 2. LOW volatility (and COMPRESSION) is its own regime.
assert.equal(classifyMarketRegime6Way('TREND_UP', 'LOW').regime6Way, 'LOW_VOLATILITY');
assert.equal(classifyMarketRegime6Way('TREND_DOWN', 'COMPRESSION').regime6Way, 'LOW_VOLATILITY');

// 3. Directional regimes under normal volatility.
assert.equal(classifyMarketRegime6Way('TREND_UP', 'NORMAL').regime6Way, 'TRENDING_UP');
assert.equal(classifyMarketRegime6Way('TREND_DOWN', 'NORMAL').regime6Way, 'TRENDING_DOWN');
assert.equal(classifyMarketRegime6Way('RANGE', 'NORMAL').regime6Way, 'RANGE_BOUND');

// 4. Unknown/uncertain fails closed to UNCERTAIN.
assert.equal(classifyMarketRegime6Way('UNCERTAIN', 'NORMAL').regime6Way, 'UNCERTAIN');
assert.equal(classifyMarketRegime6Way('TREND_UP', 'UNKNOWN').regime6Way, 'TRENDING_UP'); // UNKNOWN volatility does not override
assert.equal(classifyMarketRegime6Way('UNCERTAIN', 'UNKNOWN').regime6Way, 'UNCERTAIN');

// 5. Legacy normalization maps the canonical US/GG strings.
assert.equal(directionalRegimeFromLegacy('BULLISH_TREND'), 'TREND_UP');
assert.equal(directionalRegimeFromLegacy('BEARISH_TREND'), 'TREND_DOWN');
assert.equal(directionalRegimeFromLegacy('CHOPPY_SIDEWAYS'), 'RANGE');
assert.equal(directionalRegimeFromLegacy(undefined), 'UNCERTAIN');
assert.equal(directionalRegimeFromLegacy('UNKNOWN_THING'), 'UNCERTAIN');
assert.equal(volatilityRegimeFromLegacy('SQUEEZE_COMPRESSION'), 'LOW');
assert.equal(volatilityRegimeFromLegacy('EXPANDING'), 'HIGH');
assert.equal(volatilityRegimeFromLegacy(undefined), 'UNKNOWN');

// 6. classifyLegacyRegime end-to-end never throws, fails closed.
const legacy = classifyLegacyRegime('BULLISH_TREND', 'NORMAL');
assert.equal(legacy.regime6Way, 'TRENDING_UP');
const empty = classifyLegacyRegime(undefined, undefined);
assert.equal(empty.regime6Way, 'UNCERTAIN');

// 7. Regime predicates.
assert.equal(isTrendingRegime('TRENDING_UP'), true);
assert.equal(isTrendingRegime('RANGE_BOUND'), false);
assert.equal(isRangeRegime('RANGE_BOUND'), true);
assert.equal(isHighVolatilityRegime('HIGH_VOLATILITY'), true);
assert.equal(isLowVolatilityRegime('LOW_VOLATILITY'), true);
assert.equal(isUncertainRegime('UNCERTAIN'), true);
assert.equal(isLearnableRegime('UNCERTAIN'), false);
assert.equal(isLearnableRegime('TRENDING_UP'), true);

// 8. Trend alignment / counter-trend / label.
assert.equal(isTrendAligned('BUY', 'TRENDING_UP'), true);
assert.equal(isTrendAligned('SELL', 'TRENDING_DOWN'), true);
assert.equal(isTrendAligned('BUY', 'TRENDING_DOWN'), false);
assert.equal(isTrendAligned('BUY', 'RANGE_BOUND', true), true); // mean-reversion in range
assert.equal(isCounterTrend('BUY', 'TRENDING_DOWN'), true);
assert.equal(isCounterTrend('SELL', 'TRENDING_UP'), true);
assert.equal(isCounterTrend('BUY', 'TRENDING_UP', true), true); // mean-reversion against trend
assert.equal(trendAlignmentLabel('BUY', 'TRENDING_UP'), 'ALIGNED');
assert.equal(trendAlignmentLabel('BUY', 'TRENDING_DOWN'), 'COUNTER_TREND');
assert.equal(trendAlignmentLabel('BUY', 'HIGH_VOLATILITY'), 'NEUTRAL');

// 9. Snapshot fields are surfaced when provided.
const snap = classifyMarketRegime6Way('TREND_UP', 'NORMAL', {
  directionalRegime: 'TREND_UP',
  volatilityRegime: 'NORMAL',
  confidence: 'HIGH',
  capturedAtMs: 1,
  reason: 'x',
  dataFreshness: 'LIVE',
  kaufmanER: 0.62,
  adx: 28,
  atrPct: 0.9,
  rsiSlope: 3,
  vwapSlopeBpsPerBar: 0.4,
  trapDetected: false
});
assert.equal(snap.confidence, 'HIGH');
assert.equal(snap.adx, 28);
assert.equal(snap.kaufmanER, 0.62);
assert.equal(snap.dataFreshness, 'LIVE');

console.log('marketRegimeClassifier: all assertions passed');
