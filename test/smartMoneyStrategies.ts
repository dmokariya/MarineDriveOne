import assert from 'node:assert/strict';
import {
  STRATEGY_REGISTRY,
  STRATEGY_COUNT,
  evaluateAllStrategies
} from '../src/utils/strategyRegistry.js';
import {
  anchoredVWAP,
  computeVolumeProfile,
  findPivotIndices
} from '../src/utils/strategies/smartMoney.js';
import type { CandleData } from '../src/types.js';
import type { QuoteDepth } from '../src/utils/executionModel.js';

function candle(ts: number, open: number, high: number, low: number, close: number, volume = 1000): CandleData {
  return { time: new Date(ts).toISOString(), timestamp: ts, open, high, low, close, volume };
}

function series(base: number, slope: number, n = 40, finalVolume = 1000): CandleData[] {
  const out: CandleData[] = [];
  let price = base;
  const t0 = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    price += slope;
    const open = price - slope / 2;
    out.push(candle(
      t0 + i * 60_000,
      open,
      price + Math.abs(slope) * 1.2 + 0.05,
      price - Math.abs(slope) * 1.2 - 0.05,
      price,
      i === n - 1 ? finalVolume : 1000 + i * 15
    ));
  }
  return out;
}

const bullish = series(100, 0.3);

// 1. The four smart-money strategies are registered.
for (const v of ['ANCHORED_VWAP_V1', 'VOLUME_PROFILE_V1', 'LIQUIDITY_SWEEP_V1', 'ORDER_FLOW_IMBALANCE_V1']) {
  assert.ok(STRATEGY_REGISTRY[v], `${v} must be registered`);
  assert.ok(STRATEGY_COUNT >= 34, `expected >= 34 strategies, got ${STRATEGY_COUNT}`);
}

// 2. Every registered strategy (incl. the new ones) evaluates cleanly with and
//    without a market context and never throws.
for (const [version, rule] of Object.entries(STRATEGY_REGISTRY)) {
  for (const ctx of [undefined, { depth: undefined }]) {
    const sig = rule.evaluateSignal(bullish, bullish[bullish.length - 1].close, 2.0, true, ctx);
    assert.equal(typeof sig.isQualified, 'boolean', `${version} isQualified boolean`);
    assert.ok(sig.modelScore >= 0 && sig.modelScore <= 100, `${version} modelScore bounded`);
    assert.ok(sig.rationale.length > 0, `${version} rationale present`);
  }
}

// 3. Pure helpers.
const known = [candle(1000, 10, 10, 10, 10, 1), candle(2000, 20, 20, 20, 20, 3)];
assert.equal(anchoredVWAP(known, 0), 17.5, 'volume-weighted typical price: (10*1 + 20*3)/4');
assert.equal(anchoredVWAP(known, 1), 20, 'anchored at the second bar');

const peakSeries = [1, 2, 3, 5, 3, 2, 1].map((v, i) => candle(i * 1000, v, v, v, v, 1));
assert.deepEqual(findPivotIndices(peakSeries, 'high'), [3], 'single clearly-confirmed pivot high');

const profile = computeVolumeProfile(bullish);
assert.ok(profile, 'volume profile computed');
assert.ok(profile!.totalVolume > 0);
assert.ok(profile!.val <= profile!.poc && profile!.poc <= profile!.vah, 'VAL <= POC <= VAH');

// 4. Volume-profile breakout qualifies after a range builds a value area and a
//    high-volume bar closes above it.
function rangeThenBreakout(): CandleData[] {
  const t0 = Date.now() - 32 * 60_000;
  const out: CandleData[] = [];
  for (let i = 0; i < 30; i++) {
    const mid = 101 + (i % 2 === 0 ? 0.6 : -0.6);
    out.push(candle(t0 + i * 60_000, mid - 0.2, mid + 0.6, mid - 0.6, mid, 1000));
  }
  out.push(candle(t0 + 30 * 60_000, 101.4, 102.8, 101.3, 102.6, 2500));
  out.push(candle(t0 + 31 * 60_000, 102.6, 104.2, 102.5, 104.0, 2500));
  return out;
}
const vpSeries = rangeThenBreakout();
const vpSignal = STRATEGY_REGISTRY.VOLUME_PROFILE_V1.evaluateSignal(vpSeries, vpSeries[vpSeries.length - 1].close, 3, false);
assert.equal(vpSignal.isQualified, true, `volume-profile breakout should qualify: ${vpSignal.rationale}`);
assert.ok(vpSignal.targetPrice > vpSeries[vpSeries.length - 1].close, 'long target above entry');

// 5. Order flow FAILS CLOSED without trustworthy depth.
const lastClose = bullish[bullish.length - 1].close;
const noDepth = STRATEGY_REGISTRY.ORDER_FLOW_IMBALANCE_V1.evaluateSignal(bullish, lastClose, 2, false, undefined);
assert.equal(noDepth.isQualified, false, 'order flow must not fire without depth');
assert.match(noDepth.invalidationReason || noDepth.rationale, /Depth|depth/);

const thinDepth: QuoteDepth = { buy: [{ price: 100.9, quantity: 20, orders: 1 }], sell: [{ price: 101.1, quantity: 10, orders: 1 }] };
const thin = STRATEGY_REGISTRY.ORDER_FLOW_IMBALANCE_V1.evaluateSignal(bullish, lastClose, 2, false, { depth: thinDepth });
assert.equal(thin.isQualified, false, 'order flow must not fire on thin depth');

// Strong bid-side imbalance in an uptrend qualifies.
const strongBid: QuoteDepth = {
  buy: [{ price: 100.9, quantity: 500, orders: 6 }],
  sell: [{ price: 101.1, quantity: 120, orders: 3 }]
};
const ofSignal = STRATEGY_REGISTRY.ORDER_FLOW_IMBALANCE_V1.evaluateSignal(bullish, lastClose, 2, false, { depth: strongBid });
assert.equal(ofSignal.isQualified, true, `strong bid imbalance + uptrend should qualify: ${ofSignal.rationale}`);
assert.equal(ofSignal.direction, 'BUY');

// 6. Context is threaded through evaluateAllStrategies.
const withCtx = evaluateAllStrategies(bullish, lastClose, 2, false, { depth: strongBid });
const ofEntry = withCtx.find((e) => e.version === 'ORDER_FLOW_IMBALANCE_V1');
assert.ok(ofEntry, 'order flow evaluated in the full scan');
assert.equal(ofEntry!.signal.isQualified, true, 'context depth reaches the order-flow strategy');

console.log('✓ Smart-money strategies (anchored VWAP, volume profile, liquidity sweep, order flow) verified.');
