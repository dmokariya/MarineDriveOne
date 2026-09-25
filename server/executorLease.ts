// server/executorLease.ts
// S1: minimal durable DISTRIBUTED EXECUTOR LEASE for the server AutoTrader.
//
// Problem (verified in the current code): the server executor's guards
// (`executionCycleRunning`, the `openPositions`/`inFlightSymbols`/
// `recentlyExitedSymbols`/`exitsInFlight` maps, `shadowEntrySeq`) are all
// process-local. On Cloud Run with more than one warm instance, every instance
// runs its own loop, so SHADOW cycles/positions/evidence can be duplicated, and
// the same weakness would let two instances both act once server-owned LIVE is
// introduced.
//
// This module establishes at most one executor LEADER using an atomic durable
// compare-and-set. It reuses the existing durable backend (Firestore Admin SDK via
// `getAdminFirestore()`, or the local atomic JSON file) — no second persistence
// system is introduced.
//
// SAFETY
//   - Fail closed for NEW entry cycles: when ownership cannot be established, the
//     caller must not start an entry-producing cycle (`EXECUTOR_OWNERSHIP_UNAVAILABLE`).
//     It never silently falls back to process-local ownership.
//   - Existing exposure is unaffected: exits/reconciliation do not require ownership.
//   - LIVE is untouched: this owns who runs SHADOW cycles today and is a
//     prerequisite for S3; it never enables LIVE, never persists the LIVE arm.
//
// FENCING
//   `ensureLeadership()` performs a fresh authoritative read before an
//   entry-producing cycle and re-validates `ownerId` + `generation`. A stale
//   previous leader (generation N) that resumes after another instance reclaimed
//   the expired lease (generation N+1) observes a different owner/generation and
//   is demoted. The residual stale window is the wall-clock between the final
//   ownership read and the in-memory/evidence commit of a single entry attempt
//   (milliseconds), and is reported by `getStatus()`.

import fs from 'node:fs';
import path from 'node:path';
import { getAdminFirestore } from './durableServerState.js';
import { getMarineDriveDataDir } from './dataDir.js';

export interface ExecutorLeaseRecord {
  /** Lease identity/name. */
  name: string;
  /** Stable id of the owning instance. */
  ownerId: string;
  /** Fencing token; increments on every (re)acquisition. */
  generation: number;
  acquiredAtMs: number;
  renewedAtMs: number;
  expiresAtMs: number;
}

export type LeaseStoreKind = 'firestore' | 'file' | 'memory';

/**
 * Atomic lease store. `compareAndSet` must be atomic: it writes `next` only when
 * the stored record still equals `expected` (both null = absent), and returns
 * whether the write happened. Implementations MUST NOT use an unprotected
 * read → decide → write sequence.
 */
export interface LeaseStore {
  readonly kind: LeaseStoreKind;
  read(name: string): Promise<ExecutorLeaseRecord | null>;
  compareAndSet(name: string, expected: ExecutorLeaseRecord | null, next: ExecutorLeaseRecord | null): Promise<boolean>;
}

export interface ExecutorLeaseStatus {
  role: 'LEADER' | 'FOLLOWER' | 'UNAVAILABLE';
  ownerId: string | null;
  ownerIdAbbrev: string | null;
  generation: number | null;
  acquiredAtMs: number | null;
  renewedAtMs: number | null;
  expiresAtMs: number | null;
  lastError: string | null;
}

const DEFAULT_LEASE_NAME = 'server_executor';
const DEFAULT_TTL_MS = 180_000;
const DEFAULT_RENEW_INTERVAL_MS = 20_000;
const LEASE_COLLECTION = 'marinedrive_executor_lease';
const FILE_NAME = 'executor_lease.json';

export function defaultLeaseTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.MARINEDRIVE_EXECUTOR_LEASE_TTL_MS);
  if (!Number.isFinite(raw) || raw < 15_000) return DEFAULT_TTL_MS;
  return Math.min(Math.floor(raw), 10 * 60_000);
}

export function defaultRenewIntervalMs(ttlMs: number): number {
  return Math.max(5_000, Math.floor(ttlMs / 4));
}

