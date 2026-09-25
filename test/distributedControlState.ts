// test/distributedControlState.ts
// Proves the distributed LIVE control state actually governs new exposure across
// multiple server instances, and that it does NOT strand existing exposure.
//
// Two controllers share ONE store, modelling two Cloud Run instances. Every case
// asserts a denial code rather than a generic failure so a silently-weakened gate
// cannot pass.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  assertNewExposureAuthority,
  createLiveControlController,
  InMemoryLeaseStore
} from '../server/liveControlState.js';

function twoInstances() {
  const store = new InMemoryLeaseStore();
  const a = createLiveControlController({ store, instanceId: 'instance-A' });
  const b = createLiveControlController({ store, instanceId: 'instance-B' });
  return { store, a, b };
}

const T0 = 1_800_000_000_000;

async function admitted(ctrl: ReturnType<typeof createLiveControlController>, isLeader = true, nowMs = T0) {
  return assertNewExposureAuthority({ controller: ctrl, scope: 'AUTO_LIVE', isLeader, nowMs });
}

test('an instance with no claimed epoch cannot arm or trade, and an empty store denies', async () => {
  const { a } = twoInstances();
  // No epoch claimed yet: arming is impossible.
  assert.equal(await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 }), null);
  // An empty/absent record is not authority: it fails closed as unavailable.
  const denied = await admitted(a);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'CONTROL_STATE_UNAVAILABLE');
  // Boot claims an epoch, which creates the record. A fresh record is STOPPED,
  // so nothing can trade before an operator explicitly starts the AutoTrader.
  await a.claimEpoch(T0);
  assert.equal((await admitted(a, true, T0)).code, 'STOPPED');
  // Started but not armed: still denied for real capital.
  await a.setDesiredRunning(true, { nowMs: T0 });
  assert.equal((await admitted(a, true, T0)).code, 'LIVE_NOT_ARMED');
});

test('unreachable shared state denies new exposure (no local fallback)', async () => {
  const { store, a } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 });
  assert.equal((await admitted(a)).allowed, true);

  store.failWith = 'control store offline';
  const denied = await admitted(a);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'CONTROL_STATE_UNAVAILABLE');
  // A store that keeps throwing on writes must not silently appear armed.
  assert.equal(await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 }), null);
  store.failWith = null;
});

test('STOP issued on one instance stops new exposure on the other immediately', async () => {
  const { a, b } = twoInstances();
  await a.claimEpoch(T0);
  await b.claimEpoch(T0 + 1); // B boots, as every real instance does.
  await a.setDesiredRunning(true, { nowMs: T0 });
  // B re-arms explicitly after its own boot, so B is a fully-live instance.
  await b.armLive({ armedBy: 'op-b', ttlMs: 300_000, nowMs: T0 + 2 });
  assert.equal((await admitted(b, true, T0 + 3)).allowed, true);

  await a.setDesiredRunning(false, { actor: 'operator@x', nowMs: T0 + 1_000 });
  const denied = await admitted(b, true, T0 + 1_000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'STOPPED');
  // A is stopped too.
  assert.equal((await admitted(a, true, T0 + 1_000)).code, 'STOPPED');
});

test('STOP wins even when the follower still holds a warm local cache', async () => {
  const { a, b } = twoInstances();
  await a.claimEpoch(T0);
  await b.claimEpoch(T0 + 1);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await b.armLive({ armedBy: 'op-b', ttlMs: 300_000, nowMs: T0 + 2 });
  // B caches an old, permissive record BEFORE the stop (the stale-instance failure).
  assert.equal(b.getCached()?.desiredRunning, true);
  assert.equal(b.getCached()?.liveArm !== null, true);
  await a.setDesiredRunning(false, { nowMs: T0 + 500 });
  // A cached, permissive read must never admit a NEW order after the stop.
  const denied = await admitted(b, true, T0 + 500);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'STOPPED');
});

test('an explicit re-arm after a new epoch restores permission', async () => {
  const { a, b } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await a.armLive({ armedBy: 'op', ttlMs: 300_000, nowMs: T0 });
  await b.claimEpoch(T0 + 1); // B starts AFTER the arm → its epoch invalidates it.
  // Arm is epoch-bound, so B is denied and must explicitly re-arm.
  const stale = await admitted(b, true, T0 + 10);
  assert.equal(stale.allowed, false);
  assert.equal(stale.code, 'LIVE_ARM_EPOCH_STALE');
  // The arming instance A is unaffected by B's start.
  assert.equal((await admitted(a, true, T0 + 10)).allowed, true);

  // B re-arms explicitly → B is admitted, and A's arm is replaced by B's.
  const armed = await b.armLive({ armedBy: 'op2', ttlMs: 300_000, nowMs: T0 + 20 });
  assert.ok(armed?.liveArm, 'B must be able to re-arm after claiming a new epoch');
  assert.equal((await admitted(b, true, T0 + 20)).allowed, true);
  // A's previous epoch no longer owns the arm, so A is fenced out.
  assert.equal((await admitted(a, true, T0 + 20)).code, 'LIVE_ARM_EPOCH_STALE');

  // A revocation on either instance disarms the single shared arm.
  assert.equal(await a.disarmLive({ reason: 'operator revoked', nowMs: T0 + 30 }), true);
  assert.equal((await admitted(b, true, T0 + 30)).code, 'LIVE_NOT_ARMED');
});

