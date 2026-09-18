import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
import { availableAutoSlots } from '../src/utils/autoTraderCapacity.js';
import { signalActionLevels, validEntryLevels } from '../src/utils/signalActionLevels.js';
import { prepareShadowPositionEntry } from '../src/utils/shadowExecutionPreparation.js';
import { evaluateAllOpenPositionsRisk } from '../src/utils/positionRiskGuardian.js';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';

test('real interval hook survives 250ms quote renders and uses latest callback; disable/unmount clean up', async () => {
  // Deterministic hook lifecycle harness: execute the actual hook, not a duplicate timer algorithm.
  const source = readFileSync('src/hooks/useStableInterval.ts', 'utf8').replace(/^import .*from 'react';\n/, '');
  const harness = `
    let ref, deps, cleanup, time = 0, timer, creations = 0;
    const useRef = value => ref || (ref = { current: value });
    const useLayoutEffect = cb => cb();
    const useEffect = (cb, next) => {
      if (!deps || next[0] !== deps[0]) { cleanup?.(); cleanup = cb(); deps = next; }
    };
    const setInterval = (cb, delay) => { creations++; timer = { cb, delay, next: time + delay }; return timer; };
    const clearInterval = id => { if (timer === id) timer = undefined; };
    export function advance(ms) {
      const end = time + ms;
      while (timer && timer.next <= end) { time = timer.next; timer.next += timer.delay; timer.cb(); }
      time = end;
    }
    export function unmount() { cleanup?.(); }
    export function count() { return creations; }
  `;
  const compiled = await transform(harness + source, { loader: 'ts', format: 'esm' });
  const hook = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString('base64')}`);
  const seen: number[] = [];
  for (let tick = 0; tick < 40; tick++) {
    hook.useStableInterval(() => seen.push(tick), 2500);
    hook.advance(250);
  }
  assert.deepEqual(seen, [9, 19, 29, 39]);
  assert.equal(hook.count(), 1);
  hook.useStableInterval(() => seen.push(99), null);
  hook.advance(5000);
  assert.equal(seen.length, 4);
  hook.useStableInterval(() => seen.push(100), 2000);
  hook.advance(2000);
  assert.equal(seen.at(-1), 100);
  hook.unmount(); hook.advance(4000);
  assert.equal(seen.length, 5);
});

test('useStableInterval fires one catch-up cycle when a backgrounded tab returns to the foreground', async () => {
  const source = readFileSync('src/hooks/useStableInterval.ts', 'utf8').replace(/^import .*from 'react';\n/, '');
  const harness = `
    let ref, deps, cleanup, timer;
    const listeners = {};
    const document = {
      visibilityState: 'visible',
      addEventListener: (type, cb) => { (listeners[type] ||= []).push(cb); },
      removeEventListener: (type, cb) => { listeners[type] = (listeners[type] || []).filter(fn => fn !== cb); }
    };
    const useRef = value => ref || (ref = { current: value });
    const useLayoutEffect = cb => cb();
    const useEffect = (cb, next) => {
      if (!deps || next[0] !== deps[0] || next[1] !== deps[1]) { cleanup?.(); cleanup = cb(); deps = next; }
    };
    const setInterval = (cb, delay) => { timer = { cb, delay }; return timer; };
    const clearInterval = id => { if (timer === id) timer = undefined; };
    export function setVisibilityState(v) { document.visibilityState = v; }
    export function dispatchVisibility() { (listeners['visibilitychange'] || []).forEach(cb => cb()); }
    export function unmount() { cleanup?.(); }
  `;
  const compiled = await transform(harness + source, { loader: 'ts', format: 'esm' });
  const hook = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString('base64')}`);
  let cycles = 0;
  hook.useStableInterval(() => { cycles += 1; }, 2500, true);
  // Returning to the foreground runs exactly one immediate catch-up cycle.
  hook.setVisibilityState('visible');
  hook.dispatchVisibility();
  assert.equal(cycles, 1);
  // A hidden->visibilitychange must NOT run a cycle.
  hook.setVisibilityState('hidden');
  hook.dispatchVisibility();
  assert.equal(cycles, 1);
  // Unmount removes the listener.
  hook.unmount();
  hook.setVisibilityState('visible');
  hook.dispatchVisibility();
  assert.equal(cycles, 1);
});

