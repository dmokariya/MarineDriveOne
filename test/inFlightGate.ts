import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createInFlightGate } from '../src/utils/inFlightGate.js';

// GG-RELIABILITY-01 P4: single-flight dedupe for a shared key.

// 1. Concurrent same-key calls share one promise; task runs exactly once.
{
  const gate = createInFlightGate<string>();
  let calls = 0;
  const task = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return 'ok';
  };
  const a = gate.run('order-1', task);
  const b = gate.run('order-1', task);
  assert.equal(await a, 'ok');
  assert.equal(await b, 'ok');
  assert.equal(calls, 1, 'same-key concurrent calls must share one task');
}

// 2. Different keys run independently.
{
  const gate = createInFlightGate<string>();
  let calls = 0;
  const task = async (tag: string) => {
    calls++;
    await new Promise((r) => setTimeout(r, 5));
    return tag;
  };
  const a = gate.run('A', () => task('A'));
  const b = gate.run('B', () => task('B'));
  assert.equal(await a, 'A');
  assert.equal(await b, 'B');
  assert.equal(calls, 2, 'different keys must not dedupe');
}

// 3. Gate clears itself after the task settles; can re-run the same key.
{
  const gate = createInFlightGate<number>();
  let calls = 0;
  const task = async () => {
    calls++;
    return calls;
  };
  await gate.run(1, task);
  assert.equal(gate.isActive(), false, 'gate must clear after settle');
  assert.equal(gate.activeKey(), null);
  await gate.run(1, task);
  assert.equal(calls, 2, 'same key may run again after the first settles');
}

// 4. activeKey reflects the in-flight key.
{
  const gate = createInFlightGate<string>();
  const p = gate.run('k1', async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
  assert.equal(gate.isActive(), true);
  assert.equal(gate.activeKey(), 'k1');
  await p;
}

// 5. Task rejection also clears the gate (no stuck state).
{
  const gate = createInFlightGate<string>();
  const p = gate.run('boom', async () => {
    throw new Error('fail');
  });
  await assert.rejects(() => p);
  assert.equal(gate.isActive(), false);
  assert.equal(gate.activeKey(), null);
}

// 6. Production wiring: the client order dispatch is gated by its single-use key.
{
  const src = fs.readFileSync('src/utils/alpacaOrderApi.ts', 'utf8');
  assert.ok(src.includes("from './inFlightGate'"), 'alpacaOrderApi must import the in-flight gate');
  assert.ok(src.includes('createInFlightGate'), 'alpacaOrderApi must create a dispatch gate');
  assert.ok(src.includes('orderDispatchGate.run'), 'placeAlpacaOrder must run through the gate');
  assert.ok(
    src.includes('req.client_order_id || req.attemptKey'),
    'the gate key must be the deterministic client_order_id / attemptKey'
  );
  assert.ok(
    src.includes('key ? orderDispatchGate.run(key, dispatch) : dispatch()'),
    'unkeyed orders must NOT be deduped (only stable single-use keys)'
  );
}

console.log('inFlightGate: all assertions passed');
