// MFE/MAE on CLOSED trades: the canonical closed record must carry the final
// open-position lifecycle excursion (never reconstructed from candles), and
// Profit Capture compares realized gross P&L with maximum favourable P&L.

import assert from 'node:assert/strict';
import test from 'node:test';

import { calculateCompletedTradeCapitalProductivity } from '../src/utils/capitalProductivityMetrics.js';
import { computeProfitCaptureRatioPct } from '../src/utils/exitRetentionStudy.js';
import { calculateDynamicShadowMetrics } from '../src/utils/quoteLookup.js';

const basePos = {
  entryPrice: 100,
  quantity: 10,
  openedAtMs: Date.now() - 60_000,
  stopLossPrice: 99,
  targetPrice: 102,
  direction: 'BUY' as const
};

test('closed-trade metrics persist the full excursion set from the position', () => {
  const m = calculateCompletedTradeCapitalProductivity(
    { ...basePos, mfe: 50, mae: -20, mfePct: 5, maePct: -2, mfeR: 5, maeR: -2 } as any,
    30,
    1
  );
  assert.equal(m.MFE_INR, 50);
  assert.equal(m.MFE_PCT, 5);
  assert.equal(m.MFE_R, 5);
  assert.equal(m.MAE_INR, -20);
  assert.equal(m.MAE_PCT, -2);
  assert.equal(m.MAE_R, -2);
});

test('absent excursion is N/A — never reconstructed from entry/exit prices', () => {
  // Price moved favourably (100 -> 110) but no lifecycle excursion was recorded.
  const m = calculateCompletedTradeCapitalProductivity({ ...basePos } as any, 100, 1);
  assert.equal(m.MFE_INR, null, 'no MFE must not be inferred from price movement');
  assert.equal(m.MFE_PCT, null);
  assert.equal(m.MAE_INR, null);
});

test('lifecycle accumulation is monotonic across updates (partial exits preserved)', () => {
  let highest = 100;
  let lowest = 100;
  const run = (px: number) => calculateDynamicShadowMetrics(
    { ...basePos, highestPriceReached: highest, lowestPriceReached: lowest },
    px
  );
  const m1 = run(103);
  highest = m1.highestPriceReached; lowest = m1.lowestPriceReached;
  const m2 = run(101);
  highest = m2.highestPriceReached; lowest = m2.lowestPriceReached;
  const m3 = run(98);
  assert.equal(m1.mfe, 30);
  assert.equal(m2.mfe, 30, 'MFE does not reset on retracement');
  assert.equal(m3.highestPriceReached, 103, 'peak preserved after adverse move');
  assert.ok(m3.mae < 0, 'MAE captured on the adverse move');
  assert.ok(m3.maeR <= 0);
});

test('profit capture compares realized gross P&L with max favourable P&L', () => {
  assert.equal(computeProfitCaptureRatioPct(50, 30), 60);
  assert.equal(computeProfitCaptureRatioPct(50, 0), 0);
  assert.equal(computeProfitCaptureRatioPct(0, 30), null, 'no MFE => not mathematically meaningful');
  assert.equal(computeProfitCaptureRatioPct(null, 30), null);
  assert.equal(computeProfitCaptureRatioPct(50, null), null);
});
