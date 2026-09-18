// test/fetchWithTimeout.ts
// Bounded server fetch: a hung upstream must reject promptly instead of wedging
// a caller (e.g. the 3s server AutoTrader executor loop) for undici's default
// multi-minute socket timeout. No real network: the global fetch is stubbed.

import assert from 'node:assert/strict';
import { fetchWithTimeout, DEFAULT_FETCH_TIMEOUT_MS } from '../server/utils/fetchWithTimeout.js';

assert.equal(DEFAULT_FETCH_TIMEOUT_MS, 10_000, 'default bound is below the 15s stall gate');

const originalFetch = globalThis.fetch;

// 1. Success passes through and carries an AbortSignal.
let sawSignal: AbortSignal | undefined;
globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  sawSignal = init?.signal ?? undefined;
  return new Response('ok', { status: 200 });
}) as typeof fetch;

const res = await fetchWithTimeout('https://example.test/ok', {});
assert.equal(res.status, 200);
assert.ok(sawSignal instanceof AbortSignal, 'passes an AbortSignal to fetch');

// 2. A hung upstream is aborted at the bound, not left to undici's default.
globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal as AbortSignal;
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  })) as typeof fetch;

const started = Date.now();
let threw = false;
try {
  await fetchWithTimeout('https://example.test/hang', {}, 60);
} catch (err) {
  threw = true;
  assert.equal((err as { name?: string }).name, 'AbortError');
}
assert.ok(threw, 'hung fetch rejects');
assert.ok(Date.now() - started < 2_000, 'rejected promptly, not the undici default');

globalThis.fetch = originalFetch;
console.log('fetchWithTimeout tests passed.');
