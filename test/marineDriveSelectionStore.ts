import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (!process.env.MARINEDRIVE_DATA_DIR) {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-selection-store-'));
}

import {
  getSelectionFilterDecisions,
  loadSelectionLedger,
  recordSelectionCycle
} from '../server/marineDriveSelectionStore.js';
import { buildSelectionDecisionRecord } from '../src/utils/marineDriveSelectionLedger.js';

const NOW = Date.UTC(2026, 8, 22, 12, 0, 0);

function decision(outcome: 'ACCEPTED' | 'REJECTED') {
  return buildSelectionDecisionRecord({
    symbol: 'AAPL',
    strategyVersion: 'ORB_BREAKOUT_V1',
    direction: 'BUY',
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

test('selection ledger starts empty', async () => {
  const records = await loadSelectionLedger();
  assert.equal(records.length, 0);
});

test('a rejected decision is labeled from a later quote and feeds Q4', async () => {
  await recordSelectionCycle([decision('REJECTED')], {}, NOW);
  // Same cycle: no fresh price yet, still observing.
  assert.equal((await getSelectionFilterDecisions()).length, 0);
  // Next cycle with a target-touch quote completes the counterfactual.
  const quote = { source: 'ALPACA_LIVE', instrumentToken: 1, lotSize: 1, timestampMs: NOW + 60_000, lastPrice: 120, depth: { buy: [{ price: 119.9, quantity: 10 }], sell: [{ price: 120.1, quantity: 10 }] } };
  const summary = await recordSelectionCycle([], { AAPL: quote }, NOW + 60_000);
  assert.equal(summary.completed, 1);
  const decisions = await getSelectionFilterDecisions();
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].outcome, 'REJECTED');
  assert.ok((decisions[0].counterfactualNetPnlUSD ?? 0) > 0);
});

test('an untrusted/stale quote cannot label a paper counterfactual (Q4 integrity)', async () => {
  const msft = buildSelectionDecisionRecord({
    symbol: 'MSFT', strategyVersion: 'ORB_BREAKOUT_V1', direction: 'BUY', decidedAtMs: NOW,
    outcome: 'REJECTED', reasonCode: 'NOT_SELECTED', entryRefPrice: 100, stopPrice: 80, targetPrice: 120, quantity: 1, horizonMs: 30 * 60_000
  });
  await recordSelectionCycle([msft], {}, NOW);
  const untrusted = await recordSelectionCycle([], { MSFT: { lastPrice: 120, source: 'UNAVAILABLE', isStale: true } }, NOW + 60_000);
  assert.equal(untrusted.completed, 0, 'untrusted/stale quote must not complete a counterfactual');
  const trusted = await recordSelectionCycle([], { MSFT: { lastPrice: 120, source: 'ALPACA_LIVE', isStale: false } }, NOW + 120_000);
  assert.equal(trusted.completed, 1, 'a trusted ALPACA_LIVE quote labels the counterfactual');
});
