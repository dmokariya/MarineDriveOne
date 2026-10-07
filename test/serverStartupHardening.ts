import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('server awaits SQLite init before executor hydration (no resurrection race)', () => {
  const src = read('server.ts');
  const initIdx = src.indexOf('await initTradeEvidenceStore()');
  const hydrateIdx = src.indexOf('await hydrateServerExecutorStateDurable()');
  assert.ok(initIdx > 0, 'initTradeEvidenceStore is awaited');
  assert.ok(hydrateIdx > initIdx, 'executor hydration runs AFTER SQLite is ready');
  assert.ok(!/initTradeEvidenceStore\(\)\.then/.test(src), 'init is no longer fire-and-forget');
});

test('server has top-level crash guards and an Express error middleware', () => {
  const src = read('server.ts');
  assert.match(src, /startServer\(\)\.catch\(/, 'startServer rejection is caught');
  assert.ok(src.includes("process.on('unhandledRejection'"), 'unhandledRejection is handled');
  assert.ok(src.includes("process.on('uncaughtException'"), 'uncaughtException is handled');
  assert.match(src, /app\.use\(\(err: unknown, _req: express\.Request, res: express\.Response, _next: express\.NextFunction\)/, 'async route errors get a terminal response');
});

test('the heartbeat route preserves the executor provenance field', () => {
  const src = read('server/routes/autoTraderRoutes.ts');
  assert.match(src, /executor:\s*body\.executor === 'server' \? 'server' : 'browser'/, 'heartbeat carries executor provenance');
});

test('the learning scheduler skips holidays (status CLOSED)', () => {
  const src = read('server/learningScheduler.ts');
  assert.ok(src.includes("if (session.status === 'CLOSED')"), 'holiday CLOSED is skipped');
  assert.ok(!src.includes('&& !session.isHoliday'), 'inverted holiday guard is gone');
});

test('evidence inserts tolerate an undroppable legacy NOT NULL column', () => {
  const src = read('server/tradeEvidenceStore.ts');
  assert.ok(src.includes('LEGACY_NOT_NULL_COLUMNS'), 'legacy NOT NULL columns are tracked');
  assert.match(src, /\.\.\.LEGACY_NOT_NULL_COLUMNS\.map/, 'legacy columns are appended to insert values');
  assert.match(src, /insertColumns\.map\(\(\) => '\?'\)/, 'insert placeholders are generated from the column list');
});

console.log('✓ Server startup hardening verified.');
