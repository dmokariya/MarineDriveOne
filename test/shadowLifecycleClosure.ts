import assert from 'node:assert/strict';
import { shadowLifecycleTracker, type LifecycleEvalContext } from '../src/utils/shadowLifecycleTracker.js';
import type { ActivePosition } from '../src/types.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// Isolated mock localStorage so we never touch a real repository/browser store.
const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear()
};

shadowLifecycleTracker.clearForTesting();

// Fixed mid-session epoch: deterministic at any wall-clock run time regardless of
// the locale's calendar-date boundary (ET 2026-09-02 14:00 EDT / IST 23:30 IST; NOW-26h is a prior day in both zones).
const NOW = Date.UTC(2026, 8, 2, 18, 0, 0);
const MIN = 60_000;
const HOUR = 3_600_000;

function basePosition(id: string, orderId: string, openedAtMs = NOW - 5 * MIN): ActivePosition {
  return {
    id,
    orderId,
    symbol: 'NIFTY26SEP18400CE',
    tradingsymbol: 'NIFTY26SEP18400CE',
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 50,
    entryPrice: 120,
    currentPrice: 130,
    unrealizedPnL: 500,
    unrealizedPnLPct: 8.3,
    timestamp: '10:15:00',
    status: 'OPEN',
    mode: 'SHADOW',
    quoteSource: 'ALPACA_LIVE',
    instrumentToken: 111,
    exitInstrumentToken: 111,
    bidPriceAtEntry: 119.5,
    askPriceAtEntry: 120,
    executableDepthAtEntry: 500,
    entryQuoteTimestampMs: openedAtMs,
    openedAtMs,
    origin: 'AUTO'
  };
}

const ctx = (over: Partial<LifecycleEvalContext> = {}): LifecycleEvalContext => ({
  nowMs: NOW,
  quoteLastSeenMs: NOW - 5 * MIN, // considered fresh unless stale threshold exceeded
  maxHoldingMs: 24 * HOUR,
  ...over
});

// ---- 1. A stale-quote open Shadow position must not remain classified as a live open slot forever.
{
  const stalePos = basePosition('pos_stale_q', 'SHD_STALE_Q');
  stalePos.isStale = true;
  // Same calendar day, but quote is stale and no fresh quote was seen within the safe window.
  stalePos.openedAtMs = NOW - 2 * HOUR;
  const cls = shadowLifecycleTracker.classifyOpenLifecycle(
    stalePos,
    ctx({ quoteLastSeenMs: NOW - 15 * MIN, maxHoldingMs: 30 * MIN })
  );
  assert.equal(cls, 'STALE_QUOTE', 'position with stale quote + no fresh quote within safe window is classified STALE_QUOTE');
}

// ---- 2. An expired Shadow contract cannot remain classified as a live open slot forever.
{
  const expiredPos = basePosition('pos_expired', 'SHD_EXPIRED');
  expiredPos.openedAtMs = NOW - 10 * MIN;
  const cls = shadowLifecycleTracker.classifyOpenLifecycle(expiredPos, ctx({ expiryMs: NOW - 60_000 }));
  assert.equal(cls, 'EXPIRED_CONTRACT', 'contract past its expiry is classified EXPIRED_CONTRACT');
}

// ---- 3. Missing exit quote produces UNVERIFIED_CLOSED (NEEDS_REVIEW), never trusted learning.
{
  const missingExitPos = basePosition('pos_unverified', 'SHD_UNVERIFIED');
  shadowLifecycleTracker.registerShadowExecution(missingExitPos);
  // Position is explicitly flagged stale/needs review, no verified exit quote/depth exists.
  missingExitPos.isStale = true;
  shadowLifecycleTracker.markPositionUnverifiedClosed(missingExitPos, 'No verified exit quote/depth observed at session end');
  const rec = shadowLifecycleTracker.getRecord('pos_unverified');
  assert.ok(rec, 'record must exist');
  assert.equal(rec!.status, 'UNVERIFIED_CLOSED', 'missing exit becomes UNVERIFIED_CLOSED');
  assert.equal(rec!.isCalibrationEligible, false, 'unverified closure is never calibration-trusted');
  assert.equal(rec!.exclusionReason, 'INCOMPLETE_EVIDENCE_PROOF', 'explicit exclusion reason recorded');
  assert.equal(rec!.needsReview, true, 'flagged for human review');
  assert.equal(rec!.exitPrice, undefined, 'NO fabricated exit price because no verified exit quote/depth existed');
}