test('both entry and risk workers use the stable hook with foreground catch-up', () => {
  for (const name of ['useAutoTraderEngine', 'usePositionManager']) {
    const source = readFileSync(`src/hooks/${name}.ts`, 'utf8');
    assert.match(source, /useStableInterval\(\(\) =>/);
    // GG-ZERO-IDLE-02: both workers opt into the foreground catch-up cycle.
    assert.match(source, /catchUpOnVisible|, true\);/);
    assert.doesNotMatch(source, /setInterval\(/);
  }
  const risk = readFileSync('src/hooks/usePositionManager.ts', 'utf8');
  // F-13: the exit reservation is now owned centrally by handleExitPosition
  // (single gate for guardian + manual + linked) and released for SHADOW there.
  assert.match(risk, /if \(exitsInFlight.current.has\(pos.id\)\)/);
  assert.match(risk, /if \(pos.mode === 'SHADOW'\) exitsInFlight.current.delete\(pos.id\)/);
});

const manual = { status: 'OPEN', mode: 'SHADOW', origin: 'MANUAL' } as any;
test('manual Shadow positions do not consume auto allowance; total book remains bounded', () => {
  assert.equal(availableAutoSlots(Array(31).fill(manual), 'SHADOW', 20), 20);
  assert.equal(availableAutoSlots(Array(110).fill(manual), 'SHADOW', 20), 10);
  assert.equal(availableAutoSlots(Array(120).fill(manual), 'SHADOW', 20), 0);
  assert.equal(availableAutoSlots([{ ...manual, origin: 'AUTO' }], 'SHADOW', 1), 0);
  assert.equal(availableAutoSlots(Array(3).fill(manual), 'LIVE', 20), 0);
  assert.equal(availableAutoSlots([], 'LIVE', 20), 3);
});

const signal = { symbol: 'TEST', direction: 'SELL', entryPrice: 100, stopLossPrice: 102, targetPrice: 96,
  optionStyle: 'EQUITY', zerodhaPayload: { quantity: 1 } } as any;
test('BUY/SELL action levels preserve setup distances, not option decay percentages', () => {
  assert.deepEqual(signalActionLevels(signal, 'BUY', 100), { stopLossPrice: 98, targetPrice: 104 });
  assert.deepEqual(signalActionLevels(signal, 'SELL', 100), { stopLossPrice: 102, targetPrice: 96 });
  assert.equal(validEntryLevels('BUY', 100, 102, 96), false);
  assert.equal(validEntryLevels('SELL', 100, 102, 96), true);
  assert.equal(validEntryLevels('SELL', 100, 102, -1), false);
});

const now = Date.now();
const quote = { source: 'ALPACA_LIVE', instrumentToken: 1, lotSize: 1, timestampMs: now,
  lastPrice: 100, volume: 1000, depth: { buy: [{ price: 99.9, quantity: 10 }], sell: [{ price: 100.1, quantity: 10 }] } };
test('Shadow entry rejects wrong-way levels but accepts real-depth BUY and SELL', () => {
  assert.equal(prepareShadowPositionEntry(signal, quote, now).approved, true);
  assert.equal(prepareShadowPositionEntry({ ...signal, direction: 'BUY' }, quote, now).approved, false);
  assert.equal(prepareShadowPositionEntry({ ...signal, direction: 'BUY', ...signalActionLevels(signal, 'BUY', 100) }, quote, now).approved, true);
});

test('risk guardian requests a time exit for a stagnant manual Shadow position', () => {
  const result = evaluateAllOpenPositionsRisk([{ ...manual, id: 'p', symbol: 'TEST', direction: 'BUY',
    entryPrice: 100, stopLossPrice: 95, targetPrice: 110, openedAtMs: now - 13 * 60000 }], { TEST: quote });
  assert.equal(result.triggeredExits[0]?.exitReason, 'TIME_STOP_EXPIRED');
});

test('verified manual Shadow is eligible; missing proof, off-hours, unknown origin and manual Live are not', () => {
  const outcome: any = { origin: 'MANUAL', tradingMode: 'SHADOW', marketRegime: 'BULLISH_TREND',
    timestampMs: now, isExecutionVerified: 1, executionQuality: 'VERIFIED_SHADOW', quoteSource: 'ALPACA_LIVE',
    quantity: 1, entryPrice: 100.1, exitPrice: 101, evidenceProof: { direction: 'BUY', openedAtMs: now - 60000,
      instrumentToken: 1, exitInstrumentToken: 1, lotSizeAtEntry: 1, bidPriceAtEntry: 100, askPriceAtEntry: 100.1,
      bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtEntry: 10, executableDepthAtExit: 10,
      entryQuoteTimestampMs: now - 60000, exitQuoteTimestampMs: now } };
  assert.equal(isTrustedLearningOutcome(outcome), true);
  assert.equal(outcome.origin, 'MANUAL');
  for (const override of [{ evidenceProof: undefined }, { executionQuality: 'OFF_HOURS_SIMULATION' },
    { origin: undefined }, { tradingMode: 'LIVE' }]) {
    assert.equal(isTrustedLearningOutcome({ ...outcome, ...override }), false);
  }
});
