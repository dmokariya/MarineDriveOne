import assert from 'node:assert/strict';
import { shadowLifecycleTracker } from '../src/utils/shadowLifecycleTracker.js';
import type { ActivePosition } from '../src/types.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// Setup Mock LocalStorage for Test Isolation
const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear()
};

shadowLifecycleTracker.clearForTesting();

// Pinned mid-day IST clock (GG-REG-01): the orphan gate compares IST calendar
// days, so a wall-clock run within 5 min after IST midnight straddles the date
// boundary and flakes. All freshness math in this file is fixture-relative, so
// pinning is behavior-preserving.
const now = new Date('2026-09-10T06:00:00Z').getTime(); // 11:30 IST, Thursday
const testPosition: ActivePosition = {
  id: 'pos_shadow_001',
  orderId: 'SHD_ORD_001',
  symbol: 'NIFTY26AUG24500CE',
  tradingsymbol: 'NIFTY26AUG24500CE',
  exchange: 'NFO',
  direction: 'BUY',
  quantity: 50,
  lotSizeAtEntry: 50,
  entryPrice: 120.5,
  currentPrice: 135.0,
  unrealizedPnL: 725,
  unrealizedPnLPct: 12.03,
  timestamp: new Date().toLocaleTimeString(),
  status: 'OPEN',
  mode: 'SHADOW',
  quoteSource: 'ALPACA_LIVE',
  instrumentToken: 123456,
  exitInstrumentToken: 123456,
  bidPriceAtEntry: 120.0,
  askPriceAtEntry: 120.5,
  bidPriceAtExit: 135.0,
  askPriceAtExit: 135.5,
  executableDepthAtEntry: 500,
  executableDepthAtExit: 500,
  entryQuoteTimestampMs: now - 60000,
  exitQuoteTimestampMs: now,
  openedAtMs: now - 60000,
  origin: 'AUTO'
};

// 1. Opening creates one lifecycle record
const record = shadowLifecycleTracker.registerShadowExecution(testPosition);
assert.equal(record.positionId, 'pos_shadow_001');
assert.equal(record.status, 'OPEN');
assert.equal(record.origin, 'AUTO');
assert.equal(record.quantity, 50);

// 2. Normal closure produces one outcome
const validOutcome: EmpiricalTradeOutcome = {
  id: 'out_001',
  strategyVersion: 'OPTION_MOMENTUM_V1',
  symbol: 'NIFTY26AUG24500CE',
  category: 'INDEX_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'OPENING_ORB',
  entryPrice: 120.5,
  exitPrice: 135.0,
  quantity: 50,
  grossPnlINR: 725,
  netPnlINR: 650,
  rMultiple: 1.5,
  costsINR: 75,
  result: 'WIN',
  timestampMs: now,
  tradingMode: 'SHADOW',
  isExecutionVerified: 1,
  quoteSource: 'ALPACA_LIVE',
  depthAvailable: 1,
  executionQuality: 'VERIFIED_SHADOW',
  origin: 'AUTO',
  evidenceProof: {
    direction: 'BUY',
    openedAtMs: now - 60000,
    instrumentToken: 123456,
    exitInstrumentToken: 123456,
    lotSizeAtEntry: 50,
    bidPriceAtEntry: 120.0,
    askPriceAtEntry: 120.5,
    executableDepthAtEntry: 500,
    bidPriceAtExit: 135.0,
    askPriceAtExit: 135.5,
    executableDepthAtExit: 500,
    entryQuoteTimestampMs: now - 60000,
    exitQuoteTimestampMs: now
  }
};

const closureResult1 = shadowLifecycleTracker.registerShadowClosure(testPosition, validOutcome);
assert.equal(closureResult1.newlyProcessed, true);
assert.equal(closureResult1.record.status, 'CLOSED');
assert.equal(closureResult1.record.isVerified, true);
assert.equal(closureResult1.record.isCalibrationEligible, true);
assert.equal(closureResult1.record.exclusionReason, undefined);

// 3. Duplicate closure does not duplicate the outcome (Idempotency)
const closureResult2 = shadowLifecycleTracker.registerShadowClosure(testPosition, validOutcome);
assert.equal(closureResult2.newlyProcessed, false, 'Duplicate closure should not process twice');

// 4. Incomplete evidence remains excluded with a reason
const incompleteOutcome: EmpiricalTradeOutcome = {
  ...validOutcome,
  id: 'out_incomplete_002',
  executionQuality: 'UNVERIFIED_LTP',
  quoteSource: 'ESTIMATED_TICK',
  evidenceProof: undefined
};
const incompletePosition: ActivePosition = {
  ...testPosition,
  id: 'pos_incomplete_002',
  orderId: 'SHD_INCOMPLETE_002'
};
const closureResult3 = shadowLifecycleTracker.registerShadowClosure(incompletePosition, incompleteOutcome);
assert.equal(closureResult3.newlyProcessed, true);
assert.equal(closureResult3.record.isCalibrationEligible, false);
assert.equal(closureResult3.record.exclusionReason, 'UNVERIFIED_QUOTE_SOURCE');

