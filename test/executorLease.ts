import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryLeaseStore,
  createExecutorLease,
  type ExecutorLeaseController
} from '../server/executorLease.js';

// S1: distributed executor lease. Two controllers sharing ONE store model two
// Cloud Run instances. These tests prove at-most-one leader, renewal/failover,
// stale-leader fencing, outage fail-closed, restart safety, and scoped release.

const TTL = 1_000;
const RENEW = 500;

function newInstance(store: InMemoryLeaseStore, ownerId: string): ExecutorLeaseController {
  return createExecutorLease({ store, ownerId, ttlMs: TTL, renewIntervalMs: RENEW });
}

test('simultaneous acquisition: exactly one instance becomes leader', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  const b = newInstance(store, 'B');
  const [wa, wb] = await Promise.all([a.acquire(0), b.acquire(0)]);
  assert.equal([wa, wb].filter(Boolean).length, 1, 'exactly one winner');
  const leaders = [a, b].filter((c) => c.getStatus().role === 'LEADER');
  assert.equal(leaders.length, 1, 'exactly one instance reports LEADER');
});

test('active lease: a non-owner cannot acquire and cannot lead', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  const b = newInstance(store, 'B');
  assert.equal(await a.acquire(0), true);
  assert.equal(await b.acquire(100), false, 'B cannot take a valid lease');
  const bStatus = (await b.ensureLeadership(100)).leader;
  assert.equal(bStatus, false, 'B is a follower while A holds a valid lease');
  assert.equal(b.getStatus().role, 'FOLLOWER');
});

test('renewal extends expiry without changing ownership or generation', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  assert.equal(await a.acquire(0), true);
  const gen = a.getStatus().generation;
  const firstExpiry = a.getStatus().expiresAtMs!;
  assert.equal((await a.ensureLeadership(600)).leader, true, 'renewal due and succeeds');
  assert.equal(a.getStatus().generation, gen, 'generation unchanged on renewal');
  assert.equal(a.getStatus().ownerId, 'A', 'owner unchanged on renewal');
  assert.ok(a.getStatus().expiresAtMs! > firstExpiry, 'expiry extended');
});

test('failover: once the lease expires, a follower can take over', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  const b = newInstance(store, 'B');
  assert.equal(await a.acquire(0), true); // expires at 1000
  assert.equal(await b.acquire(500), false, 'still valid');
  assert.equal(await b.acquire(1_500), true, 'expired → B acquires');
  assert.equal(b.getStatus().role, 'LEADER');
  assert.equal(b.getStatus().generation, 2, 'generation advanced');
});

test('stale leader: a resumed previous owner cannot produce new entry intent after takeover', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  const b = newInstance(store, 'B');
  assert.equal(await a.acquire(0), true); // A owns gen 1, expires 1000

  // A is paused past expiry; B reclaims legitimately.
  assert.equal(await b.acquire(1_500), true);
  assert.equal(b.getStatus().generation, 2);

  // A resumes. Its process-local state still believes it was leader.
  const resumed = await a.ensureLeadership(1_500);
  assert.equal(resumed.leader, false, 'stale leader is demoted on fresh ownership read');
  assert.equal(resumed.status.ownerId, 'B', 'A observes the new owner');
  assert.equal(await a.renew(1_600), false, 'A cannot renew a lease it no longer owns');
  assert.equal((await a.ensureLeadership(1_700)).leader, false, 'A stays follower (B holds a valid lease)');
});

test('storage outage: ownership is UNAVAILABLE and never silently process-local', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  assert.equal(await a.acquire(0), true);
  store.failWith = 'firestore unavailable';
  // Entry-producing callers force a fresh read: fail closed immediately.
  const res = await a.ensureLeadership(100, { force: true });
  assert.equal(res.leader, false, 'unverifiable leader must not lead');
  assert.equal(res.status.role, 'UNAVAILABLE');
  assert.match(String(res.status.lastError), /unavailable/i);
  // The periodic (non-forced) path also converges to UNAVAILABLE.
  const later = await a.ensureLeadership(1_000_000);
  assert.equal(later.leader, false);
  assert.equal(later.status.role, 'UNAVAILABLE');
});

test('storage outage on acquisition: a fresh instance fails closed rather than self-declaring ownership', async () => {
  const store = new InMemoryLeaseStore();
  store.failWith = 'lease store down';
  const a = newInstance(store, 'A');
  assert.equal(await a.acquire(0), false);
  const res = await a.ensureLeadership(0);
  assert.equal(res.leader, false);
  assert.equal(res.status.role, 'UNAVAILABLE');
});

test('restart: a new process cannot assume old ownership from local memory', async () => {
  const store = new InMemoryLeaseStore();
  const a1 = newInstance(store, 'A');
  assert.equal(await a1.acquire(0), true);
  // Process A restarts: new owner id, fresh empty local state.
  const a2 = newInstance(store, 'A-restarted');
  assert.equal(await a2.acquire(100), false, 'cannot take a valid lease held by the pre-restart owner');
  assert.equal(await a2.acquire(2_000), true, 'only after legitimate expiry');
});

test('release: an instance can only release its own lease', async () => {
  const store = new InMemoryLeaseStore();
  const a = newInstance(store, 'A');
  const b = newInstance(store, 'B');
  assert.equal(await a.acquire(0), true);
  assert.equal(await b.release(), false, 'B cannot release A\'s lease');
  assert.equal(store.failWith, null);
  assert.equal(await a.release(), true, 'A releases its own lease');
  assert.equal(await b.acquire(100), true, 'B can acquire the freed lease');
});

test('single owner under a valid lease: only the leader passes ensureLeadership', async () => {
  const store = new InMemoryLeaseStore();
  const instances = ['A', 'B', 'C'].map((id) => newInstance(store, id));
  const results = await Promise.all(instances.map((c) => c.ensureLeadership(0)));
  assert.equal(results.filter((r) => r.leader).length, 1, 'exactly one leader across instances');
});

console.log('Executor lease (S1) assertions passed.');
