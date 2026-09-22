// B3-7 / B3-8: churn diagnostic + lifecycle-integrity tagging (observational).

import assert from 'node:assert/strict';
import test from 'node:test';

import { buildChurnDiagnostic, classifyLifecycleIntegrity } from '../src/utils/churnDiagnostic.js';

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'r1', symbol: 'AAPL', underlying: 'AAPL', direction: 'BUY' as const,
    result: 'WIN' as const, grossPnlUSD: 10, costsUSD: 2, netPnlUSD: 8,
    exitReason: 'TARGET_HIT', tradingMode: 'SHADOW' as const,
    ...over
  };
}

test('churn diagnostic counts entries, re-entries and concentration', () => {
  const report = buildChurnDiagnostic({
    outcomes: [
      row({ id: 'a', symbol: 'AAPL', grossPnlUSD: 10, netPnlUSD: 8 }),
      row({ id: 'b', symbol: 'AAPL', grossPnlUSD: 1, netPnlUSD: -1, exitReason: 'STOP_LOSS_HIT' }),
      row({ id: 'c', symbol: 'MSFT', underlying: 'MSFT', grossPnlUSD: 5, netPnlUSD: 4, exitReason: 'TIME_STOP_EXPIRED' })
    ]
  });
  assert.equal(report.entries, 3);
  assert.equal(report.uniqueSymbols, 2);
  assert.equal(report.reEntries, 1, 'AAPL entered twice');
  assert.equal(report.sameSymbolEntries, 1);
  assert.equal(report.sameUnderlyingEntries, 1);
  assert.equal(report.stopOuts, 1);
  assert.equal(report.timeStops, 1);
  assert.equal(report.grossPnl, 16);
  assert.equal(report.costs, 6);
  assert.equal(report.netPnl, 11);
  assert.equal(report.tinyGrossNetLosers, 1, 'gross +1 net -1');
  assert.equal(report.researchOnly, true);
  assert.equal(report.mayAlterTrading, false);
});

test('opposing exposure pairs are counted across open positions', () => {
  const report = buildChurnDiagnostic({
    outcomes: [],
    openPositions: [
      { symbol: 'AAPL', underlying: 'AAPL', direction: 'BUY' },
      { symbol: 'AAPL', underlying: 'AAPL', direction: 'SELL' },
      { symbol: 'MSFT', underlying: 'MSFT', direction: 'BUY' }
    ]
  });
  assert.equal(report.opposingExposurePairs, 1);
});

test('lifecycle integrity flags duplicates, missing LIVE exit id, non-finite pnl', () => {
  const seen = new Set<string>(['dup']);
  assert.deepEqual(classifyLifecycleIntegrity(row({ id: 'dup' }), seen).reasons.includes('DUPLICATE_ID'), true);
  assert.equal(classifyLifecycleIntegrity(row({ tradingMode: 'LIVE', brokerExitId: null })).suspicious, true);
  assert.equal(classifyLifecycleIntegrity(row({ netPnlUSD: NaN })).suspicious, true);
  assert.equal(classifyLifecycleIntegrity(row({ id: 'clean', netPnlUSD: 3 })).suspicious, false);
});

test('suspicious outcomes are tagged, not dropped', () => {
  const report = buildChurnDiagnostic({
    outcomes: [
      row({ id: 'x', tradingMode: 'LIVE', brokerExitId: null, netPnlUSD: 5 }),
      row({ id: 'y', netPnlUSD: 5 })
    ]
  });
  assert.equal(report.entries, 2, 'rows are retained');
  assert.equal(report.suspiciousLifecycleCount, 1);
  assert.equal(report.suspiciousReasons.LIVE_MISSING_BROKER_EXIT_ID, 1);
});
