import assert from 'node:assert/strict';
import fs from 'node:fs';

const routes = fs.readFileSync('server/routes/telemetryRoutes.ts', 'utf8');
const server = fs.readFileSync('server.ts', 'utf8');
const firestoreRegression = fs.readFileSync('src/services/firestoreRegressionStore.ts', 'utf8');
const observabilityRoutes = fs.readFileSync('server/routes/observabilityRoutes.ts', 'utf8');

const protectedRoutes = [
  "app.get('/api/server/telemetry', requireTerminalAuth",
  "app.post('/api/server/telemetry/record-signal', requireTerminalAuth",
  "app.post('/api/server/telemetry/update-outcome', requireTerminalAuth",
  "app.get('/api/server/regression-errors', requireTerminalAuth",
  "app.post('/api/server/regression-errors', requireTerminalAuth"
];

for (const route of protectedRoutes) {
  assert.ok(routes.includes(route), `Missing terminal authentication: ${route}`);
}

assert.ok(
  server.includes('registerTelemetryRoutes(app, requireTerminalAuth);'),
  'Server must provide the canonical terminal-auth middleware to telemetry routes.'
);

assert.ok(
  observabilityRoutes.includes("app.get('/api/observability/health', requireTerminalAuth"),
  'OpenTelemetry observability health route must remain protected by terminal authentication.'
);

assert.ok(firestoreRegression.includes("collection(db, 'users', user.uid, COLLECTION)"), 'Regression summaries must remain user-scoped.');
assert.ok(firestoreRegression.includes('.replace(/Bearer'), 'Regression summaries must redact bearer credentials.');
assert.ok(firestoreRegression.includes('!existingIds.has(error.id)'), 'Firestore mirroring must skip existing records to conserve quota.');
assert.ok(!firestoreRegression.includes('context: input.context'), 'Detailed error context must never be copied into Firestore summaries.');

console.log('Telemetry authentication and regression durability: 10 tests passed, 0 failed, 0 skipped.');
