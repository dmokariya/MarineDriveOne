// Auto-generates state.json (compact snapshot) + state-files.json (per-file line map).
// Generated, not hand-maintained. Existing docs remain the source of truth.
// Uses only node builtins (fs, child_process, os, path). Never alters trading logic.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const STATE_PATH = path.join(ROOT, 'state.json');
const FILES_PATH = path.join(ROOT, 'state-files.json');
const RUNNER_PATH = path.join(ROOT, 'scripts', 'run-tests.mjs');
const LEDGER_PATH = path.join(ROOT, 'PROJECT_LEDGER.md');
const COUNT_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const MAX_RECENT_CHANGES = 20;

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const m = arg.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function walkCodeFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'build') continue;
      walkCodeFiles(full, out);
    } else if (COUNT_EXTS.has(path.extname(entry))) {
      out.push(full);
    }
  }
  return out;
}

function countLines(file) {
  const text = readFileSync(file, 'utf8');
  if (!text) return 0;
  return text.split('\n').length;
}

function summarizeDir(relDir) {
  const files = walkCodeFiles(path.join(ROOT, relDir));
  let lines = 0;
  const fingerprints = {};
  for (const full of files) {
    const n = countLines(full);
    lines += n;
    fingerprints[path.relative(ROOT, full)] = n;
  }
  return { files: files.length, lines, fingerprints };
}

function countRunnerSuites() {
  try {
    const text = readFileSync(RUNNER_PATH, 'utf8');
    const matches = text.match(/"test\/[^"]+\.ts"/g);
    return matches ? matches.length : 0;
  } catch {
    return 0;
  }
}

function readGitHash() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function extractNextAction() {
  try {
    const text = readFileSync(LEDGER_PATH, 'utf8');
    const m = text.match(/^\s*\*\*NEXT\*\*:\s*(.+)$/m);
    if (m) return `${m[1].trim()}`;
  } catch {}
  return null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let prev = {};
  try {
    if (existsSync(STATE_PATH)) prev = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
  } catch {
    prev = {};
  }
  let prevPrints = {};
  try {
    if (existsSync(FILES_PATH)) prevPrints = JSON.parse(readFileSync(FILES_PATH, 'utf8')).fileFingerprints || {};
  } catch {
    prevPrints = {};
  }
  if (Object.keys(prevPrints).length === 0 && prev.fileFingerprints) prevPrints = prev.fileFingerprints;

  const src = summarizeDir('src');
  const server = summarizeDir('server');
  const test = summarizeDir('test');
  const fingerprints = { ...src.fingerprints, ...server.fingerprints, ...test.fingerprints };

  const recentChanges = [];
  for (const [file, lines] of Object.entries(fingerprints)) {
    if (!(file in prevPrints)) recentChanges.push(`${file} (new, ${lines} lines)`);
    else if (prevPrints[file] !== lines) recentChanges.push(`${file} (${prevPrints[file]}→${lines} lines)`);
  }
  for (const file of Object.keys(prevPrints)) {
    if (!(file in fingerprints)) recentChanges.push(`${file} (removed)`);
  }

  const totalSuites = countRunnerSuites();
  const passed = args.passed !== undefined ? Number(args.passed) : (prev.testPassing ?? 0);
  const failed = args.failed !== undefined ? Number(args.failed) : 0;

  const state = {
    version: 1,
    lastCommit: readGitHash(),
    updatedAt: new Date().toISOString(),
    buildStatus: args.build || prev.buildStatus || 'unknown',
    lintStatus: args.lint || prev.lintStatus || 'unknown',
    testSuites: args.total !== undefined ? Number(args.total) : (totalSuites || prev.testSuites || 0),
    testPassing: passed,
    testFailing: failed,
    totalSourceFiles: src.files + server.files + test.files,
    totalLinesSrc: src.lines,
    totalLinesServer: server.lines,
    totalLinesTest: test.lines,
    nextAction: args.next || extractNextAction() || prev.nextAction || 'See PROJECT_LEDGER.md NEXT item',
    inProgress: prev.inProgress || [],
    blockedOn: prev.blockedOn || [],
    recentChanges: recentChanges.slice(0, MAX_RECENT_CHANGES),
    freeTierGuard: { maxShadowPositions: 100, maxLivePositions: 5, currentState: 'shadow-only' }
  };

  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
  writeFileSync(FILES_PATH, JSON.stringify({ fileFingerprints: fingerprints }, null, 2) + '\n');
  console.log(
    `[ai-state] Updated state.json (commit ${state.lastCommit}, ` +
    `${state.totalSourceFiles} files, src ${state.totalLinesSrc} + server ${state.totalLinesServer} + test ${state.totalLinesTest} lines, ` +
    `suites ${state.testPassing}/${state.testSuites}, ${recentChanges.length} changed files)`
  );
}

main();
