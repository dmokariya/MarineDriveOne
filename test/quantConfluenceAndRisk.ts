// test/quantConfluenceAndRisk.ts
// Verification of Intraday PCR/VIX Confluence, Dynamic Trailing Stop, Capital Sizing, and Learning Event Bus

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluatePcrConfluence,
  evaluateVixRegime,
  evaluateIvContext
} from '../src/utils/quant/confluenceEngine';

import {
  calculateTrailingStopLoss,
  calculateCapitalRiskSizing
} from '../src/utils/quant/positionRiskEngine';

import {
  getOptimizedAtmStrikeSubscriptions,
  KiteTickerHeartbeatGuard,
  parseKiteBinaryFrame
} from '../src/utils/kiteTickerManager';
import { buildComprehensiveQuotes } from '../server/liveMarketData';

import {
  emitLearningOutcomeEvent,
  subscribeToLearningOutcomes
} from '../src/utils/learningEventBus';

let passed = 0;

test('PCR Confluence: bullish PCR (1.40) boosts CALL options and penalizes PUT options', () => {
  const ceEval = evaluatePcrConfluence(1.40, 'CE');
  assert.equal(ceEval.bias, 'STRONG_BULLISH');
  assert.equal(ceEval.isConfluentWithTrade, true);
  assert.ok(ceEval.scoreAdjustment > 0);

  const peEval = evaluatePcrConfluence(1.40, 'PE');
  assert.equal(peEval.isConfluentWithTrade, false);
  assert.ok(peEval.scoreAdjustment < 0);
  passed += 2;
});

test('PCR Confluence: bearish PCR (0.55) boosts PUT options and penalizes CALL options', () => {
  const peEval = evaluatePcrConfluence(0.55, 'PE');
  assert.equal(peEval.bias, 'STRONG_BEARISH');
  assert.equal(peEval.isConfluentWithTrade, true);
  assert.ok(peEval.scoreAdjustment > 0);

  const ceEval = evaluatePcrConfluence(0.55, 'CE');
  assert.equal(ceEval.isConfluentWithTrade, false);
  assert.ok(ceEval.scoreAdjustment < 0);
  passed += 2;
});

test('India VIX Evaluation: optimal range yields positive score boost and 100% sizing factor', () => {
  const vixEval = evaluateVixRegime(14.5);
  assert.equal(vixEval.regime, 'OPTIMAL_NORMAL');
  assert.equal(vixEval.sizingFactor, 1.0);
  assert.ok(vixEval.scoreAdjustment > 0);
  passed += 1;
});

test('India VIX Evaluation: extreme danger (>24) reduces sizing factor to 50%', () => {
  const vixEval = evaluateVixRegime(26.0);
  assert.equal(vixEval.regime, 'EXTREME_DANGER');
  assert.equal(vixEval.sizingFactor, 0.50);
  assert.ok(vixEval.scoreAdjustment < 0);
  passed += 1;
});

test('IV Context: high IV on zero DTE triggers IV crush risk penalty', () => {
  const ivEval = evaluateIvContext(36.0, 0.5);
  assert.equal(ivEval.isIvCrushRisk, true);
  assert.ok(ivEval.scoreAdjustment <= -10);
  passed += 1;
});

test('Dynamic Trailing Stop: below +1.0R maintains initial stop loss', () => {
  const res = calculateTrailingStopLoss({
    entryPrice: 100,
    currentPrice: 110,
    highestPriceReached: 110,
    initialStopLoss: 80,
    targetPrice: 140,
    estimatedFrictionPerUnit: 1.0,
    isLong: true
  });
  assert.equal(res.stopType, 'INITIAL_SL');
  assert.equal(res.trailingStopPrice, 80);
  assert.equal(res.isAtBreakevenOrBetter, false);
  passed += 1;
});

test('Dynamic Trailing Stop: reaching +1.0R auto-trails stop to cost-padded breakeven', () => {
  const res = calculateTrailingStopLoss({
    entryPrice: 100,
    currentPrice: 120, // +20 pts on 20 pt risk = +1.0R
    highestPriceReached: 120,
    initialStopLoss: 80,
    targetPrice: 140,
    estimatedFrictionPerUnit: 1.25,
    isLong: true
  });
  assert.equal(res.stopType, 'BREAKEVEN_COST_LOCKED');
  assert.equal(res.trailingStopPrice, 101.25);
  assert.equal(res.isAtBreakevenOrBetter, true);
  assert.equal(res.isTarget1Hit, true);
  passed += 1;
});

