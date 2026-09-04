import assert from 'node:assert/strict';
import {
  boundedMetricAttributes,
  getTelemetryHealth,
  initializeTelemetry,
  isTelemetryExporterConfigured,
  markTelemetryExporterFailureForTest,
  recordMarineDriveMetric,
  recordTelemetryEvent,
  resetTelemetryForTest,
  sanitizeTelemetryAttributes,
  withTelemetrySpan
} from '../server/telemetry';

resetTelemetryForTest();
initializeTelemetry({ OTEL_SDK_DISABLED: 'true' } as NodeJS.ProcessEnv);
assert.equal(getTelemetryHealth().telemetryEnabled, false, 'MarineDrive must run with telemetry disabled.');
assert.equal(getTelemetryHealth().tradingEngineStatus, 'UNAFFECTED', 'Telemetry status must never mark trading as blocked.');

resetTelemetryForTest();
assert.equal(isTelemetryExporterConfigured({} as NodeJS.ProcessEnv), false, 'Absent OTLP config should disable export cleanly.');
assert.equal(isTelemetryExporterConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.test' } as NodeJS.ProcessEnv), true);

const sensitive = sanitizeTelemetryAttributes({
  apiKey: 'abc123',
  accessToken: 'token_xyz_should_not_emit',
  Authorization: 'Bearer very-secret',
  tradeId: 'T-123',
  candidateId: 'C-456',
  mode: 'SHADOW',
  instrument: 'NIFTY26SEP24800CE'
});
assert.equal(sensitive.apiKey, 'REDACTED');
assert.equal(sensitive.accessToken, 'REDACTED');
assert.equal(sensitive.Authorization, 'REDACTED');
assert.equal(sensitive.tradeId, 'T-123', 'Trace correlation may retain non-secret trade identifiers.');
assert.equal(sensitive.candidateId, 'C-456', 'Trace correlation may retain non-secret candidate identifiers.');
assert.equal(sensitive.mode, 'SHADOW', 'SHADOW/LIVE mode must remain visible.');

const labels = boundedMetricAttributes({
  tradeId: 'T-unique',
  orderId: 'O-unique',
  candidateId: 'C-unique',
  mode: 'LIVE',
  strategyVersion: 'CHAMPION',
  underlying: 'NIFTY',
  instrumentClass: 'OPTIONS',
  reason: 'STALE_DATA'
});
assert.deepEqual(Object.keys(labels).sort(), ['instrumentClass', 'mode', 'reason', 'strategyVersion', 'underlying'].sort(), 'Metric labels must remain bounded and exclude unique IDs.');

recordTelemetryEvent('marinedrive.test.trace', { tradeId: 'T-123', accessToken: 'token_never_emit' });
recordMarineDriveMetric('trades_rejected', 1, { mode: 'SHADOW', reason: 'STALE_DATA', orderId: 'O-unique' });
markTelemetryExporterFailureForTest(new Error('exporter failed with token=secret'));
assert.equal(getTelemetryHealth().status, 'DEGRADED');
assert.equal(getTelemetryHealth().tradingEngineStatus, 'UNAFFECTED');
assert.match(getTelemetryHealth().failureMode, /TRADING ENGINE UNAFFECTED/);

const result = await withTelemetrySpan('marinedrive.test.work', { mode: 'LIVE' }, () => 'business-result');
assert.equal(result, 'business-result', 'Telemetry wrapper must return business result unchanged.');

console.log('OpenTelemetry observability safety: 11 tests passed, 0 failed, 0 skipped.');
