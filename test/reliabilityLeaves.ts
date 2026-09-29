// test/reliabilityLeaves.ts
// GGMD reliability leaf modules: serverReadiness + toastGrouping (pure).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { backoffDelayMs, classifyFailure, isRetryableFailure, describeFailureKind } from '../src/utils/serverReadiness.js';
import { reduceToastGrouped, MAX_TOAST_TRAY_WIDTH, MAX_TOAST_GROUP_COUNT } from '../src/utils/toastGrouping.js';
import { evaluateLoadBurst, describeLoadReason } from '../src/utils/uiStability.js';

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

// ---- cold-start ordering (GG-MD-BOOT-001) ----

// server.ts: credential hydration must precede Alpaca route registration (routes
// capture the adapter), and the port must open BEFORE the non-critical feed probe
// so a cold start / restart never makes /api/health look like "connection refused".
const serverSource = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const hydrationIdx = serverSource.indexOf('hydrateAlpacaAdapterFromStore(credentialStore)');
const registerAlpacaIdx = serverSource.indexOf('registerAlpacaRoutes(');
const listenIdx = serverSource.indexOf('app.listen(PORT');
const feedProbeIdx = serverSource.indexOf('applyEntitledDataFeed(getAlpacaServerAdapter())');
assert.ok(hydrationIdx > -1 && registerAlpacaIdx > -1, 'server.ts must hydrate then register Alpaca routes');
assert.ok(hydrationIdx < registerAlpacaIdx, 'credential hydration must precede Alpaca route registration');
assert.ok(listenIdx > -1 && feedProbeIdx > -1, 'server.ts must open the port and run the feed probe');
assert.ok(listenIdx < feedProbeIdx, 'app.listen must precede the non-critical feed probe (cold-start health)');
assert.ok(serverSource.includes(".state*.json"), 'Vite watch ignores build state files so tooling writes never full-reload the app');
assert.ok(serverSource.includes("'**/test/**'"), 'Vite watch ignores test files');
assert.ok(serverSource.includes("'**/docs/**'"), 'Vite watch ignores docs');

// Lock screen: must not give up after a hardcoded 3 probes, and must run a real
// bounded retry instead of showing a false failure on a transient restart.
const lockSource = readFileSync(new URL('../src/components/TerminalSecurityLock.tsx', import.meta.url), 'utf8');
assert.ok(!/awaitServerReady\(\s*\{\s*attempts:\s*3\s*\}/.test(lockSource), 'lock screen must not probe with only 3 attempts');
assert.ok(lockSource.includes('awaitServerReady()'), 'lock screen should use the patient default probe');
assert.ok(/MAX_ROUNDS/.test(lockSource), 'lock screen must bound its follow-up retry rounds');

// ---- uiStability: reload-loop (flicker) detection ----

// A single load is never a burst.
assert.equal(evaluateLoadBurst([], 1_000_000).burst, false, 'first load is not a burst');
// Three loads inside the window is a burst.
assert.equal(evaluateLoadBurst([995_000, 998_000], 1_000_000).burst, true, '3 loads in 15s is a burst');
// Loads outside the window are dropped.
const stale = evaluateLoadBurst([1, 2, 3], 1_000_000);
assert.equal(stale.burst, false, 'stale loads do not count');
assert.equal(stale.recent.length, 1, 'only the current load remains');
// The retained window is bounded.
assert.ok(evaluateLoadBurst(Array.from({ length: 50 }, (_, i) => 1_000_000 - i), 1_000_000).recent.length <= 20, 'load history is bounded');
// Load reason distinguishes the self-heal/cache-reset reloads.
assert.equal(describeLoadReason('?_md_heal=123'), 'self-heal-reload');
assert.equal(describeLoadReason('?_md_reset=123'), 'cache-reset-reload');
assert.equal(describeLoadReason('', 'reload'), 'reload');
assert.equal(describeLoadReason('', 'navigate'), 'navigate');

// ---- flicker: poll effect must not depend on an unstable callback prop ----

// AlpacaConnectionHeader polls every 30s. Its effect depended on fetchStatus,
// which depended on the inline onTriggerFeedback from App — so it re-ran (and
// re-fetched) on every App render. It must hold the callback in a ref instead.
const headerSource = readFileSync(new URL('../src/components/AlpacaConnectionHeader.tsx', import.meta.url), 'utf8');
assert.ok(headerSource.includes('onTriggerFeedbackRef.current'), 'header must call the callback through a ref');
assert.ok(!headerSource.includes('onTriggerFeedback?.('), 'header must not call the unstable onTriggerFeedback prop directly');

// The active-book label must be paper-aware in BOTH surfaces (no contradiction).
const navSource = readFileSync(new URL('../src/components/WorkspaceNavBar.tsx', import.meta.url), 'utf8');
assert.ok(navSource.includes('brokerIsPaper'), 'WorkspaceNavBar must distinguish a paper account');

console.log('reliabilityLeaves: all assertions passed');