test('Dynamic Trailing Stop: reaching +2.0R locks in 75% of peak gains', () => {
  const res = calculateTrailingStopLoss({
    entryPrice: 100,
    currentPrice: 140, // +40 pts on 20 pt risk = +2.0R
    highestPriceReached: 140,
    initialStopLoss: 80,
    targetPrice: 160,
    estimatedFrictionPerUnit: 1.0,
    isLong: true
  });
  assert.equal(res.stopType, 'PROFIT_TRAILED_80');
  assert.equal(res.trailingStopPrice, 130); // 100 + (40 * 0.75) = 130
  assert.equal(res.isAtBreakevenOrBetter, true);
  passed += 1;
});

test('Capital Risk Sizing: computes lot size bounded by account risk and lot constraints', () => {
  const sizing = calculateCapitalRiskSizing({
    accountCapitalINR: 100000,
    riskPercentage: 0.02, // ₹2,000 risk
    entryPrice: 100,
    stopLossPrice: 80, // ₹20 risk per unit
    lotSize: 25, // ₹500 risk per lot
    maxLotsAllowed: 8
  });
  assert.equal(sizing.recommendedLots, 4); // 2000 / 500 = 4 lots
  assert.equal(sizing.recommendedQuantity, 100);
  assert.equal(sizing.capitalAtRiskINR, 2000);
  passed += 1;
});

test('Kite Ticker Batching: generates deduplicated ATM ± 2 strikes for active underlyings', () => {
  const subs = getOptimizedAtmStrikeSubscriptions(
    ['NIFTY', 'BANKNIFTY'],
    { NIFTY: 24820, BANKNIFTY: 51200 },
    2
  );
  assert.ok(subs.length > 0);
  // 5 strikes (ATM, +1, +2, -1, -2) * 2 options (CE/PE) * 2 underlyings = 20 contracts
  assert.equal(subs.length, 20);
  assert.ok(subs.some(s => s.startsWith('NIFTY') && s.endsWith('CE')));
  assert.ok(subs.some(s => s.startsWith('BANKNIFTY') && s.endsWith('PE')));
  passed += 1;
});

test('Ticker Heartbeat Guard: tracks latency and reports health status', () => {
  const guard = new KiteTickerHeartbeatGuard();
  guard.recordPing();
  guard.recordPong();
  const health = guard.getHealthState(20);
  assert.equal(health.status, 'HEALTHY');
  assert.equal(health.activeSubscriptionsCount, 20);
  assert.ok(health.latencyMs >= 0);
  passed += 1;
});

test('Kite full-mode binary parser preserves token, OI, volume, and executable depth', () => {
  const frame = new ArrayBuffer(188);
  const view = new DataView(frame);
  const base = 4;
  view.setUint16(0, 1);
  view.setUint16(2, 184);
  view.setUint32(base, 408065);
  view.setInt32(base + 4, 12345);
  view.setUint32(base + 16, 5000);
  view.setUint32(base + 48, 7500);
  view.setUint32(base + 60, 1_787_900_000);
  view.setUint32(base + 64, 100);
  view.setInt32(base + 68, 12340);
  view.setUint16(base + 72, 2);
  view.setUint32(base + 124, 80);
  view.setInt32(base + 128, 12350);
  view.setUint16(base + 132, 3);

  const [tick] = parseKiteBinaryFrame(frame);
  assert.equal(tick.instrumentToken, 408065);
  assert.equal(tick.lastPrice, 123.45);
  assert.equal(tick.volume, 5000);
  assert.equal(tick.oi, 7500);
  assert.equal(tick.depth?.buy[0].price, 123.4);
  assert.equal(tick.depth?.sell[0].price, 123.5);
  passed += 1;
});

test('HTTP quote normalization preserves verified token and lot metadata for execution', () => {
  const result = buildComprehensiveQuotes(['NIFTY26SEP24800CE'], {
    NIFTY26SEP24800CE: {
      lastPrice: 145,
      instrumentToken: 123456,
      lotSize: 65,
      volume: 10_000,
      oi: 20_000,
      depth: { buy: [{ price: 144.9, quantity: 65 }], sell: [{ price: 145.1, quantity: 65 }] }
    }
  });
  assert.equal(result.quotes.NIFTY26SEP24800CE.instrumentToken, 123456);
  assert.equal(result.quotes.NIFTY26SEP24800CE.lotSize, 65);
  passed += 1;
});

test('Learning Event Bus: publishes and receives outcome events in real time', (t, done) => {
  const unsubscribe = subscribeToLearningOutcomes((outcome) => {
    assert.equal(outcome?.id, 'TEST-OUTCOME-99');
    assert.equal(outcome?.result, 'WIN');
    unsubscribe();
    passed += 1;
    done();
  });

  emitLearningOutcomeEvent({
    id: 'TEST-OUTCOME-99',
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'NIFTY 24800 CE',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 120,
    exitPrice: 150,
    quantity: 65,
    grossPnlINR: 1950,
    netPnlINR: 1890,
    rMultiple: 1.5,
    costsINR: 60,
    result: 'WIN',
    timestampMs: Date.now()
  });
});

console.log(`Quant confluence and risk tests complete.`);
