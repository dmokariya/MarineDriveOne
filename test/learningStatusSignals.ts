// test/learningStatusSignals.ts
// Closure section 3: the LEARNING/BRAIN badge source must be CHEAP, BOUNDED and
// HONEST. These tests assert the cost bound (no pipeline, no report), the shared
// single-poller wiring, and that an unreported or failing signal never renders
// healthy.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
/** Strip comments so an assertion about CODE cannot be satisfied by prose. */
const codeOnly = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const signals = read('server/learningStatusSignals.ts');
const signalsCode = codeOnly('server/learningStatusSignals.ts');
const hook = read('src/hooks/useTerminalStatusSignals.ts');
const hookCode = codeOnly('src/hooks/useTerminalStatusSignals.ts');
const badges = read('src/components/TerminalStatusBadges.tsx');
const nav = read('src/components/WorkspaceNavBar.tsx');
const routes = read('server/routes/learningSyncRoutes.ts');

test('the status source reads only cached/O(1) state and never runs a pipeline', () => {
  assert.ok(signals.includes('getLearningSchedulerStatus'), 'scheduler last-run state');
  assert.ok(signals.includes('getLearningSyncHealth'), 'durable mirror health');
  assert.ok(signals.includes('countOutcomesFromDb'), 'bounded outcome count');
  assert.ok(signals.includes('getCachedBrainHealth'), 'cached brain health');
  // The expensive things must NOT appear in executable code.
  assert.doesNotMatch(signalsCode, /runLearningPipelineOnce|buildLearningPipelineReport|buildCapitalAllocationResearchReport|buildExitLearningResearch|getOutcomesFromDb/,
    'the badge source must not run a pipeline, build a report, or scan the outcome table');
});

test('the endpoint is terminal-auth, read-only and cannot alter trading', () => {
  assert.match(routes, /app\.get\('\/api\/evidence\/status-signals', requireTerminalAuth/, 'terminal auth on the status route');
  assert.match(routes, /res\.json\(getStatusSignals\(\)\)/, 'returns the composed signals');
  assert.doesNotMatch(routes, /status-signals[\s\S]{0,200}app\.post/, 'no write route for status signals');
  // mayAlterTrading:false is an explicit invariant, not an omission.
  assert.ok(signals.includes('mayAlterTrading: false'), 'signals declare mayAlterTrading:false');
});

test('every signal response carries an explicit state and a reason', () => {
  assert.match(signalsCode, /type LearningSignalState = 'HEALTHY' \| 'DEGRADED' \| 'IDLE' \| 'UNKNOWN'/, 'learning states are an explicit union');
  assert.match(signalsCode, /type BrainSignalState = 'HEALTHY' \| 'DEGRADED' \| 'PAUSED' \| 'IDLE' \| 'UNKNOWN'/, 'brain states are an explicit union');
  // A missing signal is IDLE, never a healthy pass.
  assert.match(signals, /The Brain has not evaluated yet/, 'empty Brain is explained, not implied healthy');
  assert.match(signals, /An empty Brain is not a recommendation/, 'empty Brain is not a recommendation');
  assert.match(signals, /This is not an error and not approval/, 'unrun pipeline is not approval');
  // A fabricated zero count is never emitted as a real count.
  assert.match(signalsCode, /let totalOutcomes: number \| null = null/, 'count failure is null, not 0');
});

test('there is exactly ONE shared bounded poller, mounted once', () => {
  assert.match(hookCode, /STATUS_SIGNALS_POLL_MS = 30_000/, 'poll cadence is an explicit bound');
  assert.match(hookCode, /if \(inFlight\) return;/, 'no overlapping requests');
  assert.match(hookCode, /let timer: ReturnType<typeof setInterval> \| null = null/, 'one shared interval');
  assert.match(hookCode, /subscribers = Math\.max\(0, subscribers - 1\)/, 'timer stops when the last subscriber leaves');
  assert.match(hookCode, /document\.hidden\) return;/, 'hidden tabs do not poll');
  assert.match(hookCode, /\/api\/evidence\/status-signals/, 'polls the cheap endpoint');
  // It must not poll the expensive pipeline endpoint.
  assert.doesNotMatch(hookCode, /fetch\([^)]*learning-pipeline/, 'must never fetch the full research report');
  // The poll is mounted once, in the persistent navbar.
  assert.match(nav, /useTerminalStatusSignals\(\)/, 'navbar mounts the shared source');
  assert.equal((nav.match(/useTerminalStatusSignals\(\)/g) || []).length, 1, 'exactly one mount point');
});

test('a failed or unreported signal never renders healthy', () => {
  assert.match(badges, /if \(!state \|\| !summary\)/, 'missing state/summary is handled first');
  assert.match(badges, /tone: failed \? 'bad' : 'unknown'/, 'a failed fetch is bad, not unknown-but-fine');
  assert.match(badges, /if \(state === 'HEALTHY'\) return \{ key, label, value: summary, tone: failed \? 'warn' : 'ok'/, 'a healthy value with a failed refresh warns instead of claiming ok');
  assert.match(badges, /if \(state === 'IDLE'\) return \{ key, label, value: summary, tone: 'idle'/, 'IDLE is not healthy');
  // The badges must not pull their own data.
  assert.doesNotMatch(badges, /fetch\(|setInterval/, 'the badge strip never fetches on its own');
});

// ─── Runtime behavior of the composed signals ────────────────────────────────

test('an idle server reports IDLE learning and NO EVAL brain, never healthy', async () => {
  const { getStatusSignals } = await import('../server/learningStatusSignals.js');
  // Fresh module state: the scheduler has not run and the Brain cache is empty.
  const out = getStatusSignals(Date.now());
  assert.equal(out.ok, true);
  assert.equal(out.mayAlterTrading, false);
  assert.equal(out.learning.mayAlterTrading, false);
  assert.equal(out.brain.mayAlterTrading, false);
  // Neither can be HEALTHY with no evidence of a run.
  assert.notEqual(out.learning.state, 'HEALTHY', 'an unrun pipeline is never HEALTHY');
  assert.notEqual(out.brain.state, 'HEALTHY', 'an unevaluated Brain is never HEALTHY');
  assert.equal(out.brain.state, 'IDLE');
  assert.match(out.brain.summary, /NO EVAL/);
  assert.match(out.learning.summary, /NOT RUNNING/);
  // And the reasons are present, not blank.
  assert.ok(out.learning.detail.length > 10);
  assert.ok(out.brain.detail.length > 10);
});

test('the signals payload is bounded and self-describing', async () => {
  const { getStatusSignals } = await import('../server/learningStatusSignals.js');
  const out = getStatusSignals(1_800_000_000_000);
  // Exactly the documented keys: no unbounded arrays or report payloads.
  assert.deepEqual(Object.keys(out).sort(), ['brain', 'generatedAtMs', 'learning', 'mayAlterTrading', 'ok']);
  assert.equal(out.generatedAtMs, 1_800_000_000_000, 'generatedAtMs is the injected clock, not wall time');
  const json = JSON.stringify(out);
  assert.ok(json.length < 4096, `payload must stay small, got ${json.length} bytes`);
  assert.doesNotMatch(json, /\[\s*\{/, 'no array-of-record payloads');
});
