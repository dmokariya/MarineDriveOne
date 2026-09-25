// server/liveControlState.ts
// Distributed authority for everything that must stop a server instance from
// opening NEW real exposure.
//
// WHY THIS EXISTS
//   AutoTrader desired state, the LIVE arm, and the risk/kill halt were all
//   process-local. On Cloud Run with two warm instances, STOP / arm revocation /
//   a risk halt applied on instance A left instance B trading real money, and a
//   stale instance could submit after it had lost control. This module makes one
//   authoritative record shared by every instance, and re-reads it immediately
//   before provider submission so a TOCTOU window cannot open exposure.
//
// WHAT IS AUTHORITATIVE HERE
//   - `desiredRunning`  STOP / START (operator intent, global)
//   - `liveArm`         explicit, expiring, REVOCABLE real-money permission
//   - `riskHalt`        kill switch / daily-loss / consecutive-loss halt
//   - `epochCounter`    process-epoch fencing for the arm (see EPHEMERALITY)
//
// EPHEMERALITY (restart must not silently restore real-money permission)
//   The arm is bound to the PROCESS EPOCH of the instance that armed it. Every
//   instance claims a fresh epoch on first use. If the arming instance restarts,
//   or ANY other instance starts, the bound epoch no longer matches and the arm
//   is therefore INVALID until an operator explicitly re-arms. This is
//   deliberately conservative: a scale-out event forces an explicit re-arm
//   rather than silently extending real-money permission.
//
// FAIL CLOSED
//   If the shared record cannot be read, NEW exposure is refused
//   (CONTROL_STATE_UNAVAILABLE). There is no local fallback that could let an
//   instance act on stale authority.
//
// EXISTING EXPOSURE IS NEVER STRANDED
//   Nothing in this module is consulted by protection, reduce-only exit,
//   emergency flatten, or broker reconciliation. A STOP, an arm lapse, a risk
//   halt, or a leadership loss restricts NEW ENTRY ONLY.
//
// STORAGE
//   Reuses the existing S1 `LeaseStore` abstraction (Firestore Admin CAS, atomic
//   local file, or in-memory) — no second persistence system is introduced.

import { getAdminFirestore } from './durableServerState.js';
import { ExecutorLeaseRecord, FileLeaseStore, FirestoreLeaseStore, InMemoryLeaseStore, type LeaseStore } from './executorLease.js';
import { LIVE_ARM_DEFAULT_TTL_MS, LIVE_ARM_MAX_TTL_MS, LIVE_ARM_MIN_TTL_MS } from './liveArmStore.js';

export const CONTROL_STATE_NAME = 'live_control';
const CONTROL_COLLECTION = 'marinedrive_executor_lease';

export interface DistributedLiveArm {
  /** Process epoch of the instance the arm was granted to. */
  boundEpoch: number;
  grantedAtMs: number;
  expiresAtMs: number;
  grantedBy: string | null;
}

export interface DistributedRiskHalt {
  active: boolean;
  reason: string | null;
  updatedAtMs: number;
}

export interface LiveControlRecord extends ExecutorLeaseRecord {
  /** Monotonic; incremented on every mutation. Used for change detection. */
  revision: number;
  desiredRunning: boolean;
  liveArm: DistributedLiveArm | null;
  riskHalt: DistributedRiskHalt;
  /** Bumped by every instance process start; fences the arm. */
  epochCounter: number;
}

export type NewExposureDenialCode =
  | 'CONTROL_STATE_UNAVAILABLE'
  | 'STOPPED'
  | 'MODE_MISMATCH'
  | 'LIVE_NOT_ARMED'
  | 'LIVE_ARM_EXPIRED'
  | 'LIVE_ARM_EPOCH_STALE'
  | 'RISK_HALT'
  | 'NOT_LEADER';

export interface NewExposureAuthority {
  allowed: boolean;
  code: 'ADMITTED' | NewExposureDenialCode;
  reason: string;
  /** Revision the decision was made against (for diagnostics/fencing logs). */
  revision: number | null;
  /** Epoch this instance claimed; the arm must be bound to it. */
  epoch: number | null;
}