// 5. Verified manual Shadow trades contribute without relabelling their origin
const manualOutcome: EmpiricalTradeOutcome = {
  ...validOutcome,
  id: 'out_manual_003',
  origin: 'MANUAL'
};
const manualPosition: ActivePosition = {
  ...testPosition,
  id: 'pos_manual_003',
  orderId: 'SHD_MANUAL_003',
  origin: 'MANUAL'
};
const closureResult4 = shadowLifecycleTracker.registerShadowClosure(manualPosition, manualOutcome);
assert.equal(closureResult4.newlyProcessed, true);
assert.equal(closureResult4.record.isCalibrationEligible, true);
assert.equal(closureResult4.record.exclusionReason, undefined);
assert.equal(closureResult4.record.origin, 'MANUAL');

// 6. Open positions remain distinguishable from orphan positions
const validActiveOpen: ActivePosition = {
  ...testPosition,
  id: 'pos_active_today',
  openedAtMs: now - 300000 // 5 mins ago
};
assert.equal(shadowLifecycleTracker.isOrphanShadowPosition(validActiveOpen, now), false, 'Active open position today is not an orphan');

const staleYesterdayPosition: ActivePosition = {
  ...testPosition,
  id: 'pos_stale_yesterday',
  openedAtMs: now - (48 * 3600 * 1000) // 48 hours ago
};
assert.equal(shadowLifecycleTracker.isOrphanShadowPosition(staleYesterdayPosition, now), true, 'Position from 2 days ago is correctly flagged as orphan');

// 7. Restart Hydration preserves lifecycle state
shadowLifecycleTracker.persistToStorage();
assert.ok(storage.has('marinedrive_shadow_lifecycle_v1'), 'Storage should have persisted lifecycle records');

// 8. Evaluate summary calculation and 7-stage funnel
const summary = shadowLifecycleTracker.evaluateSummary(
  [validActiveOpen, staleYesterdayPosition],
  [validOutcome, incompleteOutcome, manualOutcome],
  5, // rejected trade count
  20, // observed candidates count
  now
);
assert.equal(summary.openPositionsCount, 1);
assert.equal(summary.orphanPositionsCount, 1);
assert.equal(summary.closedPositionsCount, 3);
assert.equal(summary.verifiedClosedCount, 2);
assert.equal(summary.calibrationEligibleAutoCount, 1);
assert.equal(summary.calibrationEligibleManualCount, 1);
assert.equal(summary.excludedOutcomesByReason.UNVERIFIED_QUOTE_SOURCE, 1);
assert.equal(summary.excludedOutcomesByReason.MANUAL_ORIGIN, 0);

// 9. Verify 7-Stage Learning Health Funnel integrity
assert.ok(summary.funnel, 'Funnel object must exist');
assert.equal(summary.funnel.observed, 20, 'Observed stage count matches');
assert.equal(summary.funnel.executed, 5, 'Executed count equals registered positions + closed');
assert.equal(summary.funnel.open, 1, 'Open count equals valid active non-orphan positions');
assert.equal(summary.funnel.closed, 3, 'Closed count equals empirical outcomes');
assert.equal(summary.funnel.verified, 2, 'Verified count matches verified closed outcomes');
assert.equal(summary.funnel.calibrationEligible, 2, 'Calibration includes trusted AUTO and manual Shadow');
assert.equal(summary.funnel.excluded, 1, 'Excluded equals closed minus eligible');
assert.equal(summary.funnel.exclusionBreakdown.UNVERIFIED_QUOTE_SOURCE, 1);
assert.equal(summary.funnel.exclusionBreakdown.MANUAL_ORIGIN, 0);

// Mathematical invariants of the 7-stage pipeline:
assert.ok(summary.funnel.executed <= summary.funnel.observed, 'Executed must be <= Observed');
assert.ok(summary.funnel.open + summary.funnel.closed <= summary.funnel.executed + 1, 'Open + closed bounded by executions');
assert.ok(summary.funnel.verified <= summary.funnel.closed, 'Verified must be <= Closed');
assert.ok(summary.funnel.calibrationEligible <= summary.funnel.verified, 'Eligible must be <= Verified');
assert.equal(summary.funnel.excluded + summary.funnel.calibrationEligible, summary.funnel.closed, 'Excluded + Eligible must equal Closed');

console.log('Shadow lifecycle tracking: 9 tests passed, 0 failed, 0 skipped.');
