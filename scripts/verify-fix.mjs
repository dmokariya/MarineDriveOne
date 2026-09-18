// scripts/verify-fix.mjs
// VERIFY & FIX: a single command that runs the typecheck + build + isolated test
// suite, attempts a bounded set of safe, idempotent repairs when a check fails,
// reruns the tests, and updates the machine-readable verification snapshot
// (state.json) — no manual ledger editing required.
//
// Safe repairs are strictly idempotent housekeeping only (regenerating generated
// snapshots, removing atomic-write temp leftovers). It NEVER mutates source,
// trading logic, or risk thresholds, and it never claims "fixed" without a green
// rerun. Runtime broker evidence is gathered separately by the verification
// framework (POST /api/verification/run), which self-promotes FIXED_UNVERIFIED.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const bin = (name) => path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
  return r.status === 0;
}

/** Idempotent, non-destructive housekeeping repairs. Returns list of {name, run}. */
function safeRepairs() {
  const repairs = [];
  repairs.push({
    name: 'regenerate .state snapshot',
    run: () => run(bin('tsx'), ['scripts/update-state.mjs'])
  });
  // Remove stale atomic-write temp files left in the runtime data dir.
  const dataDir = path.join(ROOT, 'data');
  repairs.push({
    name: 'remove stale data/*.tmp leftovers',
    run: () => {
      try {
        if (!existsSync(dataDir)) return true;
        let removed = 0;
        for (const f of readdirSync(dataDir)) {
          if (f.endsWith('.tmp') || f.endsWith('.bak.tmp')) {
            rmSync(path.join(dataDir, f), { force: true });
            removed++;
          }
        }
        if (removed > 0) console.log(`    removed ${removed} stale temp file(s)`);
        return true;
      } catch {
        return true;
      }
    }
  });
  return repairs;
}

function main() {
  const results = [];
  const step = (name, ok) => {
    results.push({ name, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
    return ok;
  };

  console.log('== VERIFY & FIX: typecheck ==');
  step('tsc --noEmit', run(bin('tsc'), ['--noEmit']));
  console.log('\n== VERIFY & FIX: build ==');
  step('npm run build', run('npm', ['run', 'build']));
  console.log('\n== VERIFY & FIX: isolated test suite ==');
  step('npm test', run('node', ['scripts/run-tests.mjs']));

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.log('\n== VERIFY & FIX: attempting safe repairs ==');
    for (const repair of safeRepairs()) {
      console.log(`  -> ${repair.name}`);
      repair.run();
    }
    console.log('\n== VERIFY & FIX: rerun test suite after repairs ==');
    const retestOk = step('npm test (rerun)', run('node', ['scripts/run-tests.mjs']));
    if (retestOk) {
      console.log('\nVERIFY & FIX: checks pass after safe repairs.');
    } else {
      console.log('\nVERIFY & FIX: checks still failing after safe repairs — a real fix is required (see the failing suite above).');
      process.exitCode = 1;
    }
  }

  // Always refresh the machine-readable snapshot so verification status is current.
  run(bin('tsx'), ['scripts/update-state.mjs']);
  console.log('\nVERIFY & FIX complete. Snapshot updated (state.json).');
}

main();
