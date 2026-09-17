// test/ggTodayReliability.ts
// GG today's broker-agnostic ports: fixedCadenceTimer, liveExitResolution, evidenceIntegrityCheck.

import assert from 'node:assert/strict';
import { FixedCadenceTimer } from '../src/utils/fixedCadenceTimer.js';
import { resolveLiveExitOutcome } from '../src/utils/liveExitResolution.js';
import { checkEvidenceIntegrity, verifyExitClosures } from '../src/utils/evidenceIntegrityCheck.js';
import type { NormalizedOrderState } from '../src/utils/alpacaOrderApi.js';
import type { QuantTradeRecord } from '../src/utils/quantMemory.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// ---- fixedCadenceTimer ----
{
  let tick = 0;
  let handle = 0;
  const intervals: number[] = [];
  const timer = new FixedCadenceTimer(1000, {
    setIntervalImpl: (handler, ms) => { intervals.push(ms); handle++; return handle as unknown as ReturnType<typeof setInterval>; },
    clearIntervalImpl: () => {}
  });
  timer.setCallback(() => { tick++; });
  timer.start();
  assert.equal(timer.isRunning(), true, 'timer armed once');
  timer.start();
  assert.equal(intervals.length, 1, 'start is idempotent (no re-arm)');
  timer.setCallback(() => { tick += 2; }); // swap callback without touching the timer
  assert.equal(intervals.length, 1, 'callback swap does not re-arm');
  timer.stop();
  timer.stop();
  assert.equal(timer.isRunning(), false, 'stop is idempotent');
}

// ---- liveExitResolution ----
const broker = (status: NormalizedOrderState['status'], fillDetailsVerified: boolean, filledQuantity: number | null, averagePrice: number | null): NormalizedOrderState =>
  ({ status, fillDetailsVerified, filledQuantity, averagePrice, statusMessage: '' }) as NormalizedOrderState;

// ACK != confirmed closure: COMPLETE without verified fill -> AWAIT_RECONCILIATION.
assert.equal(resolveLiveExitOutcome({ broker: broker('COMPLETE', false, null, null), requestedQuantity: 10, pollCount: 1, maxPolls: 8 }).action, 'AWAIT_RECONCILIATION');
assert.equal(resolveLiveExitOutcome({ broker: broker('COMPLETE', true, 10, 105), requestedQuantity: 10, pollCount: 2, maxPolls: 8 }).action, 'CLOSE');
// Partial fill is reported as partial.
const partial = resolveLiveExitOutcome({ broker: broker('COMPLETE', true, 6, 104), requestedQuantity: 10, pollCount: 3, maxPolls: 8 });
assert.equal(partial.action, 'CLOSE');
assert.equal((partial as any).isPartial, true);
// Terminal no-fill -> release retry.
assert.equal(resolveLiveExitOutcome({ broker: broker('REJECTED', false, null, null), requestedQuantity: 10, pollCount: 1, maxPolls: 8 }).action, 'RELEASE_RETRY');
// Still working -> poll, then hold when exhausted.
assert.equal(resolveLiveExitOutcome({ broker: broker('OPEN', false, null, null), requestedQuantity: 10, pollCount: 2, maxPolls: 8 }).action, 'POLL');
assert.equal(resolveLiveExitOutcome({ broker: broker('OPEN', false, null, null), requestedQuantity: 10, pollCount: 8, maxPolls: 8 }).action, 'HOLD');

// ---- evidenceIntegrityCheck ----
const journal = [
  { id: 'J1', symbol: 'AAPL', entryOrderId: 'E1', realizedPnL: 5, realizedPnLPct: 5, exitReason: 'TARGET_HIT', strategyVersion: 'V1', entryPrice: 100, exitPrice: 105, quantity: 10, grossPnL: 50, transactionCosts: 0, slippageIncurred: 0, result: 'WIN', openedAtTime: '', closedAtTime: '', holdingTimeMins: 1, winProbabilityPctAtEntry: 60, lessonLearned: '', verificationStatus: 'UNVERIFIED' }
] as QuantTradeRecord[];
const outcomes = [{ id: 'J1', symbol: 'AAPL' }] as EmpiricalTradeOutcome[];
const ordersExited = [{ id: 'E1', symbol: 'AAPL', status: 'EXITED' }] as any;

// Clean case: EXITED order matches a journal closure + outcome.
const clean = checkEvidenceIntegrity({ journal, outcomes, orders: ordersExited, openPositions: [] });
assert.equal(clean.ok, true, 'clean evidence passes');

// EXITED order with no journal closure.
const noJournal = checkEvidenceIntegrity({ journal: [], outcomes: [], orders: ordersExited });
assert.ok(noJournal.issues.some((i) => i.code === 'EXITED_ORDER_WITHOUT_JOURNAL'));

// Journal closure with no outcome.
const noOutcome = checkEvidenceIntegrity({ journal, outcomes: [], orders: ordersExited });
assert.ok(noOutcome.issues.some((i) => i.code === 'JOURNAL_WITHOUT_OUTCOME'));

// Duplicate journal record.
const dupJournal = checkEvidenceIntegrity({ journal: [...journal, ...journal], outcomes, orders: ordersExited });
assert.ok(dupJournal.issues.some((i) => i.code === 'DUPLICATE_JOURNAL_RECORD'));

// Closed journal while position still OPEN.
const closedButOpen = checkEvidenceIntegrity({ journal, outcomes, orders: ordersExited, openPositions: [{ orderId: 'E1', symbol: 'AAPL' }] });
assert.ok(closedButOpen.issues.some((i) => i.code === 'JOURNAL_CLOSED_BUT_POSITION_OPEN'));

// verifyExitClosures: exactly one closure + one outcome -> PASS.
const verifs = verifyExitClosures({ journal, outcomes, orders: ordersExited });
assert.equal(verifs.length, 1);
assert.equal(verifs[0].status, 'PASS');

console.log('ggTodayReliability: all assertions passed');