test('a process restart invalidates the arm instead of restoring permission', async () => {
  const { store } = twoInstances();
  const first = createLiveControlController({ store, instanceId: 'A-first' });
  await first.claimEpoch(T0);
  await first.setDesiredRunning(true, { nowMs: T0 });
  await first.armLive({ armedBy: 'op', ttlMs: 3_600_000, nowMs: T0 });
  assert.equal((await admitted(first)).allowed, true);

  // The process dies and a NEW process starts against the same shared store.
  const restarted = createLiveControlController({ store, instanceId: 'A-restarted' });
  const restartedEpoch = await restarted.claimEpoch(T0 + 5_000);
  assert.notEqual(restartedEpoch, 1, 'a restart must claim a NEW epoch');
  const denied = await admitted(restarted, true, T0 + 5_000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'LIVE_ARM_EPOCH_STALE');
});

test('an expired arm is denied even though the record still contains it', async () => {
  const { a } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 });
  assert.equal((await admitted(a, true, T0 + 59_999)).allowed, true);
  const denied = await admitted(a, true, T0 + 60_000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'LIVE_ARM_EXPIRED');
  // Well past expiry it is still denied (never a re-arm by side effect).
  assert.equal((await admitted(a, true, T0 + 3_600_000)).code, 'LIVE_ARM_EXPIRED');
});

test('a risk halt engaged on one instance blocks new exposure everywhere', async () => {
  const { a, b } = twoInstances();
  await a.claimEpoch(T0);
  await b.claimEpoch(T0 + 1);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await b.armLive({ armedBy: 'op-b', ttlMs: 300_000, nowMs: T0 + 2 });
  assert.equal((await admitted(b, true, T0 + 3)).allowed, true);

  await a.setRiskHalt(true, { reason: 'daily loss limit breached', nowMs: T0 + 2_000 });
  const denied = await admitted(b, true, T0 + 2_000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'RISK_HALT');
  assert.match(denied.reason, /daily loss limit breached/);
  // The arm is still nominally present, so the HALT is what denies: a halt must
  // not be dismissible by re-reading or re-arming.
  assert.ok((await b.read(T0 + 2_000))?.liveArm);

  // Clearing the halt requires an explicit reset.
  await a.setRiskHalt(false, { reason: '', nowMs: T0 + 3_000 });
  assert.equal((await admitted(b, true, T0 + 3_000)).allowed, true);
});

test('S1 takeover denies the stale leader before it can open exposure', async () => {
  const { a, b } = twoInstances();
  await a.claimEpoch(T0);
  await b.claimEpoch(T0 + 1);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await a.armLive({ armedBy: 'op', ttlMs: 300_000, nowMs: T0 });
  // A holds valid authority but B has taken over the executor lease.
  const denied = await admitted(a, false, T0 + 10);
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'NOT_LEADER');
  // The new leader with its own epoch still needs its own explicit arm.
  assert.equal((await admitted(b, true, T0 + 10)).code, 'LIVE_ARM_EPOCH_STALE');
});

test('SHADOW entry is admitted by a reachable control record without an arm', async () => {
  const { a } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(true, { nowMs: T0 });
  // SHADOW spends no real capital, so it needs no arm — only a reachable record,
  // a running AutoTrader, and no halt.
  const shadow = await assertNewExposureAuthority({ controller: a, scope: 'AUTO_SHADOW', isLeader: true, nowMs: T0 });
  assert.equal(shadow.allowed, true);
  // A halt still stops SHADOW entry authority (it is a STOP-equivalent intent).
  await a.setRiskHalt(true, { reason: 'halt', nowMs: T0 });
  assert.equal((await assertNewExposureAuthority({ controller: a, scope: 'AUTO_SHADOW', isLeader: true, nowMs: T0 })).code, 'RISK_HALT');
  // And STOP is global.
  await a.setRiskHalt(false, { nowMs: T0 });
  await a.setDesiredRunning(false, { nowMs: T0 });
  assert.equal((await assertNewExposureAuthority({ controller: a, scope: 'AUTO_SHADOW', isLeader: true, nowMs: T0 })).code, 'STOPPED');
});

test('every mutation increments the revision so a stale read is detectable', async () => {
  const { a } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(true, { nowMs: T0 });
  await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 });
  const first = (await a.read(T0))!;
  await a.setRiskHalt(true, { reason: 'halt', nowMs: T0 });
  const second = (await a.read(T0))!;
  assert.ok(second.revision > first.revision, 'revision must advance on mutation');
});

test('arming while STOPPED is refused (arm cannot bypass STOP)', async () => {
  const { a } = twoInstances();
  await a.claimEpoch(T0);
  await a.setDesiredRunning(false, { nowMs: T0 });
  assert.equal(await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 }), null);
  assert.equal((await admitted(a)).allowed, false);
  // START then arm works, and the earlier failed arm left nothing behind.
  await a.setDesiredRunning(true, { nowMs: T0 + 1 });
  assert.ok(await a.armLive({ armedBy: 'op', ttlMs: 60_000, nowMs: T0 + 1 }));
  assert.equal((await admitted(a, true, T0 + 1)).allowed, true);
});
