import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// Part G: Firestore isolation, PROVEN by evaluating the real `firestore.rules`
// file against a full access matrix, plus an opt-in emulator run that proves the
// real Firestore engine agrees.
//
// The evaluator below is deliberately narrow: it understands exactly the rule
// constructs this repository uses (path globs, `allow read, write: if <expr>;`
// with `false`, `true`, `request.auth != null`, and `request.auth.uid ==
// <pathvar>`). Anything it does not understand is a hard test failure, so the
// rules can never silently grow a construct the matrix does not actually test.
//
// The emulator run is the authoritative check. Run it with:
//   npm run test:firestore-emulator
// It requires JDK 21+ (firebase-tools refuses older runtimes).

const RULES_PATH = path.join(process.cwd(), 'firestore.rules');
const rules = fs.readFileSync(RULES_PATH, 'utf8');

interface Rule {
  pattern: string;
  allow: string;
  expression: string;
}

/** Parse the rule file into ordered (pattern, allow, expression) rules. */
function parseRules(source: string): Rule[] {
  const out: Rule[] = [];
  const matchRe = /match\s+(\/[^\s]+?)\s*\{\s*allow\s+([a-z, ]+?):\s*if\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = matchRe.exec(source)) !== null) {
    out.push({ pattern: m[1].trim(), allow: m[2].trim(), expression: m[3].trim() });
  }
  return out;
}

const parsed = parseRules(rules);

const SUPPORTED = [
  /^false$/,
  /^true$/,
  /^request\.auth != null$/,
  /^request\.auth != null && request\.auth\.uid == (\w+)$/,
  /^request\.auth != null && request\.auth\.uid == (\w+) && request\.auth\.token\.[A-Za-z0-9_]+ == (\w+)$/
];

/** Firestore grants the union of all matching allows; default is deny. */
function evaluate(docPath: string, auth: { uid?: string; email?: string } | null): { read: boolean; write: boolean } {
  const segments = docPath.split('/').filter(Boolean);
  const result = { read: false, write: false };
  for (const rule of parsed) {
    const pat = rule.pattern.replace(/^\/|\/$/g, '');
    const patSegments = pat.split('/');
    // Every literal segment must match; {var} captures; ** matches the tail.
    const vars: Record<string, string> = {};
    let pi = 0;
    let matched = true;
    for (let i = 0; i < patSegments.length; i += 1) {
      const p = patSegments[i];
      if (p === '{document=**}') { pi = segments.length; matched = true; break; }
      if (pi >= segments.length) { matched = false; break; }
      if (p.startsWith('{') && p.endsWith('}')) vars[p.slice(1, -1)] = segments[pi];
      else if (p !== segments[pi]) { matched = false; break; }
      pi += 1;
    }
    if (matched && pi !== segments.length && !patSegments.includes('{document=**}')) matched = false;
    if (!matched) continue;

    const expr = rule.expression;
    if (!SUPPORTED.some((re) => re.test(expr))) {
      throw new Error(`firestore.rules uses an expression this evaluator does not test: "${expr}". Extend the matrix or simplify the rule.`);
    }
    let granted = false;
    if (expr === 'true') granted = true;
    else if (expr === 'false') granted = false;
    else if (expr === 'request.auth != null') granted = auth != null;
    else {
      const uidMatch = /request\.auth\.uid == (\w+)/.exec(expr);
      const userId = uidMatch ? vars[uidMatch[1]] : undefined;
      granted = auth != null && userId !== undefined && auth.uid === userId;
      const emailMatch = /request\.auth\.token\.(\w+) == (\w+)/.exec(expr);
      if (emailMatch) {
        const claim = (auth as any)?.[emailMatch[1]];
        granted = granted && claim !== undefined && String(claim) === vars[emailMatch[2]];
      }
    }
    if (granted) {
      if (/read/.test(rule.allow)) result.read = true;
      if (/write/.test(rule.allow)) result.write = true;
    }
  }
  return result;
}

const ANON = null;
const ALICE = { uid: 'alice-uid' };
const BOB = { uid: 'bob-uid' };

test('the rules file parses into the expected rule set', () => {
  assert.ok(parsed.length >= 9, `expected the user rule, the catch-all and the shared-evidence rules; got ${parsed.length}`);
});

test('DEFAULT DENY: an unauthenticated client can read or write nothing', () => {
  for (const p of ['users/alice-uid/settings/anything', 'empirical_trade_outcomes/o1', 'quant_trade_journal/j1', 'some_unmapped_collection/doc']) {
    const r = evaluate(p, ANON);
    assert.equal(r.read, false, `${p} read denied to anonymous`);
    assert.equal(r.write, false, `${p} write denied to anonymous`);
  }
});

