// F-01: the Live gate needs a REAL reconciliation report, not a permanent null.
// Clean only when the local LIVE book matches broker truth.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReconciliationReport } from '../src/utils/brokerReconciliation.js';
import { reconciliationAllowsLive } from '../src/utils/reconciliationHealth.js';

test('Alpaca reconciliation report (local vs broker truth)', async (t) => {
  await t.test('matching books => clean and Live-allowed', () => {
    const report = buildReconciliationReport(
      [{ symbol: 'SPY', quantity: 1 }],
      [{ symbol: 'SPY', quantity: 1 }],
      [{ status: 'PENDING' }]
    );
    assert.equal(report.isReconciliationClean, true);
    assert.equal(report.tradingAllowed, true);
    assert.equal(report.brokerOpenOrdersCount, 1);
    assert.equal(reconciliationAllowsLive(report), true);
  });

  await t.test('broker-only position => ORPHAN_BROKER_POSITION, not clean', () => {
    const report = buildReconciliationReport([], [{ symbol: 'SPY', quantity: 1 }]);
    assert.equal(report.isReconciliationClean, false);
    assert.equal(report.discrepancies[0].type, 'ORPHAN_BROKER_POSITION');
    assert.equal(reconciliationAllowsLive(report), false);
  });

  await t.test('local-only position => PHANTOM_LOCAL_POSITION', () => {
    const report = buildReconciliationReport([{ symbol: 'SPY', quantity: 1 }], []);
    assert.equal(report.discrepancies[0].type, 'PHANTOM_LOCAL_POSITION');
    assert.equal(report.tradingAllowed, false);
  });

  await t.test('quantity mismatch => QUANTITY_MISMATCH', () => {
    const report = buildReconciliationReport(
      [{ symbol: 'SPY', quantity: 1 }],
      [{ symbol: 'SPY', quantity: 2 }]
    );
    assert.equal(report.discrepancies[0].type, 'QUANTITY_MISMATCH');
    assert.equal(report.tradingAllowed, false);
  });
});
