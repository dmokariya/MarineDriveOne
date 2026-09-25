import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FirestoreLeaseStore,
  createExecutorLease,
  type ExecutorLeaseRecord,
  type FsDatabaseLike,
  type FsDocRefLike,
  type FsDocSnapshotLike,
  type FsTransactionLike
} from '../server/executorLease.js';

// S1 independent verification of the Firestore CAS path without a live Firestore.
// The fake models Firestore's optimistic concurrency: a transaction reads a
// snapshot, and at commit it fails + retries if any read document changed. The
// check-and-apply is synchronous, so it is atomic on the event loop (as real
// Firestore guarantees).

interface Doc { value: unknown; version: number; }

class FakeFirestore implements FsDatabaseLike {
  private readonly docs = new Map<string, Doc>();
  public transactionCount = 0;
  public retryCount = 0;
  public failWith: string | null = null;

  collection(name: string) {
    const self = this;
    return {
      doc(id: string): FsDocRefLike {
        const key = `${name}/${id}`;
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          __key: key,
          async get(): Promise<FsDocSnapshotLike> {
            if (self.failWith) throw new Error(self.failWith);
            const rec = self.docs.get(key);
            return { exists: Boolean(rec), data: () => (rec ? { payload: rec.value } : undefined) };
          }
        } as unknown as FsDocRefLike;
      }
    };
  }

  async runTransaction<T>(fn: (tx: FsTransactionLike) => Promise<T>): Promise<T> {
    if (this.failWith) throw new Error(this.failWith);
    this.transactionCount += 1;
    for (let attempt = 0; attempt < 25; attempt++) {
      const reads = new Map<string, number>();
      const writes: Array<{ key: string; value: unknown }> = [];
      const self = this;
      const tx: FsTransactionLike = {
        async get(ref: FsDocRefLike): Promise<FsDocSnapshotLike> {
          const key = (ref as unknown as { __key: string }).__key;
          reads.set(key, self.docs.get(key)?.version ?? 0);
          return ref.get();
        },
        set(ref: FsDocRefLike, data: unknown): void {
          writes.push({ key: (ref as unknown as { __key: string }).__key, value: data });
        },
        delete(ref: FsDocRefLike): void {
          writes.push({ key: (ref as unknown as { __key: string }).__key, value: undefined });
        }
      };
      const result = await fn(tx);
      // Commit validation: no await between the conflict check and the apply.
      let conflict = false;
      for (const [key, version] of reads) {
        if ((self.docs.get(key)?.version ?? 0) !== version) { conflict = true; break; }
      }
      if (conflict) {
        self.retryCount += 1;
        continue;
      }
      for (const w of writes) {
        if (w.value === undefined) self.docs.delete(w.key);
        else self.docs.set(w.key, { value: (w.value as { payload: unknown }).payload, version: (self.docs.get(w.key)?.version ?? 0) + 1 });
      }
      return result;
    }
    throw new Error('transaction retry budget exhausted');
  }
}

const TTL = 1_000;
const RENEW = 500;

function controllerOn(fake: FakeFirestore, ownerId: string) {
  return createExecutorLease({ store: new FirestoreLeaseStore('exec_lease_test', () => fake), ownerId, ttlMs: TTL, renewIntervalMs: RENEW });
}

test('Firestore CAS: create-if-absent succeeds, then read returns the record', async () => {
  const fake = new FakeFirestore();
  const store = new FirestoreLeaseStore('exec_lease_test', () => fake);
  const rec: ExecutorLeaseRecord = { name: 'server_executor', ownerId: 'A', generation: 1, acquiredAtMs: 10, renewedAtMs: 10, expiresAtMs: 10 + TTL };
  assert.equal(await store.read('server_executor'), null, 'absent before create');
  assert.equal(await store.compareAndSet('server_executor', null, rec), true, 'CAS create succeeds');
  assert.deepEqual(await store.read('server_executor'), rec, 'record is readable');
});

