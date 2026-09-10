import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createInFlightBasketStore,
  type InFlightBasketRecord
} from '../server/inFlightBasketStore.js';

// GGMD-07: durable in-flight basket journal preserves unresolved exposure
// across restart and retention pressure, dedupes writes, and scopes by account/mode.

function basket(over: Partial<InFlightBasketRecord> = {}): InFlightBasketRecord {
  const t = Date.now();
  return {
    basketId: 'B1',
    accountId: 'acct_a',
    mode: 'SHADOW',
    underlying: 'SPY',
    callLeg: { symbol: 'C', legType: 'CALL', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' },
    putLeg: { symbol: 'P', legType: 'PUT', submittedQuantity: 1, filledQuantity: 0, state: 'SUBMITTED' },
    createdAt: t,
    updatedAt: t,
    resolved: false,
    ...over
  };
}

const dir = mkdtempSync(path.join(tmpdir(), 'inflight-basket-'));

try {
  // 1. Restart survival: write, re-instantiate a fresh store, read back unresolved.
  const s1 = createInFlightBasketStore({ dataDir: dir });
  s1.upsert(basket());
  const s2 = createInFlightBasketStore({ dataDir: dir });
  assert.equal(s2.unresolvedCount(), 1, 'unresolved basket survives a fresh store instance');
  assert.equal(s2.listUnresolved()[0].basketId, 'B1');

  // 2. Duplicate writes are idempotent (one record per basketId).
  s2.upsert(basket());
  assert.equal(s2.unresolvedCount(), 1, 'duplicate upsert does not duplicate');

  // 3. Account/mode scoping.
  s2.upsert(basket({ basketId: 'B2', accountId: 'acct_b' }));
  assert.equal(s2.listUnresolved('acct_a').length, 1, 'account-scoped read isolates records');
  assert.equal(s2.listUnresolved('acct_b').length, 1);
  assert.equal(s2.listUnresolved('acct_a', 'LIVE').length, 0, 'mode-scoped read isolates records');

  // 4. Conflicting exposure guard: unresolved underlying blocks, resolved does not.
  assert.equal(s2.hasUnresolvedForUnderlying('acct_a', 'SHADOW', 'SPY'), true);
  assert.equal(s2.hasUnresolvedForUnderlying('acct_a', 'SHADOW', 'QQQ'), false);
  s2.markResolved('B1', 'reconciled');
  assert.equal(s2.hasUnresolvedForUnderlying('acct_a', 'SHADOW', 'SPY'), false, 'resolved basket no longer blocks');

  // 5. Retention pressure prunes RESOLVED history but never unresolved risk.
  const s3 = createInFlightBasketStore({ dataDir: dir, maxResolved: 3 });
  for (let i = 0; i < 10; i += 1) {
    s3.upsert(basket({ basketId: `R${i}`, underlying: 'QQQ' }));
    s3.markResolved(`R${i}`, 'done');
  }
  s3.upsert(basket({ basketId: 'LIVE_RISK', underlying: 'SPY' })); // stays unresolved
  const reloaded = createInFlightBasketStore({ dataDir: dir, maxResolved: 3 });
  assert.ok(reloaded.resolvedCount() <= 3, 'resolved history is bounded');
  assert.equal(reloaded.listUnresolved().some((r) => r.basketId === 'LIVE_RISK'), true, 'unresolved exposure is never pruned');

  // 6. Unknown state and markUnresolved round-trip.
  const s4 = createInFlightBasketStore({ dataDir: dir });
  s4.upsert(basket({ basketId: 'UNK', callLeg: { symbol: 'C', legType: 'CALL', submittedQuantity: 1, filledQuantity: 0, state: 'UNKNOWN' } }));
  assert.equal(s4.listUnresolved().find((r) => r.basketId === 'UNK')?.callLeg.state, 'UNKNOWN', 'unknown state is preserved, not assumed resolved');
  s4.markResolved('UNK');
  assert.equal(s4.markUnresolved('UNK'), true, 'a resolved record can be reopened as unresolved');
  assert.equal(s4.hasUnresolvedForUnderlying('acct_a', 'SHADOW', 'SPY'), true);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
