import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveDayOneResetTargets } from '../server/riskResetTargets.js';

test('Day-1 reset defaults to operator + server-owned executor', () => {
  const r = resolveDayOneResetTargets('operator-1', undefined, 'default_user');
  assert.equal(r.scope, 'both');
  assert.deepEqual(r.targets, ['operator-1', 'default_user']);
});

test('Day-1 reset can be scoped explicitly and dedupes', () => {
  assert.deepEqual(resolveDayOneResetTargets('op', 'operator', 'default_user').targets, ['op']);
  assert.deepEqual(resolveDayOneResetTargets('op', 'server', 'default_user').targets, ['default_user']);
  assert.deepEqual(resolveDayOneResetTargets('default_user', 'both', 'default_user').targets, ['default_user']);
  assert.equal(resolveDayOneResetTargets('op', 'bogus', 'default_user').scope, 'both');
});
