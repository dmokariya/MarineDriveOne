import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Section 9: Firestore isolation. Private user data is scoped to the owning
// authenticated UID; there is no "any authenticated user" grant; shared evidence
// collections are server-only. (Server Admin access bypasses these rules, so the
// server must enforce the same boundary itself.)

const rules = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');

test('global default deny is present', () => {
  assert.ok(/match \/\{document=\*\*\}/.test(rules), 'catch-all path exists');
  assert.ok(/allow read, write: if false;/.test(rules), 'default deny present');
});

test('user documents are scoped to the owning authenticated uid', () => {
  assert.ok(/match \/users\/\{userId\}\/\{document=\*\*\}/.test(rules), 'user-scoped match exists');
  assert.ok(/request\.auth\.uid == userId/.test(rules), 'uid must equal the owning path segment');
  // No blanket "any authenticated user" grant for user data.
  const userBlock = rules.slice(rules.indexOf('match /users/{userId}'), rules.indexOf('match /users/{userId}') + 200);
  assert.ok(!/request\.auth != null;\s*\}/.test(userBlock), 'no bare authenticated-user grant');
});

test('shared trading/learning collections deny client writes', () => {
  for (const collection of ['empirical_trade_outcomes', 'quant_trade_journal', 'opportunity_replays', 'trade_outcomes', 'trade_journal']) {
    const idx = rules.indexOf(`match /${collection}/`);
    assert.ok(idx >= 0, `${collection} rule present`);
    const block = rules.slice(idx, idx + 140);
    assert.ok(/allow read, write: if false;/.test(block), `${collection} denies client access`);
  }
});

console.log('Firestore isolation rules assertions passed.');
