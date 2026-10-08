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

console.log('✓ fetchWithTimeout bounded retry verified.');