export function buildDefaultOwnerId(env: NodeJS.ProcessEnv = process.env): string {
  const svc = String(env.K_SERVICE || env.CLOUD_RUN_SERVICE || 'local').trim() || 'local';
  const rev = String(env.K_REVISION || env.CLOUD_RUN_REVISION || 'dev').trim() || 'dev';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${svc}-${rev}-${process.pid}-${rand}`.slice(0, 64);
}

/** Compact, non-sensitive owner label for UI. */
export function abbreviateOwnerId(ownerId: string | null): string | null {
  if (!ownerId) return null;
  const tail = ownerId.slice(-6);
  return `…${tail}`;
}

function recordsEqual(a: ExecutorLeaseRecord | null, b: ExecutorLeaseRecord | null): boolean {
  if (a === null || b === null) return a === b;
  return a.name === b.name &&
    a.ownerId === b.ownerId &&
    a.generation === b.generation &&
    a.expiresAtMs === b.expiresAtMs;
}

// ─── Firestore store (atomic transaction) ────────────────────────────────────

/** Minimal structural shapes so the transaction body can be tested with a fake. */
export interface FsDocSnapshotLike { exists: boolean; data(): any; }
export interface FsDocRefLike { get(): Promise<FsDocSnapshotLike>; }
export interface FsTransactionLike {
  get(ref: FsDocRefLike): Promise<FsDocSnapshotLike>;
  set(ref: FsDocRefLike, data: unknown): void;
  delete(ref: FsDocRefLike): void;
}
export interface FsDatabaseLike {
  collection(name: string): { doc(id: string): FsDocRefLike };
  runTransaction<T>(fn: (tx: FsTransactionLike) => Promise<T>): Promise<T>;
}

export class FirestoreLeaseStore implements LeaseStore {
  readonly kind = 'firestore' as const;
  constructor(
    private readonly collection = LEASE_COLLECTION,
    private readonly dbProvider: () => FsDatabaseLike | null = () => (getAdminFirestore() as unknown as FsDatabaseLike | null)
  ) {}

  private db(): FsDatabaseLike {
    const db = this.dbProvider();
    if (!db) throw new Error('Firestore lease store selected but Firestore is unavailable');
    return db;
  }

  async read(name: string): Promise<ExecutorLeaseRecord | null> {
    const db = this.db();
    const snap = await db.collection(this.collection).doc(name).get();
    if (!snap.exists) return null;
    return (snap.data()?.payload ?? null) as ExecutorLeaseRecord | null;
  }

  async compareAndSet(name: string, expected: ExecutorLeaseRecord | null, next: ExecutorLeaseRecord | null): Promise<boolean> {
    const db = this.db();
    // Real Firestore `runTransaction`: reads first, then writes; commit fails and
    // retries if a read document changed. The compare-and-set therefore cannot be
    // raced by a concurrent instance.
    return db.runTransaction(async (tx) => {
      const ref = db.collection(this.collection).doc(name);
      const snap = await tx.get(ref);
      const current = snap.exists ? ((snap.data()?.payload ?? null) as ExecutorLeaseRecord | null) : null;
      if (!recordsEqual(current, expected)) return false;
      if (next === null) tx.delete(ref);
      else tx.set(ref, { payload: next, updatedAtMs: next.renewedAtMs });
      return true;
    });
  }
}

// ─── File store (atomic lock + compare-and-set; single-instance dev) ──────────
// The local file backend is used only when Firestore is not configured (local dev
// / tests). It is single-instance by construction; multi-instance deployments use
// Firestore. The lock makes the CAS atomic against concurrent local callers.

function leaseFilePath(name: string): string {
  return path.join(getMarineDriveDataDir(), `${name}.${FILE_NAME}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FileLeaseStore implements LeaseStore {
  readonly kind = 'file' as const;

  private readFile(name: string): ExecutorLeaseRecord | null {
    try {
      return JSON.parse(fs.readFileSync(leaseFilePath(name), 'utf8')) as ExecutorLeaseRecord;
    } catch {
      return null;
    }
  }

  private async withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const lock = `${leaseFilePath(name)}.lock`;
    let fd: number | null = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        fd = fs.openSync(lock, 'wx');
        break;
      } catch {
        await sleep(10);
      }
    }
    if (fd === null) throw new Error('could not acquire local lease lock');
    try {
      return await fn();
    } finally {
      try { fs.closeSync(fd); } catch { /* ignore */ }
      try { fs.rmSync(lock, { force: true }); } catch { /* ignore */ }
    }
  }

  async read(name: string): Promise<ExecutorLeaseRecord | null> {
    return this.readFile(name);
  }

  async compareAndSet(name: string, expected: ExecutorLeaseRecord | null, next: ExecutorLeaseRecord | null): Promise<boolean> {
    return this.withLock(name, async () => {
      const current = this.readFile(name);
      if (!recordsEqual(current, expected)) return false;
      const file = leaseFilePath(name);
      if (next === null) {
        fs.rmSync(file, { force: true });
        return true;
      }
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next), 'utf8');
      fs.renameSync(tmp, file);
      return true;
    });
  }
}

// ─── In-memory store (test seam; models a shared distributed store) ──────────

