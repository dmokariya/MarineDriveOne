# MarineDrive — LIVE Ownership & Execution Authority Design

> Scope: `dmokariya/MarineDriveOne` (MarineDrive / Alpaca / US). This document records
> the verified current architecture and the staged migration toward server-owned
> execution. S1 (distributed executor ownership) is implemented; S2–S5 are **not**.
>
> Naming note: no other repository is modified by this work. Earlier chat used a
> "GreatWall extras" heading; that was a naming error. Every claim below was
> verified against the current MarineDrive executable code.

## 1. Current architecture (verified)

### 1.1 LIVE entry
`SignalCardItem` / `usePositionManager` → `src/utils/alpacaEntryExecution.ts`
(resolve → `evaluatePortfolioRiskGovernor` → `src/utils/alpacaOrderApi.ts`
tags `tradingMode:'LIVE'`) → `POST /api/alpaca/order`
(`server/routes/alpacaRoutes.ts`). The server enforces, in order:

1. `isLiveArmed()` for non-paper (`server/liveArmStore.ts`: explicit, expiring,
   **in-memory, never persisted** → restart-disarmed).
2. credentials configured.
3. explicit `tradingMode:'LIVE'` intent, else `403 SHADOW_ORDER_REJECTED`.
4. `validateOrderBody` + account gate.
5. server risk admission (`server/riskEnforcement.ts`); reduce-only derived from
   **broker positions**, not a client flag.
6. deterministic `client_order_id` (`deriveExecutionAttemptId`).
7. `adapter.placeOrder` (`server/adapters/alpacaAdapter.ts`).

### 1.2 Acknowledgement → order state → fill
`alpacaEntryExecution.ts` polls; `getOrderByClientOrderId` resolves ambiguous
timeouts; idempotency helpers in `entryAttemptStore` / `inFlightBasketStore` /
`brokerOrderTimeoutRecovery.ts`.

### 1.3 Reconciliation → position
Browser `useAlpacaHttpSync.ts` (30s) merges broker positions/orders;
`alpacaReconciliation.ts`, `brokerReconciliation.ts`, `reconciliationHealth.ts`
(45s freshness gate). **Broker truth, browser reconciler today.**

### 1.4 Exit
Browser `usePositionManager` LIVE branch + `alpacaExitExecution.ts`. A server-side
monitor exists but is **OFF by default**: `server/liveExitMonitor.ts` runs only when
`ALPACA_SERVER_LIVE_EXITS==='true'`, needs browser-pushed durable metadata, and
reconciles provider protection (equity OCO, options server-managed). LIVE exit
evidence requires `brokerOrderId` + `brokerExitId`.

### 1.5 Server SHADOW AutoTrader
`server/autoTraderExecutor.ts` runs the canonical scanner/eligibility/policy/risk
engine with **no browser** and is **SHADOW-only**. It persists its book to
`autotrader_executor_state.json` (+ Firestore via `durableServerState.ts`) and
hydrates on restart. **LIVE AUTO entries therefore require an open browser.**

### 1.6 The multi-instance problem (S1 motivation)
All executor guards are process-local: `executionCycleRunning`, `openPositions`,
`inFlightSymbols`, `recentlyExitedSymbols`, `exitsInFlight`, `shadowEntrySeq`, and
timers. On Cloud Run with >1 warm instance, each instance runs its own loop → duplicate
SHADOW cycles, positions and evidence (and the same weakness before server LIVE).

## 2. Authority target

| Domain   | Target authority |
|----------|------------------|
| LIVE     | Alpaca → server reconciliation → durable server state → UI |
| SHADOW   | server executor → durable state → UI |
| LITE     | server LITE book → durable state → UI |
| LEARNING | verified evidence → Brain → UI |

## 3. Staged migration

- **S1 — distributed ownership (IMPLEMENTED).** Exactly one executor leader; followers
  observe. Fail-closed for NEW entries when ownership is unverifiable.
- **S2 — durable server LIVE reconciliation/book (IMPLEMENTED, read-only).**
  `server/livePositionReconciler.ts` fetches Alpaca positions/orders, maps them
  deterministically (reusing `mapAlpacaPosition`/`mapAlpacaOrder`) into a durable
  canonical LIVE book, closes positions absent at the broker, surfaces untracked
  broker positions as `unmanaged`, preserves the book on fetch failure, and is
  idempotent. UI reads it via `useServerLiveBook`/`LiveBookStrip`. No orders placed.
