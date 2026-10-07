import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isWakeBlackout, WAKE_GAP_MS } from '../server/autoTraderExecutor.js';
import { recordCycleTiming, getCycleTimingSnapshot, resetCycleTimingsForTests } from '../server/cycleTimings.js';
import { isLocalFileStoreAllowed } from '../server/credentialStore.js';

// --- Sleep/blackout detection: ordinary jitter must NOT be treated as a sleep ---
assert.equal(isWakeBlackout(null, 1_000_000), false, 'first cycle is never a blackout');
assert.equal(isWakeBlackout(1_000_000, 1_003_000), false, 'normal 3s cadence');
assert.equal(isWakeBlackout(1_000_000, 1_030_000), false, 'small 30s hiccup');
assert.equal(isWakeBlackout(1_000_000, 1_000_000 + WAKE_GAP_MS), false, 'exactly the threshold is not exceeded');
assert.equal(isWakeBlackout(1_000_000, 1_000_000 + WAKE_GAP_MS + 1), true, 'just over the threshold pauses new exposure');
assert.equal(isWakeBlackout(1_000_000, 1_600_000), true, '10-minute sleep/resume');

// --- Local production runtime: the daemon path builds then runs the compiled server ---
const script = fs.readFileSync(path.join(process.cwd(), 'scripts/start-local-prod.sh'), 'utf8');
assert.ok(script.includes('npm run build'), 'local prod start builds first');
assert.ok(script.includes('node dist/server.cjs'), 'local prod start runs the compiled server');
assert.ok(script.includes('NODE_ENV=production'), 'local prod start runs in production mode');

const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
assert.equal(pkg.scripts['start'], 'node dist/server.cjs', 'npm start runs the compiled server');
assert.ok(typeof pkg.scripts['start:local'] === 'string', 'a single local-production start command exists');

// --- Bounded cycle-stage timing diagnostics ---
resetCycleTimingsForTests();
for (let i = 1; i <= 100; i++) {
  recordCycleTiming({ total: i, quotes: i, scan: 0, admissions: 0, exits: 0, persistence: 0 });
}
const snap = getCycleTimingSnapshot();
assert.equal(snap.count, 100);
assert.equal(snap.stages.total.max, 100);
assert.ok(snap.stages.total.p50 >= 40 && snap.stages.total.p50 <= 60, `p50 ~= 50, got ${snap.stages.total.p50}`);
assert.ok(snap.stages.total.p95 >= 90, `p95 near the top, got ${snap.stages.total.p95}`);
assert.ok(snap.stages.total.p95 <= snap.stages.total.max, 'p95 <= max');
for (let i = 0; i < 500; i++) recordCycleTiming({ total: 1 });
assert.equal(getCycleTimingSnapshot().count, 200, 'timing buffer is bounded');

// --- LOCAL_SINGLE_INSTANCE profile: the local credential file is the local durable store ---
{
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, LOCAL: process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE, ALLOW: process.env.ALPACA_ALLOW_LOCAL_FILE };
  process.env.NODE_ENV = 'production';
  delete process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE;
  delete process.env.ALPACA_ALLOW_LOCAL_FILE;
  assert.equal(isLocalFileStoreAllowed(), false, 'production without opt-in disables the local file store');
  process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE = 'true';
  assert.equal(isLocalFileStoreAllowed(), true, 'explicit local single-instance profile allows the local file store');
  process.env.NODE_ENV = 'development';
  delete process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE;
  assert.equal(isLocalFileStoreAllowed(), true, 'development allows the local file store');
  if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedEnv.NODE_ENV;
  if (savedEnv.LOCAL === undefined) delete process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE; else process.env.MARINEDRIVE_LOCAL_SINGLE_INSTANCE = savedEnv.LOCAL;
  if (savedEnv.ALLOW === undefined) delete process.env.ALPACA_ALLOW_LOCAL_FILE; else process.env.ALPACA_ALLOW_LOCAL_FILE = savedEnv.ALLOW;
}

console.log('localRuntime tests passed');