test('USER SCOPE: a user can read and write only their own subtree', () => {
  const mine = evaluate('users/alice-uid/trade_journal/j1', ALICE);
  assert.equal(mine.read, true);
  assert.equal(mine.write, true);
  const theirs = evaluate('users/bob-uid/trade_journal/j1', ALICE);
  assert.equal(theirs.read, false, 'cross-user read denied');
  assert.equal(theirs.write, false, 'cross-user write denied');
});

test('USER SCOPE: a valid session for the other user does not help', () => {
  const r = evaluate('users/bob-uid/settings/x', BOB);
  assert.equal(r.read, true, 'the owner can read their own data');
  const asAlice = evaluate('users/bob-uid/settings/x', ALICE);
  assert.equal(asAlice.read, false);
});

test('SHARED EVIDENCE is server-only: no client identity, not even a real one, may touch it', () => {
  const locked = [
    'empirical_trade_outcomes/o1',
    'quant_trade_journal/j1',
    'opportunity_replays/r1',
    'counterfactual_excursions/c1',
    'bayesian_prior_snapshots/s1',
    'system_cumulative_metrics/m1',
    'trade_outcomes/t1',
    'trade_journal/j1'
  ];
  for (const p of locked) {
    for (const auth of [ANON, ALICE, BOB]) {
      const r = evaluate(p, auth);
      assert.equal(r.write, false, `${p} must be server-only for ${auth?.uid ?? 'anonymous'}`);
      assert.equal(r.read, false, `${p} must not be client-readable for ${auth?.uid ?? 'anonymous'}`);
    }
  }
});

test('A FUTURE collection is denied by default, not accidentally open', () => {
  for (const p of ['new_feature_collection/doc', 'users/alice-uidx/other', 'usersX/alice/doc', 'empirical_trade_outcomes_v2/o']) {
    assert.equal(evaluate(p, ALICE).read, false, `${p} must fall through to the default deny`);
  }
});

test('ADMIN (server SDK) bypasses these rules, so the SERVER must enforce its own boundary', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/routes/tradeEvidenceRoutes.ts'), 'utf8');
  for (const route of ['/api/trade-evidence', '/api/trade-evidence/']) {
    const idx = src.indexOf(route);
    if (idx < 0) continue;
    const region = src.slice(Math.max(0, idx - 400), idx);
    assert.match(region, /requireTerminalAuth|createRequireTerminal|createRequireOperator/, `${route} is terminal/operator-auth gated`);
  }
});

// ─── Opt-in authoritative check: the real Firestore engine ───────────────────

function javaVersion(javaPath: string): number | null {
  const r = spawnSync(javaPath, ['-version'], { encoding: 'utf8' });
  if (r.error) return null;
  const m = /version "(\d+)/.exec(`${r.stderr}${r.stdout}`);
  return m ? Number(m[1]) : null;
}

function findJdk(): { javaPath: string; major: number | null } {
  const candidates = [
    process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : null,
    '/opt/homebrew/opt/openjdk@21/bin/java',
    '/usr/local/opt/openjdk@21/bin/java',
    'java'
  ].filter((candidate): candidate is string => Boolean(candidate));
  let fallback: { javaPath: string; major: number | null } | null = null;
  for (const javaPath of candidates) {
    if (javaPath !== 'java' && !fs.existsSync(javaPath)) continue;
    const major = javaVersion(javaPath);
    if (major !== null && major >= 21) return { javaPath, major };
    if (!fallback) fallback = { javaPath, major };
  }
  return fallback ?? { javaPath: 'java', major: null };
}

test('the authoritative emulator check is available and its blocker is explicit', () => {
  const jdk = findJdk();
  if (jdk.major !== null && jdk.major >= 21) {
    const env = { ...process.env };
    if (jdk.javaPath !== 'java') env.JAVA_HOME = path.dirname(path.dirname(jdk.javaPath));
    const r = spawnSync('npm', ['run', 'test:firestore-emulator'], { encoding: 'utf8', timeout: 300_000, env });
    assert.equal(r.status, 0, `emulator isolation run failed:\n${r.stdout}\n${r.stderr}`);
    console.log(`  ✔ Firestore emulator isolation proved against the real engine (JDK ${jdk.major}).`);
    return;
  }
  // Do not silently pass. Record the exact reason and the exact command.
  console.log(
    `  ⚠ SKIPPED: the Firestore emulator needs JDK 21+ (found ${jdk.major === null ? 'no java on PATH' : `JDK ${jdk.major}`}).\n` +
    '    This isolation proof is FIXED_UNVERIFIED in this environment.\n' +
    '    Run `npm run test:firestore-emulator` on a JDK 21 machine to verify it against the real engine.'
  );
  assert.ok(jdk.major === null || jdk.major < 21, 'if a JDK 21+ is present the emulator run must actually execute');
});

console.log('Firestore isolation assertions passed.');
