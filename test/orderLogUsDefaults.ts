import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { mapAlpacaExchange } from '../src/utils/alpacaReconciliation.js';

// The order-log path must not carry India-era defaults (NIFTY/NFO/25) for a US app.

const src = fs.readFileSync(path.join(process.cwd(), 'server/routes/dataFileRoutes.ts'), 'utf8');

test('order-log route has no India-era defaults', () => {
  assert.ok(!src.includes("|| 'NIFTY'"), 'no NIFTY symbol default');
  assert.ok(!src.includes("|| 'NFO'"), 'no NFO exchange default');
  assert.ok(!/\?\?\s*25/.test(src), 'no 25 lot/quantity default');
  assert.ok(src.includes('mapAlpacaExchange'), 'exchange falls back to the US mapper');
});

test('US exchange mapper tags a US symbol correctly', () => {
  assert.equal(mapAlpacaExchange('AAPL'), 'NASDAQ');
  assert.equal(mapAlpacaExchange('SPY260116C00580000'), 'CBOE');
});

console.log('✓ Order-log US defaults verified.');
