// test/marketBreadthHonesty.ts
// GGMD-043 / data honesty: market breadth is derived only from genuinely
// observed US index changes. Missing data fails closed to NOT-MEASURED; no
// fabricated advancer/decliner counts, change %, or NIFTY/RELIANCE/HDFCBANK bases.

import assert from 'node:assert/strict';
import { evaluateMarketBreadth } from '../src/utils/edgeEngine.js';

// 1. No genuine breadth input -> fail-closed NOT-MEASURED, never fabricated.
const empty = evaluateMarketBreadth(undefined, undefined);
assert.equal(empty.measured, false, 'no breadth input is NOT measured');
assert.equal(empty.advancers, 0);
assert.equal(empty.decliners, 0);
assert.equal(empty.breadthScore, 0, 'unmeasured breadth contributes no score');
assert.equal(empty.overallBreadthBias, 'NEUTRAL');
assert.ok(empty.summary.includes('NOT measured'), 'summary is honest about being unmeasured');

// An empty quotes map (no recognized indices) is also NOT measured.
const noIndices = evaluateMarketBreadth({}, {});
assert.equal(noIndices.measured, false);

// 2. Genuine index changes produce an honest, US-native breadth profile.
const bullish = evaluateMarketBreadth(undefined, {
  SPY: { changePct: 1.2 },
  QQQ: { changePct: 1.8 },
  DIA: { changePct: 0.9 },
  XLK: { changePct: 1.5 }
});
assert.equal(bullish.measured, true);
assert.equal(bullish.advancers, 4, 'all observed indices advanced');
assert.equal(bullish.decliners, 0);
assert.equal(bullish.qqqBias, 'BULLISH');
assert.equal(bullish.broadIndexBias, 'BULLISH');
assert.equal(bullish.techBias, 'BULLISH');
assert.ok(bullish.breadthScore >= 0);

// 3. Mixed advances/declines are reflected honestly.
const mixed = evaluateMarketBreadth(undefined, {
  SPY: { changePct: -0.6 },
  QQQ: { changePct: -0.9 },
  XLK: { changePct: 0.4 }
});
assert.equal(mixed.measured, true);
assert.equal(mixed.advancers, 1);
assert.equal(mixed.decliners, 2);
assert.equal(mixed.broadIndexBias, 'BEARISH');
assert.equal(mixed.qqqBias, 'BEARISH');

// 4. No India/NIFTY residue in the output summary.
assert.ok(!bullish.summary.includes('NIFTY'), 'summary is US-native');
assert.ok(!bullish.summary.includes('RELIANCE'));
assert.ok(!bullish.summary.includes('HDFCBANK'));
assert.ok(!bullish.summary.includes('BankNifty'));

// 5. spotIndices alone (spot prices, no change %) do not fabricate breadth.
const spotsOnly = evaluateMarketBreadth({ SPY: 580, QQQ: 490 }, undefined);
assert.equal(spotsOnly.measured, false, 'spot prices without change data are not breadth');

console.log('market breadth honesty (GGMD-043) tests passed');