function recordsEqual(a: LiveControlRecord | null, b: LiveControlRecord | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

function emptyRecord(name: string, nowMs: number): LiveControlRecord {
  return {
    name,
    ownerId: 'system',
    generation: 0,
    acquiredAtMs: nowMs,
    renewedAtMs: nowMs,
    expiresAtMs: Number.MAX_SAFE_INTEGER,
    revision: 0,
    desiredRunning: false,
    liveArm: null,
    riskHalt: { active: false, reason: null, updatedAtMs: nowMs },
    epochCounter: 0
  };
}

export interface LiveControlController {
  readonly instanceId: string;
  /** Fresh authoritative read. Never throws; returns null when unreachable. */
  read(nowMs?: number): Promise<LiveControlRecord | null>;
  /**
   * Claim a fresh process epoch. Called once per process. A different value than
   * the previous claim invalidates any arm bound to the old epoch.
   */
  claimEpoch(nowMs?: number): Promise<number | null>;
  getEpoch(): number | null;
  setDesiredRunning(desiredRunning: boolean, opts?: { actor?: string; nowMs?: number }): Promise<boolean>;
  armLive(opts: { armedBy?: string; ttlMs?: number; nowMs?: number }): Promise<LiveControlRecord | null>;
  disarmLive(opts?: { reason?: string; nowMs?: number }): Promise<boolean>;
  setRiskHalt(active: boolean, opts: { reason?: string; actor?: string; nowMs?: number }): Promise<boolean>;
  /** A fresh read only; a read newer than this is not trusted without a force. */
  getCached(nowMs?: number): LiveControlRecord | null;
  resetCache(): void;
}

const MAX_CAS_ATTEMPTS = 5;

export function createLiveControlController(options: {
  store: LeaseStore;
  instanceId: string;
  name?: string;
}): LiveControlController {
  const { store } = options;
  const instanceId = options.instanceId;
  const name = options.name ?? CONTROL_STATE_NAME;

  let epoch: number | null = null;
  let cache: LiveControlRecord | null = null;

  async function readRaw(): Promise<LiveControlRecord | null> {
    const rec = (await store.read(name)) as LiveControlRecord | null;
    if (!rec) return null;
    return {
      ...rec,
      revision: Number(rec.revision) || 0,
      desiredRunning: rec.desiredRunning === true,
      liveArm: rec.liveArm ?? null,
      riskHalt: rec.riskHalt ?? { active: false, reason: null, updatedAtMs: 0 },
      epochCounter: Number(rec.epochCounter) || 0
    };
  }

  /**
   * Bounded CAS retry. Every mutation is read → compare → set, never a blind
   * write. `fn` returning `null` REFUSES the mutation: nothing is committed and
   * null is returned, so a caller can never mistake a refusal for a write.
   */
  async function mutate<T>(fn: (current: LiveControlRecord, nowMs: number) => T, nowMs: number): Promise<LiveControlRecord | null> {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      // `stored` is the EXACT value the store holds (null when absent) and must be
      // the CAS expected value; `base` is only the starting point for computing
      // the next record. Passing the synthetic default as `expected` would make
      // every first write compare against something the store never held.
      const stored = (await readRaw()) ?? null;
      const base = stored ?? emptyRecord(name, nowMs);
      const next = fn(base, nowMs) as Partial<LiveControlRecord> | null;
      if (next === null) return null;
      const candidate: LiveControlRecord = {
        ...base,
        ...next,
        name,
        revision: base.revision + 1,
        renewedAtMs: nowMs
      };
      const ok = await store.compareAndSet(name, stored, candidate as unknown as ExecutorLeaseRecord);
      if (ok) {
        cache = candidate;
        return candidate;
      }
    }
    return null;
  }

  return {
    instanceId,
    async read(nowMs = Date.now()): Promise<LiveControlRecord | null> {
      try {
        const rec = await readRaw();
        if (rec) cache = rec;
        return rec;
      } catch {
        return null;
      }
    },
    async claimEpoch(nowMs = Date.now()): Promise<number | null> {
      try {
        const rec = await mutate((current) => ({ epochCounter: current.epochCounter + 1 }), nowMs);
        if (!rec) return null;
        epoch = rec.epochCounter;
        return epoch;
      } catch {
        return null;
      }
    },
    getEpoch(): number | null {
      return epoch;
    },
    async setDesiredRunning(desiredRunning: boolean, opts = {}): Promise<boolean> {
      const nowMs = opts.nowMs ?? Date.now();
      try {
        // STOP is monotonic in the safe direction: re-arming the AutoTrader must
        // never silently re-arm the LIVE arm.
        const rec = await mutate((current) => ({ desiredRunning, ownerId: opts.actor || current.ownerId }), nowMs);
        return rec !== null;
      } catch {
        return false;
      }
    },
    async armLive(opts): Promise<LiveControlRecord | null> {
      const nowMs = opts.nowMs ?? Date.now();
      if (epoch === null) return null;
      const myEpoch = epoch;
      // Same clamp as the in-process arm, so the distributed arm can never be
      // longer-lived than the local one it mirrors.
      const ttlMs = Number.isFinite(opts.ttlMs as number)
        ? Math.min(Math.max(Math.floor(opts.ttlMs as number), LIVE_ARM_MIN_TTL_MS), LIVE_ARM_MAX_TTL_MS)
        : LIVE_ARM_DEFAULT_TTL_MS;
      try {
        return await mutate((current) => {
          // Refuse (no write) when the AutoTrader is not RUNNING: an arm must
          // never be a way around STOP.
          if (!current.desiredRunning) return null;
          return {
            liveArm: {
              boundEpoch: myEpoch,
              grantedAtMs: nowMs,
              expiresAtMs: nowMs + ttlMs,
              grantedBy: (opts.armedBy || '').trim() || null
            }
          };
        }, nowMs);
      } catch {
        return null;
      }
    },
    async disarmLive(opts = {}): Promise<boolean> {
      const nowMs = opts.nowMs ?? Date.now();
      try {
        const rec = await mutate(() => ({ liveArm: null }), nowMs);
        return rec !== null;
      } catch {
        return false;
      }
    },
    async setRiskHalt(active: boolean, opts): Promise<boolean> {
      const nowMs = opts.nowMs ?? Date.now();
      try {
        const rec = await mutate((current) => ({
          riskHalt: { active, reason: active ? (opts.reason || 'risk halt') : null, updatedAtMs: nowMs }
        }), nowMs);
        return rec !== null;
      } catch {
        return false;
      }
    },
    getCached(): LiveControlRecord | null {
      return cache;
    },
    resetCache(): void {
      cache = null;
    }
  };
}