export class InMemoryLeaseStore implements LeaseStore {
  readonly kind = 'memory' as const;
  private readonly docs = new Map<string, ExecutorLeaseRecord>();
  /** When set, every operation throws (simulates a lease-store outage). */
  public failWith: string | null = null;

  private assertUp(): void {
    if (this.failWith) throw new Error(this.failWith);
  }

  async read(name: string): Promise<ExecutorLeaseRecord | null> {
    this.assertUp();
    const rec = this.docs.get(name);
    return rec ? { ...rec } : null;
  }

  async compareAndSet(name: string, expected: ExecutorLeaseRecord | null, next: ExecutorLeaseRecord | null): Promise<boolean> {
    this.assertUp();
    const current = this.docs.get(name) ?? null;
    if (!recordsEqual(current, expected)) return false;
    if (next === null) this.docs.delete(name);
    else this.docs.set(name, { ...next });
    return true;
  }

  /** Test-only: overwrite a lease record to simulate another instance's takeover. */
  seedForTests(record: ExecutorLeaseRecord): void {
    this.docs.set(record.name, { ...record });
  }
}

// ─── Controller ──────────────────────────────────────────────────────────────

export interface ExecutorLeaseController {
  readonly ownerId: string;
  readonly leaseName: string;
  acquire(nowMs?: number): Promise<boolean>;
  renew(nowMs?: number): Promise<boolean>;
  release(nowMs?: number): Promise<boolean>;
  /**
   * Authoritative validation + renewal. Never throws.
   * `force:true` bypasses the short read cache and MUST be used immediately
   * before an entry-producing action so a stale leader cannot act.
   */
  ensureLeadership(nowMs?: number, opts?: { force?: boolean }): Promise<{ leader: boolean; status: ExecutorLeaseStatus }>;
  getStatus(): ExecutorLeaseStatus;
}

export interface ExecutorLeaseOptions {
  store: LeaseStore;
  ownerId: string;
  leaseName?: string;
  ttlMs?: number;
  renewIntervalMs?: number;
  /** Max age of a cached leadership read for the non-forced path. */
  checkIntervalMs?: number;
}