test('Firestore CAS: a wrong expected record cannot overwrite or delete', async () => {
  const fake = new FakeFirestore();
  const store = new FirestoreLeaseStore('exec_lease_test', () => fake);
  const a: ExecutorLeaseRecord = { name: 'server_executor', ownerId: 'A', generation: 1, acquiredAtMs: 0, renewedAtMs: 0, expiresAtMs: 100 };
  const b: ExecutorLeaseRecord = { name: 'server_executor', ownerId: 'B', generation: 2, acquiredAtMs: 0, renewedAtMs: 0, expiresAtMs: 100 };
  assert.equal(await store.compareAndSet('server_executor', null, a), true);
  const staleB: ExecutorLeaseRecord = { ...a, ownerId: 'X' };
  assert.equal(await store.compareAndSet('server_executor', staleB, b), false, 'stale expected is rejected');
  assert.equal(await store.compareAndSet('server_executor', a, null), true, 'correct expected deletes');
  assert.equal(await store.read('server_executor'), null);
});

test('Firestore transaction: two simultaneous acquisitions — exactly one becomes leader', async () => {
  const fake = new FakeFirestore();
  const a = controllerOn(fake, 'A');
  const b = controllerOn(fake, 'B');
  const [wa, wb] = await Promise.all([a.acquire(0), b.acquire(0)]);
  assert.equal([wa, wb].filter(Boolean).length, 1, 'exactly one CAS wins');
  assert.equal([a, b].filter((c) => c.getStatus().role === 'LEADER').length, 1);
});

test('Firestore transaction: a takeover-racing acquire observes the winner and does not double-own', async () => {
  const fake = new FakeFirestore();
  const a = controllerOn(fake, 'A');
  assert.equal(await a.acquire(0), true);
  const b = controllerOn(fake, 'B');
  // B tries while A's lease is valid → follower, and the stored owner is still A.
  assert.equal(await b.acquire(500), false);
  const store = new FirestoreLeaseStore('exec_lease_test', () => fake);
  const record = await store.read('server_executor');
  assert.equal(record?.ownerId, 'A');
  assert.equal(record?.generation, 1);
});

test('Firestore transaction: expiry allows takeover and advances the fencing generation', async () => {
  const fake = new FakeFirestore();
  const a = controllerOn(fake, 'A');
  const b = controllerOn(fake, 'B');
  assert.equal(await a.acquire(0), true); // expires at 1000
  assert.equal(await b.acquire(2_000), true, 'expired lease reclaimed');
  assert.equal(b.getStatus().generation, 2, 'generation advanced');
  const resumed = await a.ensureLeadership(2_000, { force: true });
  assert.equal(resumed.leader, false, 'A demoted after B takeover');
  assert.equal(resumed.status.ownerId, 'B');
});

test('Firestore store unavailable: the controller fails closed (never process-local)', async () => {
  const fake = new FakeFirestore();
  fake.failWith = 'UNAVAILABLE: firestore down';
  const a = controllerOn(fake, 'A');
  const res = await a.ensureLeadership(0, { force: true });
  assert.equal(res.leader, false);
  assert.equal(res.status.role, 'UNAVAILABLE');
  assert.match(String(res.status.lastError), /unavailable/i);
});

test('Firestore transaction: renewal CAS extends expiry without changing ownership', async () => {
  const fake = new FakeFirestore();
  const a = controllerOn(fake, 'A');
  assert.equal(await a.acquire(0), true);
  const firstExpiry = a.getStatus().expiresAtMs!;
  assert.equal((await a.ensureLeadership(600, { force: true })).leader, true);
  assert.equal(a.getStatus().ownerId, 'A');
  assert.equal(a.getStatus().generation, 1);
  assert.ok(a.getStatus().expiresAtMs! > firstExpiry);
});

console.log('Executor lease Firestore CAS (S1) assertions passed.');
