// scripts/firestore-emulator-isolation.ts
// Authoritative Firestore isolation proof: boots the REAL Firestore emulator with
// this repository's firestore.rules and drives the access matrix over the
// emulator REST API. No @firebase/rules-unit-testing dependency is required —
// the emulator's `Authorization: Bearer <unsigned JWT with sub/user_id>` header
// populates rules auth. A bare UID is rejected by the engine as an invalid JWT.
//
// Requires JDK 21+ (firebase-tools refuses older runtimes) and a free port 8181.
// Usage: npm run test:firestore-emulator

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import net from 'node:net';

const HOST = '127.0.0.1';
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8181);
const BASE = `http://${HOST}:${PORT}/v1/projects/marine-drive-local/databases/(default)/documents`;
const PROJECT = 'marine-drive-local';

function javaMajor(): number {
  const r = spawnSync('java', ['-version'], { encoding: 'utf8' });
  if (r.error) throw new Error('java not found on PATH');
  const m = /version "(\d+)/.exec(`${r.stderr}${r.stdout}`);
  if (!m) throw new Error('could not determine the java version');
  return Number(m[1]);
}

function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect(port, HOST);
      sock.once('connect', () => { sock.destroy(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) reject(new Error(`emulator did not open ${HOST}:${port} in ${timeoutMs}ms`));
        else setTimeout(attempt, 400);
      });
    };
    attempt();
  });
}

type Auth = { name: string; token: string | null };
function authToken(uid: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: uid, user_id: uid, email: `${uid}@example.com` })).toString('base64url');
  return `${header}.${payload}.`;
}
const ANON: Auth = { name: 'anonymous', token: null };
const ALICE: Auth = { name: 'alice', token: authToken('alice-uid') };
const BOB: Auth = { name: 'bob', token: authToken('bob-uid') };

async function allowed(auth: Auth, docPath: string): Promise<boolean> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(`${BASE}/${docPath}`, { headers });
  return res.status === 200;
}

let failures = 0;
function check(label: string, actual: boolean, expected: boolean): void {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? '  ✔' : '  ✘'} ${label}: ${actual ? 'ALLOWED' : 'DENIED'} (expected ${expected ? 'ALLOWED' : 'DENIED'})`);
}

function toRestFields(raw: string): Record<string, unknown> {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    fields[key] = typeof value === 'number' ? { integerValue: String(value) } : { stringValue: String(value) };
  }
  return fields;
}

const major = javaMajor();
if (major < 21) {
  console.error(`JDK 21+ is required by firebase-tools (found JDK ${major}). Install a JDK 21 and re-run.`);
  process.exit(2);
}

console.log('Booting the Firestore emulator with firestore.rules…');
const emulator: ChildProcess = spawn(
  'firebase',
  ['emulators:start', '--only', 'firestore', '--project', PROJECT],
  { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FIREBASE_EMULATOR_HUB: '127.0.0.1:4400' } }
);
let emulatorLog = '';
emulator.stdout?.on('data', (d) => { emulatorLog += String(d); });
emulator.stderr?.on('data', (d) => { emulatorLog += String(d); });

const shutdown = () => { try { emulator.kill('SIGTERM'); } catch { /* already gone */ } };
process.on('exit', shutdown);
process.on('SIGINT', () => { shutdown(); process.exit(130); });

try {
  await waitForPort(PORT, 90_000);
  await new Promise((r) => setTimeout(r, 1500)); // rules deploy completes just after the port opens

  // Seed documents with an Admin request (Admin bypasses rules by design).
  const seed: Array<[string, string]> = [
    ['users/alice-uid/trade_journal/j1', '{"symbol":"AAPL"}'],
    ['users/bob-uid/trade_journal/j1', '{"symbol":"MSFT"}'],
    ['empirical_trade_outcomes/o1', '{"outcome":"x"}'],
    ['quant_trade_journal/j1', '{"journal":"x"}'],
    ['opportunity_replays/r1', '{"replay":"x"}'],
    ['trade_outcomes/t1', '{"outcome":"x"}'],
    ['trade_journal/j1', '{"entry":"x"}']
  ];
  for (const [doc, fields] of seed) {
    const slash = doc.lastIndexOf('/');
    const parent = doc.slice(0, slash);
    const documentId = doc.slice(slash + 1);
    const res = await fetch(`${BASE}/${parent}?documentId=${encodeURIComponent(documentId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ fields: toRestFields(fields) })
    });
    if (res.status >= 300) throw new Error(`seed ${doc} failed: HTTP ${res.status} ${await res.text()}`);
  }

  console.log('\nDEFAULT DENY (unauthenticated client)');
  for (const p of ['users/alice-uid/trade_journal/j1', 'empirical_trade_outcomes/o1', 'quant_trade_journal/j1', 'unmapped_collection/doc']) {
    check(`anonymous read ${p}`, await allowed(ANON, p), false);
  }

  console.log('\nUSER SCOPE (cross-user isolation)');
  check('alice reads her own document', await allowed(ALICE, 'users/alice-uid/trade_journal/j1'), true);
  check('alice reads bob\'s document', await allowed(ALICE, 'users/bob-uid/trade_journal/j1'), false);
  check('bob reads his own document', await allowed(BOB, 'users/bob-uid/trade_journal/j1'), true);
  check('bob reads alice\'s document', await allowed(BOB, 'users/alice-uid/trade_journal/j1'), false);

  console.log('\nSHARED EVIDENCE (server-only)');
  for (const p of ['empirical_trade_outcomes/o1', 'quant_trade_journal/j1', 'opportunity_replays/r1', 'trade_outcomes/t1', 'trade_journal/j1']) {
    check(`alice reads ${p}`, await allowed(ALICE, p), false);
    check(`alice writes ${p}`, await allowed(ALICE, p), false);
  }
} catch (err) {
  failures += 1;
  console.error('\nEmulator isolation run failed:', err instanceof Error ? err.message : err);
  console.error(emulatorLog.slice(-2000));
} finally {
  shutdown();
}

if (failures > 0) {
  console.error(`\nFirestore emulator isolation: ${failures} failed expectation(s).`);
  process.exit(1);
}
console.log('\nFirestore emulator isolation: all expectations hold against the real engine.');