- **S3 — server LIVE AUTO entry behind the existing explicit arm, default OFF.**
  Reuses `entryAdmissionGate` (new `AUTO_LIVE` scope), server risk admission, and the
  deterministic `client_order_id`. LIVE arm stays restart-disarmed.
- **S4 — server-owned protection/exit lifecycle.** Default-on protection/exit monitor;
  browser retains manual exits.
- **S5 — browser control/observation UI.**

## 4. S1 implementation

Module: `server/executorLease.ts`.

### 4.1 Lease record
`{ name, ownerId, generation, acquiredAtMs, renewedAtMs, expiresAtMs }` — identity,
owner instance id, fencing token (`generation`), acquire/heartbeat/expiry timestamps.

### 4.2 Atomic store abstraction
`LeaseStore.compareAndSet(name, expected, next)` is the only mutation primitive.

- **Firestore** (production when configured): a real `db.runTransaction` reads the
  lease doc and writes only when the current record still matches `expected`. No
  unprotected read → decide → write. Reuses the existing `getAdminFirestore()` handle
  from `server/durableServerState.ts` — no second persistence system.
- **File** (local dev / tests when Firestore is not configured): atomic
  lock-file + rename compare-and-set. Single-instance by construction.
- **In-memory** (test seam): models a shared distributed store across two simulated
  instances.

### 4.3 Leader / follower
- `acquire` — atomic; if a valid lease exists for another owner, become follower.
- `renew` — only the current owner+generation can extend; a lost CAS fails closed.
- `release` — only releases the caller's own lease.
- `ensureLeadership({force})` — authoritative validation; `force:true` re-reads before
  an entry-producing action.
- Expired ownership is reclaimable; every (re)acquisition increments `generation`.

### 4.4 Gating (exact location)
`server/autoTraderExecutor.ts` `runServerExecutionCycleInner`: the entire NEW-entry
block (scan → eligible → rank → `executeServerShadowEntry` → LITE book cycle →
selection ledger) is gated on `getExecutorLease().ensureLeadership(nowMs, { force: true })`.
`runServerExitCycle` and reconciliation run **unconditionally**, so existing exposure
is never degraded.

A second forced ownership re-check runs immediately before each entry in the batch.

### 4.5 Fail-closed semantics
If ownership cannot be established (lease-store read/CAS error), the entry block is
skipped and the cycle records `EXECUTOR_OWNERSHIP_UNAVAILABLE: …`. There is **no
silent fallback to process-local ownership**. Exits continue.

### 4.6 Fencing / stale leader
A stale previous leader (generation N) that resumes after another instance reclaims
the expired lease (generation N+1) observes a different owner/generation on its next
forced read and is demoted before producing entries.

**Residual race (explicitly reported):** the window between a leader's final forced
ownership read and the in-memory/evidence commit of a single entry attempt. It is
bounded by one entry evaluation (milliseconds) because a forced read precedes every
entry. S1 does **not** claim a perfect distributed fence at the economic-effect
boundary; a fully fenced design belongs to S2/S3 (generation-stamped intent + broker
`client_order_id`).

### 4.7 SHADOW duplicate protection
- Single leader prevents concurrent entry cycles.
- The durable book is hydrated on restart, so a failover leader does not re-open
  positions already tracked.
- Close evidence is keyed `srv-${position.id}` and written with `INSERT OR REPLACE`;
  the Phase 3 recovery guard (`tradeEvidenceStore.hasOutcomeById`) refuses to
  resurrect an already-closed position.
- Broker idempotency is unchanged: the deterministic Alpaca `client_order_id` remains
  the broker-level at-most-once guarantee; the lease is an **additional** layer.

### 4.8 Observability
`getServerExecutorStatus().ownership` → `src/hooks/useAutoTraderServerState.ts` →
`ShadowBookPanel` line: `Executor: Leader` / `Standby` / `Ownership unavailable`
(with abbreviated owner + generation). No sensitive infrastructure identifiers.

## 5. Non-goals (S1)
Does not enable server LIVE entries, flip `ALPACA_SERVER_LIVE_EXITS`, persist the LIVE
arm, change browser LIVE behavior, change Alpaca order semantics, weaken account/risk
gates, or implement S2–S5.