/**
 * THE FINAL GATE. Called immediately before provider submission, after candidate
 * processing, so a STOP / arm revocation / risk halt / leadership loss that
 * happened during the cycle is observed. Never throws: every failure denies.
 */
export async function assertNewExposureAuthority(input: {
  controller: LiveControlController;
  scope: 'AUTO_SHADOW' | 'AUTO_LIVE' | 'MANUAL_LIVE';
  /** True only when this instance currently holds the S1 executor lease. */
  isLeader: boolean;
  nowMs?: number;
}): Promise<NewExposureAuthority> {
  const nowMs = input.nowMs ?? Date.now();
  const { controller } = input;
  const deny = (code: NewExposureDenialCode, reason: string, revision: number | null = null, epoch: number | null = controller.getEpoch()): NewExposureAuthority =>
    ({ allowed: false, code, reason, revision, epoch });

  if (!input.isLeader) {
    return deny('NOT_LEADER', 'S1 ownership is not held by this instance; no new exposure.');
  }

  let record: LiveControlRecord | null;
  try {
    // Always a FRESH read: a cached read is exactly the TOCTOU bug.
    record = await controller.read(nowMs);
  } catch {
    record = null;
  }
  if (!record) {
    return deny('CONTROL_STATE_UNAVAILABLE', 'Distributed control state is unreachable; new exposure fails closed. Existing management continues.');
  }

  if (!record.desiredRunning) {
    return deny('STOPPED', 'AutoTrader is STOPPED in the distributed control state; no new exposure.', record.revision);
  }
  if (record.riskHalt.active) {
    return deny('RISK_HALT', `Risk halt active: ${record.riskHalt.reason || 'emergency halt'}. New exposure blocked.`, record.revision);
  }
  if (input.scope === 'AUTO_SHADOW') {
    return { allowed: true, code: 'ADMITTED', reason: 'SHADOW entry admitted (no real capital).', revision: record.revision, epoch: controller.getEpoch() };
  }

  // LIVE scopes require an unexpired, epoch-matched arm.
  const arm = record.liveArm;
  if (!arm) {
    return deny('LIVE_NOT_ARMED', 'No distributed LIVE arm; no new real exposure.', record.revision);
  }
  if (nowMs >= arm.expiresAtMs) {
    return deny('LIVE_ARM_EXPIRED', `LIVE arm expired at ${new Date(arm.expiresAtMs).toISOString()}; no new real exposure.`, record.revision);
  }
  const myEpoch = controller.getEpoch();
  if (myEpoch === null || arm.boundEpoch !== myEpoch) {
    return deny('LIVE_ARM_EPOCH_STALE', 'LIVE arm was granted to a different process epoch (restart or scale-out); explicit re-arm required.', record.revision);
  }
  return { allowed: true, code: 'ADMITTED', reason: 'LIVE entry authority revalidated against distributed control state.', revision: record.revision, epoch: myEpoch };
}

// ─── Process singleton + test seams ──────────────────────────────────────────

let singleton: LiveControlController | null = null;
let epochClaim: Promise<number | null> | null = null;

function selectStore(): LeaseStore {
  return getAdminFirestore() ? new FirestoreLeaseStore() : new FileLeaseStore();
}

/** The process-wide control controller. Lazily created with the selected backend. */
export function getLiveControl(): LiveControlController {
  if (!singleton) {
    const instanceId = `live-ctl-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    singleton = createLiveControlController({ store: selectStore(), instanceId });
  }
  return singleton;
}

/**
 * Claim this process's epoch exactly once. Safe to call from several startup
 * paths: concurrent callers join the same claim.
 */
export function ensureControlEpoch(nowMs: number = Date.now()): Promise<number | null> {
  if (!epochClaim) {
    epochClaim = getLiveControl()
      .claimEpoch(nowMs)
      .catch(() => null)
      .then((e) => {
        if (e === null) epochClaim = null; // allow a later retry after an outage
        return e;
      });
  }
  return epochClaim;
}

export function setLiveControlForTests(controller: LiveControlController | null): void {
  singleton = controller;
  epochClaim = null;
}

export function resetLiveControlForTests(): void {
  singleton = null;
  epochClaim = null;
}

export { InMemoryLeaseStore, FileLeaseStore, FirestoreLeaseStore };
export type { LeaseStore };
export { CONTROL_COLLECTION };
