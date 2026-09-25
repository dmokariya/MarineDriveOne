import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

// SECURITY: a support bundle leaves the machine. Prove, by executing the REAL
// route handler over HTTP, that it can never carry broker credentials — neither
// the known credential file nor a secret-shaped key inside an ordinary data file.

const dir = mkdtempSync(path.join(tmpdir(), 'md-bundle-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;

writeFileSync(
  path.join(dir, 'alpaca_credentials.json'),
  JSON.stringify({ apiKey: 'AKIA_REALSECRETKEY0000', secretKey: 'SUPERSECRET', paper: true }, null, 2)
);
writeFileSync(
  path.join(dir, 'my_api_token_backup.json'),
  JSON.stringify({ note: 'should never be bundled' })
);
writeFileSync(
  path.join(dir, 'trade_journal.json'),
  JSON.stringify([{ id: 1, symbol: 'AAPL', apiKey: 'LEAKED_KEY_VALUE', nested: { secret: 'LEAKED_SECRET_VALUE', note: 'fine' } }])
);
writeFileSync(
  path.join(dir, 'orders_live.json'),
  JSON.stringify([{ id: 2, timestamp: new Date().toISOString(), tradingMode: 'LIVE', symbol: 'MSFT', direction: 'BUY', quantity: 1, entryPrice: 100, exitPrice: 101, status: 'CLOSED', realizedPnL: 1, realizedPnLPct: 1, latencyMs: 10, exitReason: 'TARGET' }])
);

const { registerDataFileRoutes } = await import('../server/routes/dataFileRoutes.js');

type Handler = (req: any, res: any, next: any) => unknown;

function mount(): Promise<{ url: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json());
  const pass: Handler = (_req, _res, next) => next();
  registerDataFileRoutes(app as any, pass);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
    });
  });
}

const srv = await mount();
const res = await fetch(`${srv.url}/api/data-files/download-all-bundle?download=true`);
assert.equal(res.status, 200, 'the bundle is terminal-auth protected and reachable in this harness');
const raw = await res.text();
const bundle = JSON.parse(raw) as Record<string, any>;
await srv.close();

test('the credential file is excluded from a support bundle', () => {
  assert.equal(bundle['alpaca_credentials.json'], undefined, 'alpaca_credentials.json is never bundled');
  assert.equal(raw.includes('AKIA_REALSECRETKEY0000'), false, 'no credential value appears anywhere in the payload');
  assert.equal(raw.includes('SUPERSECRET'), false);
});

test('any secret-named file is excluded, not just the known one', () => {
  assert.equal(bundle['my_api_token_backup.json'], undefined, 'a secret-named file is excluded by pattern, not by a hardcoded filename');
  assert.ok(bundle['__excluded_sensitive_files__'], 'the operator is told files were withheld and why');
});

test('secret-shaped keys inside ordinary data files are redacted, recursively', () => {
  const rows = bundle['trade_journal.json'] as any[];
  assert.ok(Array.isArray(rows) && rows.length === 1, 'the ordinary journal is still bundled');
  assert.equal(rows[0].symbol, 'AAPL', 'non-secret data survives');
  assert.equal(rows[0].apiKey, '[REDACTED]');
  assert.equal(rows[0].nested.secret, '[REDACTED]');
  assert.equal(rows[0].nested.note, 'fine', 'redaction does not destroy the record');
  assert.equal(raw.includes('LEAKED_KEY_VALUE'), false);
  assert.equal(raw.includes('LEAKED_SECRET_VALUE'), false);
});

test('non-secret files are bundled unchanged so the bundle is still useful', () => {
  const rows = bundle['orders_live.json'] as any[];
  assert.ok(Array.isArray(rows) && rows[0].symbol === 'MSFT');
});

test('the single-file download allow-list cannot reach the credential file', () => {
  const files = readFileSync(path.join(process.cwd(), 'server/dataFileLogger.ts'), 'utf8');
  assert.equal(/alpaca_credentials/i.test(files.split('export function getFileContentRaw')[1]?.split('export function')[0] ?? ''), false, 'the credential file is not in the downloadable allow-list');
});

console.log('Data bundle secret-exclusion assertions passed.');
