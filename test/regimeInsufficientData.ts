import assert from 'node:assert/strict';
import { calculateTrendPersistence, classifyAndRouteRegime } from '../src/utils/regimeRouter.js';

// GGMD-26 + GGMD-002: insufficient data yields explicit unknown states; regime
// detection is honest and separate from strategy routing.

const candle = (close: number, i: number) => ({
  open: close - 0.5, high: close + 0.5, low: close - 1, close, volume: 1000, timestamp: i
});

// 1. Short/flat candle sets -> INSUFFICIENT_DATA with honest zeros.
const short = calculateTrendPersistence([candle(100, 0), candle(101, 1), candle(100, 2)] as any);
assert.equal(short.persistenceRegime, 'INSUFFICIENT_DATA');
assert.equal(short.persistenceScore, 0);
assert.equal(short.kaufmanEfficiencyRatio, 0);
assert.ok(short.summary.includes('INSUFFICIENT DATA'));
assert.ok(!short.summary.includes('Moderate'), 'no invented moderate-trend copy');

// 2. Sufficient data -> a real measured regime.
const trending = Array.from({ length: 30 }, (_, i) => candle(100 + i * 2, i));
const measured = calculateTrendPersistence(trending as any);
assert.notEqual(measured.persistenceRegime, 'INSUFFICIENT_DATA');
assert.ok(measured.persistenceScore > 0, 'measured data produces a real score');

const fixtureProfiles = {
  adx: { adx: 30, plusDI: 25, minusDI: 12 },
  atr: { atr14: 2.5, atrPct: 0.4, isSqueezeAlert: false, volatilityRegime: 'NORMAL' },
  vwap: { vwapValue: 640, slope: 'RISING', slopeBpsPerBar: 0.5, priceLocation: 'ABOVE_VWAP' },
  trap: { trapDetected: false, trapType: 'NONE', explanation: 'none' }
};

// 3. Router fails closed on insufficient data: no trade, zero risk, LOW confidence
//    (mapped to the legacy 45% confidence floor — never a fabricated 80/90+).
const noTrade = classifyAndRouteRegime(
  [], 650, fixtureProfiles.adx as any, fixtureProfiles.atr as any,
  fixtureProfiles.vwap as any, short, fixtureProfiles.trap as any, true, 'BUY'
);
assert.equal(noTrade.executionReadiness, 'NO_TRADE_ZONE');
assert.equal(noTrade.riskMultiplier, 0);
assert.equal(noTrade.regimeConfidencePct, 45);
assert.equal(noTrade.isAllConditionsMet, false);
assert.equal(noTrade.recommendedStrategy, 'NO_TRADE_CAPITAL_PRESERVATION');

// 4. A genuinely confirmed trend (positive RSI slope + VWAP alignment) routes to
//    the trend-following strategy with a non-zero risk budget.
//    NOTE: linear synthetic candles saturate RSI to a flat slope, so a
//    hand-crafted persistence with a positive slope is used to represent a
//    measured momentum confirmation.
const confirmedTrendPersistence = {
  kaufmanEfficiencyRatio: 0.7, hurstProxy: 0.6, persistenceScore: 70,
  persistenceRegime: 'MODERATE_TREND', adxSlope: 3, summary: ''
};
const ok = classifyAndRouteRegime(
  trending as any, 660, fixtureProfiles.adx as any, fixtureProfiles.atr as any,
  fixtureProfiles.vwap as any, confirmedTrendPersistence as any, fixtureProfiles.trap as any, true, 'BUY'
);
assert.equal(ok.regime, 'TREND_EXPANSION');
assert.ok(ok.riskMultiplier > 0);
assert.equal(ok.regimeConfidencePct, 85);
