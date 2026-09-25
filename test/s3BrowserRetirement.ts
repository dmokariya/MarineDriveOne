import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// S3: the SERVER is the sole autonomous LIVE submitter. The browser must not have
// an autonomous provider-submission path for AutoTrader LIVE. Manual trading and
// manual exits remain.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('the browser AutoTrader engine does not dispatch autonomous LIVE entries', () => {
  const engine = read('src/hooks/useAutoTraderEngine.ts');
  const branchIdx = engine.indexOf("if (tradingMode === 'LIVE') {");
  const msgIdx = engine.indexOf('SERVER owns autonomous LIVE entry dispatch');
  assert.ok(branchIdx > 0, 'LIVE ownership branch present');
  assert.ok(msgIdx > branchIdx, 'ownership message is inside the LIVE branch');
  const between = engine.slice(branchIdx, msgIdx);
  assert.ok(!/batchToExecute|handleExecuteSignal/.test(between), 'LIVE branch does not dispatch entries');
});

test('manual LIVE uses the same guarded path but only via explicit MANUAL origin', () => {
  const pm = read('src/hooks/usePositionManager.ts');
  assert.ok(pm.includes('executeAlpacaLiveEntry'), 'manual LIVE entry path exists');
  assert.ok(/origin: 'MANUAL' \| 'AUTO' = 'MANUAL'/.test(pm), 'origin defaults to MANUAL');
  const src = read('src/hooks/usePositionManager.ts') + read('src/App.tsx') + read('src/screens/SniperHubScreen.tsx');
  assert.equal(/executeAlpacaLiveEntry\([^)]*'AUTO'/.test(src), false, 'no autonomous AUTO LIVE entry call remains in the client');
});

test('manual exits remain available', () => {
  const pm = read('src/hooks/usePositionManager.ts');
  assert.ok(pm.includes('handleExitPosition'), 'manual exit handler exists');
  const exit = read('src/utils/alpacaExitExecution.ts');
  assert.ok(exit.includes('placeAlpacaOrder'), 'LIVE exit still places through the guarded order API');
});

test('server executor LIVE entry is gated by the distributed arm, AUTO_LIVE admission and S1 ownership', () => {
  const exec = read('server/autoTraderExecutor.ts');
  assert.ok(exec.includes("scope: liveMode ? 'AUTO_LIVE' : 'AUTO_SHADOW'"), 'AUTO_LIVE admission scope');
  // The arm gate is now DISTRIBUTED (a shared, epoch-bound record), not a
  // process-local boolean: a local arm alone can never authorize a new order.
  assert.ok(exec.includes('revalidateNewExposureAuthority'), 'distributed control-state authority gate');
  assert.ok(exec.includes('assertNewExposureAuthority'), 'shared control record is consulted');
  assert.ok(exec.includes('getExecutorLease().ensureLeadership'), 'S1 ownership gate');
  assert.ok(exec.includes('executeServerLiveEntry'), 'server LIVE entry wired');
  assert.ok(exec.includes('submitEconomicOrder'), 'deterministic economic intent used');
  // The gate must sit BEFORE the provider call, and again at the cycle gate.
  const gateIdx = exec.indexOf('revalidateNewExposureAuthority(\'AUTO_LIVE\')');
  const submitIdx = exec.indexOf('submitEconomicOrder(adapter, intent');
  assert.ok(gateIdx > 0 && submitIdx > gateIdx, 'final authority gate precedes provider submission');
});

test('the executor loop runs for LIVE as well as SHADOW', () => {
  const exec = read('server/autoTraderExecutor.ts');
  const tickIdx = exec.indexOf('async function tick()');
  const tick = exec.slice(tickIdx, tickIdx + 500);
  assert.ok(!/effectiveMode !== 'SHADOW'/.test(tick), 'LIVE no longer short-circuits the loop');
  assert.ok(/if \(!status\.desiredRunning\)/.test(tick), 'loop only short-circuits when stopped');
});

console.log('S3 browser retirement / manual regression assertions passed.');
