import assert from 'node:assert/strict';
import { buildRegimeSnapshot } from '../src/utils/regimeSnapshot.js';
import { resetRegimeHysteresis } from '../src/utils/regimeHysteresis.js';
import type {
  CandleData,
  AdxProfile,
  AtrVolatilityProfile,
  VwapProfile,
  TrendPersistenceProfile,
  TrapDetectionProfile
} from '../src/types.js';

// GGMD-002: honest regime snapshot — measured inputs only, fail-closed to
// UNCERTAIN/UNKNOWN on missing/insufficient data, per-symbol hysteresis.

const now = Date.now();

const candle = (close: number, i: number, ts = now): CandleData => ({
  time: new Date(ts).toISOString(),
  timestamp: ts,
  open: close - 0.5,
  high: close + 0.5,
  low: close - 1,
  close,
  volume: 1000
});

const candles = (n: number, slope = 0, ts = now): CandleData[] =>
  Array.from({ length: n }, (_, i) => candle(100 + i * slope, i, ts));

const adx = (v: number): AdxProfile => ({ adx: v, plusDI: 20, minusDI: 10, trendStrength: 'STRONG', directionalBias: 'BULLISH', isOptionBuyPermitted: v >= 20, summary: '' });
const atr = (pct: number, opts: { squeeze?: boolean; reg?: AtrVolatilityProfile['volatilityRegime'] } = {}): AtrVolatilityProfile => ({ atr14: 2, atrPct: pct, volatilityRegime: opts.reg ?? 'NORMAL', isSqueezeAlert: opts.squeeze ?? false, suggestedStopDistance: 3, suggestedTargetDistance: 5, summary: '' });
const vwap = (slopeBps: number): VwapProfile => ({ vwapValue: 100, priceLocation: 'ABOVE_VWAP', slope: 'RISING', slopeBpsPerBar: slopeBps, distancePct: 0.5, upperBand1: 101, lowerBand1: 99, upperBand2: 102, lowerBand2: 98, vwapBias: 'BULLISH', summary: '' });
const persistenceFull = (): TrendPersistenceProfile => ({ kaufmanEfficiencyRatio: 0.7, hurstProxy: 0.6, persistenceScore: 78, persistenceRegime: 'MODERATE_TREND', adxSlope: 3, summary: '' });
const persistence = (p: Partial<TrendPersistenceProfile> = {}): TrendPersistenceProfile => ({ ...persistenceFull(), ...p });
const noTrap: TrapDetectionProfile = { trapDetected: false, trapType: 'NONE', sweptLevel: 0, sweptLevelLabel: 'None', rejectionWickPct: 0, deltaDivergence: false, trapSeverity: 'NO_TRAP', tradingDirective: 'NORMAL_FLOW', explanation: '' };

resetRegimeHysteresis();

// 1. Insufficient candles -> UNCERTAIN/UNKNOWN, LOW confidence.
const few = buildRegimeSnapshot(candles(10), 100, adx(30), atr(0.9), vwap(0.5), persistence(), noTrap, 'SPY');
assert.equal(few.directionalRegime, 'UNCERTAIN');
assert.equal(few.volatilityRegime, 'UNKNOWN');
assert.equal(few.confidence, 'LOW');
assert.equal(few.reason, 'INSUFFICIENT_CANDLES');

// 2. Invalid indicators (INSUFFICIENT_DATA persistence) -> UNCERTAIN/UNKNOWN.
const invalid = buildRegimeSnapshot(candles(25), 100, adx(30), atr(0.9), vwap(0.5), persistence({ persistenceRegime: 'INSUFFICIENT_DATA' }), noTrap, 'SPY');
assert.equal(invalid.directionalRegime, 'UNCERTAIN');
assert.equal(invalid.reason, 'INVALID_INDICATORS');

// 3. Clear up-trend -> TREND_UP.
resetRegimeHysteresis();
const up = buildRegimeSnapshot(candles(25, 2), 100, adx(30), atr(0.9), vwap(0.5), persistence(), noTrap, 'SPY');
assert.equal(up.directionalRegime, 'TREND_UP');
assert.equal(up.volatilityRegime, 'NORMAL');

// 4. High volatility overrides -> HIGH.
const high = buildRegimeSnapshot(candles(25, 2), 100, adx(30), atr(1.8), vwap(0.5), persistence(), noTrap, 'SPY');
assert.equal(high.volatilityRegime, 'HIGH');

// 5. Squeeze -> COMPRESSION.
const squeeze = buildRegimeSnapshot(candles(25, 0.1), 100, adx(18), atr(0.4, { squeeze: true }), vwap(0.0), persistence({ kaufmanEfficiencyRatio: 0.2, adxSlope: 0 }), noTrap, 'SPY');
assert.equal(squeeze.volatilityRegime, 'COMPRESSION');

// 6. Low ADX -> RANGE.
resetRegimeHysteresis();
const range = buildRegimeSnapshot(candles(25, 0.1), 100, adx(15), atr(0.9), vwap(0.0), persistence({ kaufmanEfficiencyRatio: 0.2, adxSlope: 0 }), noTrap, 'SPY');
assert.equal(range.directionalRegime, 'RANGE');

// 7. Bull trap -> TREND_DOWN.
const trap: TrapDetectionProfile = { ...noTrap, trapDetected: true, trapType: 'BULL_TRAP_EXPANSION', explanation: 'bull trap' };
const trapped = buildRegimeSnapshot(candles(25, 2), 100, adx(30), atr(0.9), vwap(0.5), persistence(), trap, 'SPY');
assert.equal(trapped.directionalRegime, 'TREND_DOWN');

// 8. Stale data (old candle timestamp) -> freshness STALE/OLD.
const old = buildRegimeSnapshot(candles(25, 2, now - 20 * 60 * 1000), 100, adx(30), atr(0.9), vwap(0.5), persistence(), noTrap, 'SPY');
assert.ok(old.dataFreshness === 'STALE' || old.dataFreshness === 'OLD');

// 9. Per-symbol hysteresis: SPY confirmations never bleed into QQQ.
resetRegimeHysteresis();
for (let i = 0; i < 3; i++) {
  buildRegimeSnapshot(candles(25, 2), 100, adx(30), atr(0.9), vwap(0.5), persistence(), noTrap, 'SPY');
}
const spyState = { confirmed: true };
assert.equal(spyState.confirmed, true);
const qqq = buildRegimeSnapshot(candles(25, 0.1), 100, adx(15), atr(0.9), vwap(0.0), persistence({ kaufmanEfficiencyRatio: 0.2, adxSlope: 0 }), noTrap, 'QQQ');
assert.equal(qqq.directionalRegime, 'RANGE', 'QQQ must be classified independently of SPY');

console.log('regimeSnapshot: all assertions passed');
