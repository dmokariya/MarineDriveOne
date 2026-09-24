import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSelectionDecisionRecord,
  boundSelectionRecords,
  selectionRecordsToBrainFilterDecisions,
  updateSelectionRecord,
  type SelectionDecisionRecord
} from '../src/utils/marineDriveSelectionLedger.js';
import { computeBrainDiagnostics } from '../src/utils/marineDriveBrainDiagnostics.js';

const NOW = Date.UTC(2026, 8, 22, 12, 0, 0);

function rec(outcome: 'ACCEPTED' | 'REJECTED', direction: 'BUY' | 'SELL' = 'BUY'): SelectionDecisionRecord {
  return buildSelectionDecisionRecord({
    symbol: 'AAPL',
    strategyVersion: 'ORB_BREAKOUT_V1',
    direction,
    decidedAtMs: NOW,
    outcome,
    reasonCode: outcome === 'ACCEPTED' ? 'SELECTED' : 'NOT_SELECTED',
    entryRefPrice: 100,
    stopPrice: 80,
    targetPrice: 120,
    quantity: 1,
    horizonMs: 30 * 60_000
  });
}

test('a fresh decision is OBSERVING with no counterfactual', () => {
  const r = rec('REJECTED');
  assert.equal(r.status, 'OBSERVING');
  assert.equal(r.counterfactual, null);
  assert.equal(r.entryRefPrice, 100);
});

test('a rejected target touch is a MISSED_WINNER', () => {
  const r = updateSelectionRecord(rec('REJECTED'), 120, NOW + 60_000);
  assert.equal(r.status, 'COMPLETED');
  assert.equal(r.firstTouch, 'TARGET');
  assert.equal(r.counterfactual?.label, 'MISSED_WINNER');
  assert.ok((r.counterfactual?.paperNetPnlUSD ?? 0) > 0);
});

test('a rejected stop touch is a GOOD_REJECTION', () => {
  const r = updateSelectionRecord(rec('REJECTED'), 80, NOW + 60_000);
  assert.equal(r.counterfactual?.label, 'GOOD_REJECTION');
  assert.ok((r.counterfactual?.paperNetPnlUSD ?? 0) < 0);
});

test('accepted outcomes are labelled CORRECT_ACCEPTANCE / BAD_ACCEPTANCE', () => {
  assert.equal(updateSelectionRecord(rec('ACCEPTED'), 120, NOW + 60_000).counterfactual?.label, 'CORRECT_ACCEPTANCE');
  assert.equal(updateSelectionRecord(rec('ACCEPTED'), 80, NOW + 60_000).counterfactual?.label, 'BAD_ACCEPTANCE');
});

test('horizon expiry marks to market and completes the record', () => {
  const r = updateSelectionRecord(rec('REJECTED'), 100, NOW + 31 * 60_000);
  assert.equal(r.status, 'COMPLETED');
  assert.equal(r.firstTouch, null);
  assert.ok(r.counterfactual !== null);
});

test('no-lookahead: decision-time fields are never rewritten', () => {
  const original = rec('REJECTED');
  const updated = updateSelectionRecord(original, 120, NOW + 60_000);
  assert.equal(updated.decidedAtMs, original.decidedAtMs);
  assert.equal(updated.entryRefPrice, original.entryRefPrice);
  assert.equal(updated.stopPrice, original.stopPrice);
  assert.equal(updated.targetPrice, original.targetPrice);
  assert.equal(updated.outcome, original.outcome);
  assert.equal(original.status, 'OBSERVING', 'the source record is not mutated');
});

test('only labeled decisions feed the Brain filter comparison', () => {
  const observing = rec('REJECTED');
  const completed = updateSelectionRecord(rec('ACCEPTED'), 120, NOW + 60_000);
  const decisions = selectionRecordsToBrainFilterDecisions([observing, completed]);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].outcome, 'ACCEPTED');
});

test('records are bounded deterministically', () => {
  const many = Array.from({ length: 900 }, () => rec('REJECTED'));
  assert.ok(boundSelectionRecords(many).length <= 500);
});

test('accepted observing records survive a flood of rejected observing records', () => {
  // A few accepted decisions (still OBSERVING, awaiting their counterfactual)
  // must not be evicted by hundreds of rejected observing rows, or Q4's
  // accepted side is starved and can never reach a verdict.
  const accepted = Array.from({ length: 3 }, () => rec('ACCEPTED'));
  const rejectedFlood = Array.from({ length: 600 }, () => rec('REJECTED'));
  const bounded = boundSelectionRecords([...accepted, ...rejectedFlood]);
  assert.ok(bounded.length <= 500);
  const keptAccepted = bounded.filter((r) => r.outcome === 'ACCEPTED').length;
  assert.equal(keptAccepted, 3, 'all accepted observing records are retained');
  const keptRejected = bounded.filter((r) => r.outcome === 'REJECTED' && r.status === 'OBSERVING').length;
  assert.ok(keptRejected <= 200, 'rejected observing budget is still bounded');
});

test('labeled selection decisions give Q4 a real verdict', () => {
  const accepted = Array.from({ length: 12 }, () => updateSelectionRecord(rec('ACCEPTED'), 120, NOW + 60_000));
  const rejected = Array.from({ length: 13 }, () => updateSelectionRecord(rec('REJECTED'), 80, NOW + 60_000));
  const decisions = selectionRecordsToBrainFilterDecisions([...accepted, ...rejected]);
  const d = computeBrainDiagnostics([], decisions);
  assert.equal(d.filter.verdict, 'YES');
  assert.ok((d.filter.acceptedExpectancyUSD ?? 0) > (d.filter.rejectedExpectancyUSD ?? 0));
});
