import assert from 'node:assert/strict';
import {
  trackExecutionQuality,
  computeExecutionQualityLearning,
  getExecutionQualityRecords,
  saveExecutionQualityRecord,
  estimateExecutionPrice
} from '../src/utils/executionModel.js';

// GGMD-16: unobserved actuals stay null; aggregates use measured records only.

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
  get length() { return storage.size; },
  key: (i: number) => Array.from(storage.keys())[i] ?? null
};
storage.clear();

// 1. No exit (no actuals) -> null actuals, UNVERIFIED bucket, unmeasured.
const pending = trackExecutionQuality('T1', 'SPY', 'BUY', 0.05, 0.02, 1.5, 580.25, Date.now());
assert.equal(pending.actualSpreadPct, null, 'unobserved spread stays null');
assert.equal(pending.actualSlippagePct, null);
assert.equal(pending.actualTransactionCostINR, null);
assert.equal(pending.actualFillPrice, null);
assert.equal(pending.fillQualityDeltaPct, null, 'no fake zero delta');
assert.equal(pending.liquidityBucket, 'UNVERIFIED');
assert.equal(pending.hasMeasuredActuals, false);

// 2. Full actuals -> measured with a real delta; explicit bucket preserved.
const filled = trackExecutionQuality('T2', 'SPY', 'BUY', 0.05, 0.02, 1.5, 580.25, Date.now() - 60000,
  0.06, 0.05, 2.0, 580.4, Date.now(), 'GOOD', 'BULLISH_TREND', undefined, true);
assert.equal(filled.hasMeasuredActuals, true);
assert.equal(filled.actualSlippagePct, 0.05);
assert.equal(filled.fillQualityDeltaPct, 0.03, 'delta = actual - expected');
assert.equal(filled.liquidityBucket, 'GOOD');

// 3. Zero/missing depth -> fail-closed, never synthetic depth.
const noDepth = estimateExecutionPrice('BUY', 580.25, undefined, 1, 0.5, 'LIVE');
assert.equal(noDepth.isLiquiditySufficient, false);
assert.equal(noDepth.expectedFillPrice, 0, 'no invented fill price');
const emptyBook = estimateExecutionPrice('SELL', 580.25, { buy: [], sell: [] }, 1, 0.5, 'LIVE');
assert.equal(emptyBook.isLiquiditySufficient, false);
assert.equal(emptyBook.verdict, 'REJECT_EXCESSIVE_SLIPPAGE');

// 4. Same-id save updates once (no duplicate fill records).
const before = getExecutionQualityRecords().length;
saveExecutionQualityRecord({ ...filled });
assert.equal(getExecutionQualityRecords().length, before, 'same id overwrites, never duplicates');

// 5. Aggregates exclude unknowns and never NaN.
const agg = computeExecutionQualityLearning();
assert.equal(agg.totalRecords, 2);
assert.equal(agg.measuredRecords, 1, 'only the filled record counts as measured');
assert.equal(agg.avgFillQualityDeltaPct, 0.03, 'average over measured only');
assert.ok(Number.isFinite(agg.avgFillQualityDeltaPct as number), 'never NaN');

// 6. Legacy rows without the flag normalize to unmeasured.
storage.set('marinedrive_execution_quality_store', JSON.stringify([{
  id: 'LEGACY', tradeId: 'L0', symbol: 'QQQ', direction: 'BUY',
  expectedSpreadPct: 0.05, actualSpreadPct: 0.05, expectedSlippagePct: 0.02,
  actualSlippagePct: 0.02, expectedTransactionCostINR: 1, actualTransactionCostINR: 1,
  expectedFillPrice: 100, actualFillPrice: 100, fillQualityDeltaPct: 0,
  liquidityBucket: 'FAIR', regimeAtEntry: 'UNKNOWN', canonicalEligible: true
}]));
const agg2 = computeExecutionQualityLearning();
assert.equal(agg2.measuredRecords, 0, 'legacy fallback-filled rows are not trusted as measured');
assert.equal(agg2.avgFillQualityDeltaPct, null, 'no measured sample -> null, never 0-as-data');