// ---- 4. A verified target/SL exit records proper evidence (trusted, not unverified).
{
  const verifiedPos = basePosition('pos_verified', 'SHD_VERIFIED');
  const outcome: EmpiricalTradeOutcome = {
    id: 'out_verified_target',
    strategyVersion: 'VWAP_PULLBACK_V1',
    symbol: 'NIFTY26SEP18400CE',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 120,
    exitPrice: 140,
    quantity: 50,
    grossPnlUSD: 1000,
    netPnlUSD: 925,
    rMultiple: 2,
    costsUSD: 75,
    result: 'WIN',
    timestampMs: NOW,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: verifiedPos.openedAtMs!,
      instrumentToken: 111,
      exitInstrumentToken: 111,
      lotSizeAtEntry: 50,
      bidPriceAtEntry: 119.5,
      askPriceAtEntry: 120,
      executableDepthAtEntry: 500,
      bidPriceAtExit: 140,
      askPriceAtExit: 140.5,
      executableDepthAtExit: 500,
      entryQuoteTimestampMs: verifiedPos.openedAtMs!,
      exitQuoteTimestampMs: NOW
    }
  };
  const closure = shadowLifecycleTracker.registerShadowClosure(verifiedPos, outcome);
  assert.equal(closure.newlyProcessed, true);
  assert.equal(closure.record.status, 'CLOSED');
  assert.equal(closure.record.isVerified, true, 'verified target/SL exit is marked verified');
  assert.equal(closure.record.isCalibrationEligible, true, 'verified exit is trusted for calibration');
  assert.equal(closure.record.exitPrice, 140, 'real exit price retained');
}

// ---- 5. A stale open position is no longer a live slot AND a valid close frees the capacity slot.
{
  const staleOpen = basePosition('pos_stale_slot', 'SHD_STALE_SLOT');
  staleOpen.isStale = true;
  staleOpen.openedAtMs = NOW - 2 * HOUR; // same day, stale quote
  const goodOpen = basePosition('pos_good_slot', 'SHD_GOOD_SLOT');
  goodOpen.openedAtMs = NOW - 3 * MIN;

  const summaryBefore = shadowLifecycleTracker.evaluateSummary(
    [staleOpen, goodOpen],
    [],
    0,
    0,
    ctx().nowMs
  );
  // The stale position is surfaced as a distinct unhealthy diagnostic rather than
  // being silently counted as a healthy live slot; only the healthy good slot is a
  // clean open. Both remain open (same day), but the stale one is isolated for review.
  assert.equal(summaryBefore.staleOpenCount, 1, 'stale slot surfaced');
  assert.equal(summaryBefore.openPositionsCount, 2, 'both same-day positions are still open');
  assert.equal(summaryBefore.funnel.staleOpen, 1, 'stale funnel diagnostic populated');

  // Now a valid close frees the good slot entirely.
  const goodOutcome: EmpiricalTradeOutcome = {
    id: 'out_good_close',
    strategyVersion: 'VWAP_PULLBACK_V1',
    symbol: 'NIFTY26SEP18400CE',
    category: 'INDEX_FNO',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 120,
    exitPrice: 138,
    quantity: 50,
    grossPnlUSD: 900,
    netPnlUSD: 825,
    rMultiple: 1.8,
    costsUSD: 75,
    result: 'WIN',
    timestampMs: NOW,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction: 'BUY',
      openedAtMs: goodOpen.openedAtMs!,
      instrumentToken: 111,
      exitInstrumentToken: 111,
      lotSizeAtEntry: 50,
      bidPriceAtEntry: 119.5,
      askPriceAtEntry: 120,
      executableDepthAtEntry: 500,
      bidPriceAtExit: 138,
      askPriceAtExit: 138.5,
      executableDepthAtExit: 500,
      entryQuoteTimestampMs: goodOpen.openedAtMs!,
      exitQuoteTimestampMs: NOW
    }
  };
  shadowLifecycleTracker.registerShadowClosure(goodOpen, goodOutcome);
  const summaryAfter = shadowLifecycleTracker.evaluateSummary([], [goodOutcome], 0, 0, ctx().nowMs);
  assert.equal(summaryAfter.closedPositionsCount >= 1, true, 'closed outcome recorded');
  assert.equal(summaryAfter.verifiedClosedTodayCount, 1, 'verified close today counted');
}

// ---- 6. Manual clear does not pollute autonomous learning (origin respected + unverified manual not trusted).
{
  const manualPos = basePosition('pos_manual_stale', 'SHD_MANUAL_STALE');
  manualPos.origin = 'MANUAL';
  shadowLifecycleTracker.registerShadowExecution(manualPos);
  manualPos.isStale = true;
  // A manual clear without verified evidence must stay unverified + needs review, never trusted.
  const manualClose = shadowLifecycleTracker.markPositionUnverifiedClosed(manualPos, 'Manual clear without completed exit evidence');
  assert.equal(manualClose.record.needsReview, true, 'manual clear flags needs-review, not trusted learning');
  assert.equal(manualClose.record.isCalibrationEligible, false, 'unverified manual clear never calibrates');
}

// ---- Additional: end-of-session and previous-session classification.
{
  const eodPos = basePosition('pos_eod', 'SHD_EOD');
  eodPos.openedAtMs = NOW - 5 * MIN;
  assert.equal(
    shadowLifecycleTracker.classifyOpenLifecycle(eodPos, ctx({ sessionCutoffMs: NOW - 1 })),
    'END_OF_SESSION',
    'open past the session cutoff is END_OF_SESSION'
  );

  const prevPos = basePosition('pos_prev', 'SHD_PREV');
  prevPos.openedAtMs = NOW - 26 * HOUR; // a prior calendar day
  assert.equal(
    shadowLifecycleTracker.classifyOpenLifecycle(prevPos, ctx()),
    'PREVIOUS_SESSION',
    'open from a previous session is PREVIOUS_SESSION (never left in limbo)'
  );
}

console.log('Shadow lifecycle closure: assertions passed (stale/expired/unverified/verified/needs-review/session-capture).');