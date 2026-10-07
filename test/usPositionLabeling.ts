import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { mapAlpacaExchange } from '../src/utils/alpacaReconciliation.js';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('US positions are stamped with US exchanges, never legacy India fallbacks', () => {
  assert.equal(mapAlpacaExchange('SPY260918C00580000'), 'CBOE', 'an OCC option maps to CBOE');
  assert.equal(mapAlpacaExchange('AAPL', ''), 'NASDAQ', 'unknown equity defaults to NASDAQ');
  assert.equal(mapAlpacaExchange('AAPL', 'NYSE'), 'NYSE', 'a valid US exchange is preserved');

  const pm = read('src/hooks/usePositionManager.ts');
  const exec = read('server/autoTraderExecutor.ts');
  assert.ok(!/exchange:.*'NSE'/.test(pm), 'usePositionManager has no NSE fallback');
  assert.ok(!/exchange:.*'NFO'/.test(pm), 'usePositionManager has no NFO fallback');
  assert.ok(!/exchange:.*'NSE'/.test(exec), 'autoTraderExecutor has no NSE fallback');
  assert.ok(pm.includes('mapAlpacaExchange'), 'usePositionManager uses the US exchange mapper');
  assert.ok(exec.includes('mapAlpacaExchange'), 'autoTraderExecutor uses the US exchange mapper');
});

test('option detection falls back to the OCC symbol, not only optionStyle', () => {
  const entry = read('src/utils/alpacaEntryExecution.ts');
  const ctor = read('src/utils/livePositionConstructor.ts');
  assert.ok(entry.includes('isOptionSymbol(orderReq.symbol)'), 'entry execution detects OCC options');
  assert.ok(ctor.includes('isOptionSymbol(tradingsymbol || signal.symbol)'), 'position constructor detects OCC options');
});

console.log('✓ US position labeling + option detection verified.');