export function createExecutorLease(options: ExecutorLeaseOptions): ExecutorLeaseController {
  const { store } = options;
  const ownerId = options.ownerId;
  const leaseName = options.leaseName ?? DEFAULT_LEASE_NAME;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const renewIntervalMs = options.renewIntervalMs ?? defaultRenewIntervalMs(ttlMs);
  const checkIntervalMs = options.checkIntervalMs ?? renewIntervalMs;

  let myGeneration: number | null = null;
  let lastValidatedAtMs = 0;
  let status: ExecutorLeaseStatus = {
    role: 'FOLLOWER', ownerId: null, ownerIdAbbrev: null, generation: null,
    acquiredAtMs: null, renewedAtMs: null, expiresAtMs: null, lastError: null
  };

  function fromRecord(record: ExecutorLeaseRecord | null, role: ExecutorLeaseStatus['role'], lastError: string | null): ExecutorLeaseStatus {
    return {
      role,
      ownerId: record?.ownerId ?? null,
      ownerIdAbbrev: abbreviateOwnerId(record?.ownerId ?? null),
      generation: record?.generation ?? null,
      acquiredAtMs: record?.acquiredAtMs ?? null,
      renewedAtMs: record?.renewedAtMs ?? null,
      expiresAtMs: record?.expiresAtMs ?? null,
      lastError
    };
  }

  function markUnavailable(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    status = fromRecord(null, 'UNAVAILABLE', msg);
    myGeneration = null;
    lastValidatedAtMs = 0;
  }

  function demote(record: ExecutorLeaseRecord | null, err: string | null): void {
    status = fromRecord(record, 'FOLLOWER', err);
    myGeneration = null;
    lastValidatedAtMs = 0;
  }

  async function acquire(nowMs = Date.now()): Promise<boolean> {
    try {
      const current = await store.read(leaseName);
      if (current && current.expiresAtMs > nowMs && current.ownerId !== ownerId) {
        status = fromRecord(current, 'FOLLOWER', null);
        myGeneration = null;
        return false;
      }
      const generation = (current?.generation ?? 0) + 1;
      const next: ExecutorLeaseRecord = {
        name: leaseName,
        ownerId,
        generation,
        acquiredAtMs: nowMs,
        renewedAtMs: nowMs,
        expiresAtMs: nowMs + ttlMs
      };
      const ok = await store.compareAndSet(leaseName, current, next);
      if (ok) {
        myGeneration = generation;
        lastValidatedAtMs = nowMs;
        status = fromRecord(next, 'LEADER', null);
        return true;
      }
      // Lost the race. Re-read to report the winner; if we cannot read, fail closed.
      try {
        const after = await store.read(leaseName);
        demote(after, after ? null : 'acquire CAS failed');
      } catch (err) {
        markUnavailable(err);
      }
      return false;
    } catch (err) {
      markUnavailable(err);
      return false;
    }
  }

  async function renew(nowMs = Date.now()): Promise<boolean> {
    if (myGeneration === null) return false;
    try {
      const current = await store.read(leaseName);
      if (!current || current.ownerId !== ownerId || current.generation !== myGeneration || current.expiresAtMs <= nowMs) {
        demote(current, current ? 'lease no longer owned by this instance' : 'lease lost');
        return false;
      }
      const next: ExecutorLeaseRecord = { ...current, renewedAtMs: nowMs, expiresAtMs: nowMs + ttlMs };
      const ok = await store.compareAndSet(leaseName, current, next);
      if (!ok) {
        markUnavailable(new Error('lease renewal CAS lost'));
        return false;
      }
      status = fromRecord(next, 'LEADER', null);
      lastValidatedAtMs = nowMs;
      return true;
    } catch (err) {
      markUnavailable(err);
      return false;
    }
  }

  async function release(): Promise<boolean> {
    if (myGeneration === null) return false;
    try {
      const current = await store.read(leaseName);
      if (!current || current.ownerId !== ownerId || current.generation !== myGeneration) {
        demote(current, null);
        return false;
      }
      const ok = await store.compareAndSet(leaseName, current, null);
      demote(null, ok ? null : 'release CAS failed');
      return ok;
    } catch (err) {
      markUnavailable(err);
      return false;
    }
  }

  async function ensureLeadership(nowMs = Date.now(), opts?: { force?: boolean }): Promise<{ leader: boolean; status: ExecutorLeaseStatus }> {
    // Not currently leader: attempt a legitimate (re)acquisition. A valid lease
    // held by another instance is observed as a follower (no write).
    if (myGeneration === null) {
      const ok = await acquire(nowMs);
      return { leader: ok, status };
    }
    // Short, bounded read cache for the periodic loop path. Entry-producing
    // callers pass { force: true } for a fresh authoritative read.
    if (!opts?.force && nowMs - lastValidatedAtMs < checkIntervalMs) {
      return { leader: true, status };
    }
    try {
      // Fresh authoritative read: fencing for a stale previous leader.
      const current = await store.read(leaseName);
      if (!current || current.ownerId !== ownerId || current.generation !== myGeneration || current.expiresAtMs <= nowMs) {
        demote(current, current ? 'leadership taken over by another instance' : 'lease lost');
        return { leader: false, status };
      }
      if (opts?.force || nowMs - current.renewedAtMs >= renewIntervalMs) {
        const ok = await renew(nowMs);
        return { leader: ok, status };
      }
      status = fromRecord(current, 'LEADER', null);
      lastValidatedAtMs = nowMs;
      return { leader: true, status };
    } catch (err) {
      // Fail closed: an unverifiable leader must not produce new entry intent.
      markUnavailable(err);
      return { leader: false, status };
    }
  }

  return {
    ownerId,
    leaseName,
    acquire,
    renew,
    // `release` ignores any passed timestamp; the signature is kept for symmetry.
    release: (_nowMs?: number) => release(),
    ensureLeadership,
    getStatus(): ExecutorLeaseStatus {
      return { ...status };
    }
  };
}

// ─── Process singleton + test seam ───────────────────────────────────────────

let singleton: ExecutorLeaseController | null = null;

export function selectLeaseStore(env: NodeJS.ProcessEnv = process.env): LeaseStore {
  return getAdminFirestore(env) ? new FirestoreLeaseStore() : new FileLeaseStore();
}

/** The process-wide executor lease. Lazily created with the selected backend. */
export function getExecutorLease(): ExecutorLeaseController {
  if (!singleton) {
    singleton = createExecutorLease({
      store: selectLeaseStore(),
      ownerId: buildDefaultOwnerId(),
      ttlMs: defaultLeaseTtlMs()
    });
  }
  return singleton;
}

export function setExecutorLeaseForTests(controller: ExecutorLeaseController | null): void {
  singleton = controller;
}

export function resetExecutorLeaseForTests(): void {
  singleton = null;
  // Remove any local file lease so tests start from a clean slate on the file backend.
  try {
    const file = leaseFilePath(DEFAULT_LEASE_NAME);
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    if (fs.existsSync(`${file}.lock`)) fs.rmSync(`${file}.lock`, { force: true });
  } catch {
    /* best-effort */
  }
}

export { DEFAULT_LEASE_NAME, DEFAULT_TTL_MS, LEASE_COLLECTION };
