import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOutboxOwnedBy } from '../src/utils/outboxOwnership.js';
test('durable retries never adopt another account or legacy unowned record', () => {
  assert.equal(isOutboxOwnedBy({ ownerUid: 'first' }, 'first'), true);
  assert.equal(isOutboxOwnedBy({ ownerUid: 'first' }, 'second'), false);
  assert.equal(isOutboxOwnedBy({}, 'second'), false);
  assert.equal(isOutboxOwnedBy({ ownerUid: null }, 'second'), false);
  assert.equal(isOutboxOwnedBy({ ownerUid: '' }, ''), false);
});
