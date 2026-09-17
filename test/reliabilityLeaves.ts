// test/reliabilityLeaves.ts
// GGMD reliability leaf modules: serverReadiness + toastGrouping (pure).

import assert from 'node:assert/strict';
import { backoffDelayMs, classifyFailure, isRetryableFailure, describeFailureKind } from '../src/utils/serverReadiness.js';
import { reduceToastGrouped, MAX_TOAST_TRAY_WIDTH, MAX_TOAST_GROUP_COUNT } from '../src/utils/toastGrouping.js';

// ---- serverReadiness ----

// backoff is bounded and capped.
const d = backoffDelayMs(1, 400, 4000, 0);
assert.equal(d, 400, 'first attempt uses the base delay');
assert.ok(backoffDelayMs(20, 400, 4000, 0) <= 4000, 'backoff is capped at maxDelayMs');

// classifyFailure: cold start / server errors are SERVER_NOT_READY (retryable).
assert.equal(classifyFailure({ status: 503 }), 'SERVER_NOT_READY');
assert.equal(classifyFailure({ status: 502 }), 'SERVER_NOT_READY');
assert.equal(classifyFailure({ status: 0 }), 'NETWORK');
assert.equal(classifyFailure({ status: 401 }), 'AUTH_FAILED');
assert.equal(classifyFailure({ status: 403 }), 'AUTH_FAILED');
assert.equal(classifyFailure({ body: { errorType: 'TERMINAL_AUTH_NOT_CONFIGURED' }, status: 500 }), 'SERVER_NOT_READY');
assert.equal(classifyFailure({ body: { message: 'session expired' }, status: 400 }), 'INVALID_TOKEN');
assert.equal(classifyFailure({ body: { message: 'broker rejected' }, status: 400 }), 'BROKER_FAILED');
assert.equal(classifyFailure({ error: { name: 'AbortError' } }), 'SERVER_NOT_READY');

// retry safety: only readiness/network are auto-retried.
assert.equal(isRetryableFailure('SERVER_NOT_READY'), true);
assert.equal(isRetryableFailure('NETWORK'), true);
assert.equal(isRetryableFailure('AUTH_FAILED'), false);
assert.equal(isRetryableFailure('INVALID_TOKEN'), false);

// describeFailureKind never leaks secrets/config.
assert.ok(describeFailureKind('AUTH_FAILED').length > 0);
assert.ok(!/password|secret|api_key/i.test(describeFailureKind('AUTH_FAILED') + describeFailureKind('SERVER_NOT_READY')));

// ---- toastGrouping ----

// Distinct toasts append.
const t1 = reduceToastGrouped([], { type: 'INFO', title: 'A', message: 'm1' }, 1000);
assert.equal(t1.length, 1);
assert.equal(t1[0].count, 1);

// Same title+message groups (increments count, no duplicate).
const t2 = reduceToastGrouped(t1, { type: 'INFO', title: 'A', message: 'm1' }, 2000);
assert.equal(t2.length, 1, 'identical toast grouped, not duplicated');
assert.equal(t2[0].count, 2);

// Different message is a separate toast.
const t3 = reduceToastGrouped(t2, { type: 'INFO', title: 'A', message: 'm2' }, 3000);
assert.equal(t3.length, 2);

// Bounded tray width.
let tray: any[] = [];
for (let i = 0; i < 20; i++) tray = reduceToastGrouped(tray, { type: 'INFO', title: `T${i}`, message: `M${i}` }, i);
assert.equal(tray.length, MAX_TOAST_TRAY_WIDTH, 'tray width is bounded');

// Count capped.
let c: any[] = [];
for (let i = 0; i < 200; i++) c = reduceToastGrouped(c, { type: 'INFO', title: 'X', message: 'Y' }, i);
assert.equal(c[0].count, MAX_TOAST_GROUP_COUNT, 'group count is capped');

console.log('reliabilityLeaves: all assertions passed');
