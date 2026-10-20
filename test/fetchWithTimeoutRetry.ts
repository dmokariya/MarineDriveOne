import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchWithTimeout } from '../server/utils/fetchWithTimeout.js';

// Bounded retry for idempotent read-only calls: retry transient upstream failures,
// but never retry when retries=0 (the order-safe default).

test('fetchWithTimeout retries transient 502 then succeeds', async () => {
  let calls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls < 3) return new Response('bad gateway', { status: 502 });
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  try {
    const res = await fetchWithTimeout('http://example.test/x', {}, 1000, { retries: 2, retryDelayMs: 1 });
    assert.equal(res.status, 200, 'recovers after transient failures');
    assert.equal(calls, 3, 'initial failure + two retries');
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchWithTimeout retries a thrown network error then succeeds', async () => {
  let calls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls < 2) throw new Error('ECONNRESET');
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  try {
    const res = await fetchWithTimeout('http://example.test/y', {}, 1000, { retries: 2, retryDelayMs: 1 });
    assert.equal(res.status, 200);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchWithTimeout never retries when retries=0 (order-safe default)', async () => {
  let calls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => { calls += 1; return new Response('bad', { status: 502 }); }) as unknown as typeof fetch;
  try {
    const res = await fetchWithTimeout('http://example.test/z', {}, 1000);
    assert.equal(res.status, 502, 'returns the transient response as-is');
    assert.equal(calls, 1, 'exactly one attempt');
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchWithTimeout stops at maxTotalMs so a retried read cannot exceed the stall gate', async () => {
  let calls = 0;
  const orig = globalThis.fetch;
  // Always transient: without a total budget this would loop retries × backoff.
  globalThis.fetch = (async () => { calls += 1; return new Response('bad gateway', { status: 502 }); }) as unknown as typeof fetch;
  const start = Date.now();
  let threw = false;
  try {
    await fetchWithTimeout('http://example.test/budget', {}, 1000, { retries: 5, retryDelayMs: 200, maxTotalMs: 300 });
  } catch {
    threw = true;
  } finally {
    globalThis.fetch = orig;
  }
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 700, `total time bounded by maxTotalMs (took ${elapsed}ms)`);
  assert.ok(calls <= 4, `attempts bounded by the budget (got ${calls})`);
  assert.ok(threw, 'budget exhaustion fails closed');
});

console.log('✓ fetchWithTimeout bounded retry verified.');

test('fetchWithTimeout honors Retry-After and still respects the total budget', async () => {
  let calls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('rate limited', { status: 429, headers: { 'Retry-After': '5' } });
  }) as unknown as typeof fetch;
  const start = Date.now();
  let threw = false;
  try {
    await fetchWithTimeout('http://example.test/retry-after', {}, 1000, { retries: 3, retryDelayMs: 1, maxTotalMs: 120 });
  } catch {
    threw = true;
  } finally {
    globalThis.fetch = orig;
  }
  const elapsed = Date.now() - start;
  assert.ok(calls >= 1);
  assert.ok(elapsed < 500, `Retry-After is capped by maxTotalMs (took ${elapsed}ms)`);
  assert.ok(threw, 'budget exhaustion fails closed instead of sleeping past the cap');
});
