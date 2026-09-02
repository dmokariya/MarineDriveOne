/**
 * Rate limiter (GG-FB-05 / security batch) — bounded in-memory sliding-window
 * limiter for read-only research/observability endpoints.
 *
 * Proves:
 *  1. Requests under the limit pass through (next called).
 *  2. Exceeding the limit returns 429 with Retry-After before the window resets.
 *  3. After the window expires, the client is allowed again.
 *  4. Distinct client IPs are tracked independently.
 *  5. The internal store stays bounded (maxStoreSize) by evicting oldest
 *     entries even when many distinct keys arrive (free-tier memory bound).
 *
 * Research-only / security; never touches trading, execution, ranking, or learning.
 */
import assert from 'node:assert/strict';
import { createRateLimiter, clearRateLimitStores, getStoreSize, researchRateLimiter, observabilityRateLimiter } from '../server/utils/rateLimiter';

interface MockReqRes {
  req: any;
  res: any;
}

function makeRequest(ip: string, headers: Record<string, string> = {}): MockReqRes {
  const res: any = {
    _status: 200,
    _headers: {} as Record<string, string>,
    _body: null,
    status(code: number) { this._status = code; return this; },
    set(keyOrObj: string | Record<string, string>, value?: string) {
      if (typeof keyOrObj === 'string') {
        this._headers[keyOrObj] = String(value);
      } else {
        Object.assign(this._headers, keyOrObj);
      }
      return this;
    },
    json(body: any) { this._body = body; return this; }
  };
  const req: any = { ip, headers };
  return { req, res };
}

function runHandler(limiter: any, ip: string, headers: Record<string, string> = {}): MockReqRes & { nextCalled: boolean } {
  const m = makeRequest(ip, headers);
  let nextCalled = false;
  limiter(m.req, m.res, () => { nextCalled = true; });
  return { ...m, nextCalled };
}

// --- 1. Under-limit requests pass through ---
clearRateLimitStores();
const limiter = researchRateLimiter;
const first = runHandler(limiter, '10.0.0.1');
assert.equal(first.nextCalled, true, 'first request should pass through');
assert.equal(first.res._status, 200);

const obsLimiter = observabilityRateLimiter;
const obsFirst = runHandler(obsLimiter, '10.0.0.1');
assert.equal(obsFirst.nextCalled, true, 'observability request should pass through');
assert.equal(obsFirst.res._status, 200);

// --- 2. Exceeding the limit returns 429 ---
clearRateLimitStores();
// Build a limiter with a small window & limit to keep the test fast and deterministic.
const small = createRateLimiter({ windowMs: 5000, maxRequests: 3, keyPrefix: 'test' });
for (let i = 0; i < 3; i++) {
  const ok = runHandler(small, '10.0.0.2');
  assert.equal(ok.nextCalled, true, `request ${i + 1} should pass`);
}
const blocked = runHandler(small, '10.0.0.2');
assert.equal(blocked.nextCalled, false, '4th request should be blocked');
assert.equal(blocked.res._status, 429, 'blocked request should be 429');
assert.ok(blocked.res._headers['Retry-After'], 'should send Retry-After header');
assert.equal(Number(blocked.res._headers['X-RateLimit-Remaining']), 0, 'remaining should be 0');

// --- 3. After window expires, client allowed again ---
clearRateLimitStores();
const expired = createRateLimiter({ windowMs: 10, maxRequests: 2, keyPrefix: 'test2' });
runHandler(expired, '10.0.0.3');
runHandler(expired, '10.0.0.3');
assert.equal(runHandler(expired, '10.0.0.3').nextCalled, false, 'should block within window');
// Wait for the tiny window to elapse.
await new Promise((r) => setTimeout(r, 40));
assert.equal(runHandler(expired, '10.0.0.3').nextCalled, true, 'should pass after window reset');

// --- 4. Distinct clients tracked independently ---
clearRateLimitStores();
const multi = createRateLimiter({ windowMs: 5000, maxRequests: 2, keyPrefix: 'test3' });
runHandler(multi, '10.0.0.10');
runHandler(multi, '10.0.0.10');
assert.equal(runHandler(multi, '10.0.0.10').nextCalled, false, 'client A blocked');
assert.equal(runHandler(multi, '10.0.0.11').nextCalled, true, 'client B unaffected');
runHandler(multi, '10.0.0.11');
assert.equal(runHandler(multi, '10.0.0.11').nextCalled, false, 'client B blocked after its own 2');

// --- 5. Store stays bounded (eviction of oldest entries) ---
clearRateLimitStores();
const bounded = createRateLimiter({ windowMs: 60_000, maxRequests: 100, keyPrefix: 'test4', maxStoreSize: 5 });
for (let i = 0; i < 50; i++) {
  const ip = `10.1.${Math.floor(i / 250)}.${i % 250}`;
  runHandler(bounded, ip);
}
// The store must never exceed the configured bound even with 50 distinct clients
// in the window, because eviction prunes oldest-window entries (free-tier memory cap).
assert.ok(
  getStoreSize('test4') <= 5,
  `store should be bounded to maxStoreSize (got ${getStoreSize('test4')})`
);
// And eviction must not break serving for a brand-new client.
assert.equal(runHandler(bounded, '99.9.9.9').nextCalled, true, 'new client after churn still served');
console.log('Rate limiter (GG-FB-05) bounded store + 429 behaviour: assertions passed.');
