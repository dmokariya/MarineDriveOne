// test/liveDiagnosticsAndEod.ts
// GG today's ports: strategyObservations, liveDiagnostics, eodEvidenceReport.

import assert from 'node:assert/strict';
import { countStrategyAndExecutionObservations, dedupeStrategyObservations } from '../src/utils/strategyObservations.js';
import { buildLiveDiagnostics } from '../src/utils/liveDiagnostics.js';
import {
  buildEodEvidenceReport,
  filterRegressionErrorsBySessionDateET,
  getEodDutyStatus,
  EOD_DUE_MINUTES
} from '../server/eodEvidenceReport.js';
import type { RegressionErrorRecord } from '../server/regressionErrorStore.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

// ---- strategyObservations ----
{
  const o = (id: string, strategyObservationId?: string, accountExecutionKey?: string): EmpiricalTradeOutcome =>
    ({ id, strategyObservationId, accountExecutionKey, timestampMs: 1000, symbol: 'AAPL' }) as unknown as EmpiricalTradeOutcome;
  // One signal -> two account executions = 1 strategy, 2 execution.
  const counts = countStrategyAndExecutionObservations([o('a', 'S1', 'acc1'), o('b', 'S1', 'acc2'), o('c', undefined, undefined)]);
  assert.equal(counts.strategyObservationCount, 2, 'S1 counted once + ungrouped once');
  assert.equal(counts.executionObservationCount, 3);
  // Deterministic dedupe: canonical representative chosen by accountExecutionKey asc.
  const deduped = dedupeStrategyObservations([o('b', 'S1', 'acc2'), o('a', 'S1', 'acc1')]);
  assert.equal(deduped.filter((x) => (x as any).strategyObservationId === 'S1').length, 1);
}

// ---- liveDiagnostics ----
{
  const base = {
    journal: [], outcomes: [], orders: [],
    openPositions: [],
    server: { serverStorageMode: 'PERSISTENT_VOLUME_CONFIGURED', durabilityAtRisk: false, workingStoreOk: true, permanentStoreStatus: 'UNVERIFIED' },
    firestore: { status: 'HEALTHY', pendingWrites: 0, lastSyncMs: Date.now(), lastError: null },
    risk: { killSwitchActive: false, riskStateAvailable: true },
    reconciliation: { tradingAllowed: true, reportPresent: true }
  };
  const ready = buildLiveDiagnostics({ ...base, alpaca: { connected: true, quoteSource: 'ALPACA_LIVE', quoteCount: 5 } });
  assert.equal(ready.result, 'READY');
  assert.ok(ready.sections.some((s) => s.id === 'integrity'));

  const notConnected = buildLiveDiagnostics({ ...base, alpaca: { connected: false, quoteSource: '', quoteCount: 0 } });
  assert.equal(notConnected.result, 'ALPACA_LOGIN_REQUIRED');

  const degraded = buildLiveDiagnostics({ ...base, server: { ...base.server, durabilityAtRisk: true, serverStorageMode: 'EPHEMERAL_SERVER_STORAGE' }, alpaca: { connected: true, quoteSource: 'ALPACA_LIVE', quoteCount: 5 } });
  assert.equal(degraded.result, 'DEGRADED');
}

// ---- eodEvidenceReport ----
{
  assert.equal(getEodDutyStatus(new Date('2026-09-13T14:00:00-04:00').getTime()), 'NOT_DUE_YET'); // Sunday before close
  assert.equal(EOD_DUE_MINUTES, 16 * 60);

  const report = buildEodEvidenceReport({ sessionDate: '2026-09-14', userId: 'u@example.com', outcomes: [], regressionErrors: [] });
  assert.equal(report.status, 'SAVED');
  assert.equal(report.dashboard.scope, 'SESSION');
  assert.equal(report.dashboard.observedCount, 0);
  assert.ok(report.markdown.includes('MarineDrive End-of-Day Evidence Report'));
}

// ---- EOD regression-error session scoping ----
{
  const err = (id: string, occurredAt: string): RegressionErrorRecord => ({
    id, occurredAt, source: 'SERVER', severity: 'ERROR', message: `boom-${id}`
  });
  const errors: RegressionErrorRecord[] = [
    err('old', '2026-10-20T22:55:11.483Z'),
    err('session-morning', '2026-10-26T14:00:00.000Z'),
    err('session-evening', '2026-10-26T23:30:00.000Z'),
    err('next-day', '2026-10-27T05:00:00.000Z'),
    err('malformed', 'not-a-date')
  ];
  const scoped = filterRegressionErrorsBySessionDateET(errors, '2026-10-26');
  assert.deepEqual(scoped.map((e) => e.id), ['session-morning', 'session-evening']);
  assert.equal(filterRegressionErrorsBySessionDateET(errors, '2026-10-23').length, 0);
}

console.log('liveDiagnosticsAndEod: all assertions passed');
