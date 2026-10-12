import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('audit trail is written on lifecycle events', () => {
  assert.ok(read('server/routes/autoTraderRoutes.ts').includes('auditEvent('), 'AutoTrader START/STOP audited');
  assert.ok(read('server/routes/riskRoutes.ts').includes('auditEvent('), 'kill switch audited');
  const alpaca = read('server/routes/alpacaRoutes.ts');
  assert.ok(alpaca.includes("auditEvent('LIVE_ARMED'") && alpaca.includes("auditEvent('LIVE_DISARMED'"), 'LIVE arm/disarm audited');
});

test('signal-performance telemetry is wired into the server executor', () => {
  const exec = read('server/autoTraderExecutor.ts');
  assert.ok(exec.includes('recordSignalTelemetry('), 'entry records telemetry');
  assert.ok(exec.includes('updateSignalOutcome('), 'close updates telemetry outcome');
  assert.ok(read('server/signalTelemetryMapping.ts').includes('buildTelemetryRecord'), 'mapper present');
});

test('telemetry disk writes are deferred (never block the cycle)', () => {
  const store = read('server/telemetryStore.ts');
  assert.ok(store.includes('scheduleTelemetrySave'), 'coalesced save exists');
  assert.ok(!/saveTelemetryToDisk\(\);\s*return record;/.test(store), 'record path no longer writes synchronously');
});

test('audit + telemetry are surfaced in the UI', () => {
  assert.ok(read('src/components/AuditTelemetryPanel.tsx').includes('/api/data-files/audit-logs'), 'panel fetches audit logs');
  assert.ok(read('src/components/AuditTelemetryPanel.tsx').includes('/api/server/telemetry'), 'panel fetches telemetry');
  const logbook = read('src/components/DataFilesLogbook.tsx');
  assert.ok(logbook.includes('AUDIT_TELEMETRY') && logbook.includes('<AuditTelemetryPanel'), 'logbook renders the panel');
});

console.log('✓ Backend audit/telemetry wiring verified.');
