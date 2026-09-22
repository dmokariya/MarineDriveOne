// test/exitRetentionStudy.ts
// GGMD Exit Retention Study — captured vs surrendered (research-only, US-adapted).

import assert from 'node:assert/strict';
import {
  applyPositionExitTracking,
  classifyExitReasonClass,
  computeExitRetentionTradeMetrics,
  computeProfitCaptureRatioPct,
  buildExitThresholdStats,
  buildExitRetentionHeadline,
  buildExitRetentionSummary,
  EXIT_RETENTION_THRESHOLDS
} from '../src/utils/exitRetentionStudy.js';
import type { QuantTradeRecord } from '../src/utils/quantMemory.js';

// 1. classifyExitReasonClass
assert.equal(classifyExitReasonClass('TARGET_HIT'), 'TARGET');
assert.equal(classifyExitReasonClass('STOP_LOSS_HIT'), 'STOP');
assert.equal(classifyExitReasonClass('TIME_STOP_EXIT'), 'STALE_OR_TIME');
assert.equal(classifyExitReasonClass('MANUAL_SQUAREOFF'), 'OTHER');
assert.equal(classifyExitReasonClass(null), 'OTHER');

// 2. computeProfitCaptureRatioPct — null when MFE not positive.
assert.equal(computeProfitCaptureRatioPct(null, 50), null);
assert.equal(computeProfitCaptureRatioPct(0, 50), null);
assert.equal(computeProfitCaptureRatioPct(100, 40), 40);
assert.equal(computeProfitCaptureRatioPct(100, -10), -10, 'negative realized is preserved, never clamped');

// 3. computeExitRetentionTradeMetrics — giveback = MFE - realized (floor 0).
{
  const m = computeExitRetentionTradeMetrics({ mfePct: 12, maePct: -3, realizedPct: 4, realizedUSD: 40, mfeUSD: 120, holdingTimeMins: 10, exitReason: 'TARGET_HIT' });
  assert.equal(m.givebackPct, 8);
  assert.equal(m.profitCaptureRatioPct, +(40 / 120 * 100).toFixed(2));
  assert.equal(m.exitReasonClass, 'TARGET');
}

// 4. applyPositionExitTracking — watermark recorded on first touch, not repeated.
{
  const prev = { direction: 'BUY' as const, entryPrice: 100, quantity: 10, openedAtMs: 0, mfe: 0, mae: 0 };
  const t1 = applyPositionExitTracking(prev, { mfePct: 6, mfe: 6, currentPrice: 106 }, 60_000);
  assert.equal(t1.profitThresholdWatermarks?.length, 2, '3% and 5% thresholds reached');
  assert.equal(t1.profitThresholdWatermarks?.[0].pct, 3);
  // Second tick at same MFE does not duplicate.
  const prev2 = { ...prev, profitThresholdWatermarks: t1.profitThresholdWatermarks, timeToMFESeconds: t1.timeToMFESeconds, timeToMAESeconds: t1.timeToMAESeconds, timeToTargetSeconds: t1.timeToTargetSeconds };
  const t2 = applyPositionExitTracking(prev2, { mfePct: 6, mfe: 6 }, 120_000);
  assert.equal(t2.profitThresholdWatermarks, undefined, 'no duplicate watermark on repeat touch (unchanged -> not returned)');
}

// 5. buildExitThresholdStats + headline + summary over a synthetic journal.
function rec(id: string, peakPct: number, realizedPct: number, exitReason: string): QuantTradeRecord {
  return {
    id, symbol: 'AAPL', strategyVersion: 'V1', direction: 'BUY',
    entryPrice: 100, exitPrice: 100 + realizedPct, quantity: 10,
    grossPnL: realizedPct * 10, transactionCosts: 0, slippageIncurred: 0,
    realizedPnL: realizedPct * 10, realizedPnLPct: realizedPct, result: realizedPct > 0 ? 'WIN' : 'LOSS',
    exitReason, openedAtTime: '', closedAtTime: '', holdingTimeMins: 10,
    winProbabilityPctAtEntry: 60, lessonLearned: '', verificationStatus: 'UNVERIFIED',
    profitGivebackLearning: { peakProfitPct: peakPct, givebackPct: Math.max(0, peakPct - realizedPct) }
  } as QuantTradeRecord;
}

const journal = [
  rec('R1', 12, 5, 'TARGET_HIT'),
  rec('R2', 8, -2, 'STOP_LOSS_HIT'),
  rec('R3', 4, 2, 'TIME_STOP_EXIT')
];
const rows = buildExitThresholdStats(journal);
const five = rows.find((r) => r.pct === 5)!;
assert.equal(five.reached, 2, 'R1 and R2 reached +5%');
assert.equal(five.profitablePct, 50, '1 of 2 profitable after +5%');
assert.equal(five.losingPct, 50, '1 of 2 flipped to a loss');

const headline = buildExitRetentionHeadline(rows);
assert.equal(headline.reachedFiveCount, 2);
assert.ok(headline.narrative.includes('50%'), 'narrative reports honest numbers');

const summary = buildExitRetentionSummary(journal);
assert.equal(summary.tradesAnalyzed, 3);
assert.equal(summary.avgMfePct, 8);
assert.equal(summary.avgRealizedPct, 1.67);

// 6. Empty journal -> honest "no data", never fabricated.
const emptyHeadline = buildExitRetentionHeadline(buildExitThresholdStats([]));
assert.equal(emptyHeadline.reachedFiveCount, 0);
assert.ok(emptyHeadline.narrative.includes('No closed trades'));

assert.ok(EXIT_RETENTION_THRESHOLDS.includes(5), 'thresholds include the 5% headline band');

console.log('exitRetentionStudy: all assertions passed');
