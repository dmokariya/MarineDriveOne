# MarineDrive — Deep End-to-End Runtime Integrity Audit (2026-09)

> Research-only audit, then phased fixes. Findings are evidence-based (file:line).
> Runtime-only claims remain `FIXED_UNVERIFIED` until a real Alpaca/Cloud Run run proves them.

## Ownership map (as implemented)

| Concern | Authoritative owner |
|---|---|
| Browser AutoTrader loop | `src/hooks/useAutoTraderEngine.ts` (2.5s), mounted in `App.tsx` |
| Server AutoTrader loop | `server/autoTraderExecutor.ts` `startServerExecutorLoop` (3s) |
| Desired RUNNING intent | `server/autoTraderState.ts` (disk-persisted) |
| Scanner | both (browser + server) |
| Entry executor | browser; server owns SHADOW when `desiredRunning` |
| Exit manager | both, disjoint books (browser `usePositionManager`, server executor) |
| Reconciliation loop | **none in production** (`reconcileBrokerState` tests only) |
| Heartbeat | both write one server field |
| Watchdog | `server/autoTraderState.ts` (10s) |
| Equity WS | `server/utils/alpacaStream.ts` hub (SSE to browser) |
| Options WS | none (REST snapshots only) |
| Connection state | server `server/alpacaConnectionState.ts` + 3 browser pollers |
| Adapter | server singleton `getAlpacaServerAdapter()` |
| Credential resolver | `server/credentialStore.ts` + adapter hydration |
| Evidence writer | browser journal + server `recordOutcomeToDb` |
| Learning updater | `server/learningScheduler.ts` (15m, market-hours) |

## Findings

### CRITICAL

| ID | Area | Root cause | Files |
|---|---|---|---|
| MD-ACK-01 | Mobile kill switch | `POST /api/server/kill-switch` requires `x-google-id-token`; the mobile caller sends only terminal headers → 401 in non-test runtime. | `src/components/MobileOperatorDashboard.tsx:149-181`, `server/operatorAuth.ts:71-75`, `src/utils/authSession.ts:110-121` |
| F-01 / MD-EXEC-05 | Reconciliation | `reconciliationReport` state is declared but `setReconciliationReport` is never called; Live auto-entry permanently paused (`reconciliationAllowsLive(null)===false`). | `src/hooks/useAlpacaHttpSync.ts:154`, `src/hooks/useAutoTraderEngine.ts:207`, `src/utils/reconciliationHealth.ts:3-7` |
| MD-EXEC-01 | Desired-state ownership | `isAutoTrading` defaults false and an unguarded mount effect POSTs `running:false`, stopping the server executor after reload. | `src/App.tsx:198,436-442`, `src/hooks/useAutoTraderServerState.ts:80-96` |

### HIGH

| ID | Area | Root cause | Files |
|---|---|---|---|
| MD-ACK-02 | Emergency stop | Desktop kill switch only sets local state + exits; never calls server kill switch, never disarms LIVE, never cancels pending orders. | `src/App.tsx:700-729`, `src/components/EmergencyStopModal.tsx:83-94` |
| MD-ACK-03 | Action acknowledgement | `syncDesiredState` ignores `res.ok`; emergency STOP reports success before server confirmation. | `src/hooks/useAutoTraderServerState.ts:80-96` |
| MD-EXEC-02 | Heartbeat ownership | One heartbeat field written by two executors; watchdog can report RUNNING while server executor is dead. | `src/hooks/useAutoTraderEngine.ts:163-185`, `server/autoTraderState.ts:189-231` |
| MD-EXEC-03 | Single-executor gate | `serverExecutorActive` ignores `serverExecutor.active` and is never cleared on fetch failure. | `src/App.tsx:408-412`, `src/hooks/useAutoTraderServerState.ts:58-68` |
| MD-EXEC-04/F-18 | Split position books | Browser and server each own a Shadow book; no merge/handoff. | `server/autoTraderExecutor.ts:106`, `src/App.tsx:265-272`, `src/hooks/useAlpacaHttpSync.ts:662-685` |
| ADAPTER-1 | Adapter ownership | `verificationRoutes` captures one adapter at registration; never re-hydrated → verification dead with vault-only creds. | `server/routes/verificationRoutes.ts:25`, `server/verification/recipes.ts:26` |
| ADAPTER-2 | Adapter ownership | 8s boot-hydration race + captured closure `adapter` in routes → order path can use stale env adapter. | `server.ts:198-218`, `server/routes/alpacaRoutes.ts:178,201` |
| FEED-1 | Options trust gate | `mapAlpacaOptionSnapshot` bypasses `isQuoteTrusted`; no bid>0/ask>0/ask>=bid check; provenance from entitlement flag. | `server/alpacaQuoteMapping.ts:163-245` |
| FEED-2 | Silent downgrade | OPRA→indicative fallback is silent; response still labeled OPRA. | `server/adapters/alpacaAdapter.ts:762-793`, `server/alpacaQuoteMapping.ts:232-234` |
| FEED-5/6 | Forced live labels | `quoteSource` forced `ALPACA_LIVE`; scanner stamps `ALPACA_LIVE` from any positive lastPrice and fabricates timestamps. | `src/hooks/useAlpacaHttpSync.ts:359,411,586`, `src/utils/quant/signalScanner.ts:116-119,205` |
| FEED-8 | Quote plumbing | HTTP poll passes the quotes array where a Record is required → position P&L/signal/replay updates no-op. | `src/hooks/useAlpacaHttpSync.ts:376-408,421,473,501,586` |
| PAPERLIVE-1 | UI truth | Modal success banner uses client `envChoice`, not server-returned environment. | `src/components/AlpacaConnectionModal.tsx:159-181`, `server/routes/alpacaRoutes.ts:248-297` |
| PAPERLIVE-2 | LIVE arming | Credential save/delete never `disarmLive()`; an arm survives a credential/environment swap. | `server/routes/alpacaRoutes.ts:234-382`, `server/liveArmStore.ts:41-57` |
| F-02 | Reconciliation | Manual sync drops local-only LIVE positions with no closure/outcome; broker orphans imported unmanaged. | `src/hooks/useAlpacaHttpSync.ts:645-713`, `src/utils/positionRiskGuardian.ts:36-42` |
| F-03/F-14 | Exits | LIVE exit reservation never released on non-fill; `HOLD`/`EXPIRED` exit outcome has no handler. | `src/hooks/usePositionManager.ts:91-113`, `src/utils/alpacaExitExecution.ts:143-155` |
| F-04 | Idempotency | Timeout treated as REJECTED without broker reconcile; retry can duplicate an order. | `src/utils/alpacaEntryExecution.ts:209-232`, `server/adapters/alpacaAdapter.ts:398-432` |
| F-08 | Exits/durability | LIVE positions only risk-managed while a browser tab is open. | `src/hooks/usePositionManager.ts:68-114`, `server/autoTraderExecutor.ts:633-642` |
| F-10 | Restart durability | Server executor positions/outcomes on ephemeral disk, not Firestore → lost on instance replacement. | `server/autoTraderExecutor.ts:49-50,138-189`, `server/persistenceHealth.ts:114-117` |
| CRED-1 | Credential revoke | Vault `delete()` ignores `deleteDurableJson` result; route reports success → credential can resurrect on restart. | `server/credentialVault.ts:271-273`, `server/durableServerState.ts:146-160` |
| CRED-2 | Stale restore | `loadDurableJson` falls back to a stale local mirror on any Firestore read error. | `server/durableServerState.ts:116-127` |
| MD-SEC-01 | Auth | Ephemeral terminal secret auto-provisioned; documented fail-closed contract not honored. | `server.ts:50-58`, `server/terminalAuth.ts:43-50` |

### MEDIUM

| ID | Area | Root cause | Files |
|---|---|---|---|
| MD-EXEC-07 | Continuity | All server loops `unref()`'d; scale-to-zero stops execution. Needs `min-instances=1` or scheduler. | `server/autoTraderExecutor.ts:783-789`, `server/autoTraderState.ts:289-301` |
| ADAPTER-3 | Diagnostics | `/diagnose` mixes captured adapter with singleton canonical state. | `server/routes/alpacaRoutes.ts:438-455` |
| CRED-3/4/5 | Precedence | Vault "configured" ignores key resolution; DELETE leaves env creds active; local file can shadow empty vault. | `server/credentialStore.ts:305-320`, `server/credentialVault.ts:125-164` |
| CRED-6 | Security | Server resolver accepts `VITE_*` aliases (client-inlined). | `server/adapters/alpacaAdapter.ts:103-119` |
| PAPERLIVE-3 | Endpoint | Env `APCA_API_BASE_URL` not allow-listed. | `server/adapters/alpacaAdapter.ts:134-142` |
| CONN-1/2/3 | Connection truth | Header/modal/ticker use different derivations; ticker session has no holiday calendar. | `AlpacaConnectionHeader.tsx:152-173`, `LiveTickerBar.tsx:63`, `marketProfile.ts:105-176` |
| TIME-2 | Calendar | `/api/alpaca/v2/calendar` derives `isTradingDay` from intraday status → future days non-trading after 20:00 ET. | `server/routes/alpacaRoutes.ts:843-858` |
| TIME-3 | Calendar | Holiday registry ends 2026; no early-close days. | `server/utils/usMarketSession.ts:26-34`, `src/utils/usTradingCalendar.ts:8-16` |
| TIME-5 | Freshness | 3s/10s/60s staleness thresholds inconsistent; missing timestamp replaced with `Date.now()`. | `useAlpacaHttpSync.ts:425-427`, `shadowEvidence.ts:5`, `alpacaQuoteMapping.ts:77` |
| F-05/F-06 | Order states | COMPLETE without fill details booked with fallback qty/price; partial fills leave permanent PENDING. | `alpacaOrderApi.ts:68-89`, `alpacaEntryExecution.ts:126-207` |
| F-07 | Idempotency | `deriveExecutionAttemptId` has no time/nonce → re-entries rejected, param changes duplicate. | `alpacaAdapter.ts:414-432` |
| F-11 | Evidence | Force-remove journals a closure without broker-flat confirmation. | `usePositionManager.ts:577-599` |
| F-12/F-13 | Duplicate exits | Manual/kill-switch exits bypass `exitsInFlight`; EXIT button guarded by state not ref. | `PositionsTable.tsx:268-291`, `usePositionManager.ts:91-93,419` |
| F-15 | Evidence integrity | Evidence endpoints accept client-supplied verification fields. | `tradeEvidenceRoutes.ts:69-128` |
| F-16 | Reconciliation | Pre-live check only tests HTTP success, not position/order parity. | `AutoTraderConfirmModal.tsx:111-156` |
| F-17 | Stale quotes | REST `isLtpAvailable` has no age check; live exit prices at `pos.currentPrice`. | `useAlpacaHttpSync.ts:384-399`, `alpacaExitExecution.ts:39-46` |
| MD-ACK-04 | Mode wiring | AutoTrader confirm modal's mode selection doesn't change trading mode. | `TerminalModalHost.tsx:181-199` |
| MD-ACK-05 | Revoke UX | "Clear keys" always reports success regardless of server result. | `AlpacaConnectionModal.tsx:235-254` |
| MD-ACK-06 | Disarm | Returning to SHADOW disarms fire-and-forget; UI can show SHADOW while server still armed. | `App.tsx:562-565` |
| MD-CFG-01 | Config | `showCapacityReport` prop wired to the wrong flag. | `App.tsx:897` |
| MD-SEC-02/03/04 | Security | Hardcoded default operator always authorized; LIVE arm/credential endpoints lack operator auth; revoke doesn't disarm. | `operatorAuth.ts:11,22-25`, `alpacaRoutes.ts:234,366,418` |

### LOW
- CONN-5 dead canonical phases; CONN-6 header fallback derivation; TIME-6 `hour12` vs `hourCycle`; TIME-7 IST wording; FEED-9 option symbols consume client stream cap; FEED-10 fabricated OHLC in stream quotes; FEED-11 INDICATIVE banner first-quote-only; F-19 dead `inFlightGate`; F-20 Zerodha/India provenance labels; MD-ART-01 legacy India seeds tracked; MD-ART-03 `state.json` staleness.

## Positive (verified)
- LIVE arm is in-memory/expiring and never persisted; restart lands SHADOW.
- Broker secrets server-side only; config/account/diagnose return masked data.
- Trusted learning gate (`shadowEvidence.ts`) intact; watchlist observations never become verified outcomes.
- Server executor is SHADOW-only (no server-side real orders).
- `firestore.rules` default-deny blocks client reads of the vault collection.
- Fresh deployment starts SHADOW/stopped; top-level seeds are zeroed.

## Fix plan (dependency-aware)

**Phase 1 — execution ownership / duplicate-order / environment safety**
- MD-EXEC-01 (no STOP on mount; hydrate running intent)
- MD-EXEC-03 (require `serverExecutor.active`; age out stale)
- MD-ACK-01 (mobile kill switch sends fresh Google ID token)
- MD-ACK-02/03 (desktop emergency stop awaits server kill switch + disarm; `syncDesiredState` returns success)
- PAPERLIVE-2 (disarm on credential save/delete)

**Phase 2 — clock / session / feed / quote truth**
- TIME-2 (calendar `isTradingDay` from date facts)
- FEED-3 (stock snapshots send `feed`)
- FEED-8 (pass quotes Record to lookups)
- PAPERLIVE-1 (modal uses server-returned environment)
- FEED-1/2 (option trust gate + propagate actual feed used)

**Phase 3 — credentials / adapter / connection / restart truth**
- ADAPTER-1/2/3 (resolve singleton at call time; no captured adapter)
- CRED-1/2 (revoke result; fail-closed on Firestore read error when configured)
- CONN consolidation (single canonical poller)

**Phase 4 — reconciliation / order / exit durability**
- F-01 (produce a real reconciliation report)
- F-02/F-11 (broker truth before closure; phantom/orphan handling)
- F-03/F-14 (release LIVE exit reservation; handle HOLD/EXPIRED)
- F-04/F-07 (reconcile-before-retry; per-attempt nonce)
- F-10 (durable server-executor state)

**Phase 5 — UI / action / config / evidence honesty**
- MD-ACK-04/05/06, MD-CFG-01, CONN-1/2/3, evidence-endpoint server derivation (F-15).

## Status

- **Phase 1 — implemented:**
  - MD-EXEC-01: `App.tsx` hydrates the running flag from the server's persisted intent and no longer POSTs a STOP on mount (`explicitRunningIntentRef`/`hydratedRunningIntentRef`).
  - MD-EXEC-03: `serverExecutorActive` now requires `serverExecutor.active === true`; `useAutoTraderServerState` clears the cached status after 3 consecutive poll failures.
  - MD-ACK-03: `syncDesiredState` now throws on a non-OK response; the sync effect and emergency handler surface failures.
  - MD-ACK-01: mobile kill switch sends a fresh `x-google-id-token` via `getOperatorAuthHeaders()`.
  - MD-ACK-02: desktop emergency stop awaits the server kill switch, disarms LIVE, and confirms the AutoTrader STOP before dispatching exits; the modal stays open and shows the failure if the halt is not acknowledged.
  - PAPERLIVE-2: credential save/delete now `disarmLive()`.
  - CRED-1: vault `delete()` throws when the durable delete fails (no false "revoked").
  - CRED-2: `loadDurableJson` fails closed on a Firestore read error instead of restoring a stale local mirror.
  - Tests: `test/operatorAuthHeaders.ts`; full suite 152/152; lint/build green.
- **Phase 2 — implemented:** TIME-2 calendar uses date facts; FEED-3 stock snapshots send `feed`; FEED-1 option trust gate requires two-sided bid/ask and honest provenance; FEED-8 quote lookups/replay use the quotes Record and trusted-only ticks; FEED-5 `quoteSource` derived from trusted quotes; PAPERLIVE-1 modal reports the server-resolved environment.
- **Phase 3 — implemented:** CRED-6 `VITE_*` aliases removed; PAPERLIVE-3 env base URL allow-listed; ADAPTER-1 verification uses the live singleton; ADAPTER-3 diagnose uses one adapter for both halves; ADAPTER-2 boot hydration is awaited deterministically before routes capture the adapter.
- **Phase 4 — implemented (partial):** F-03/F-14 LIVE exit reservation released on terminal non-fill and a `HOLD` branch retries after a bounded backoff.
- **Phase 5 — implemented (partial):** MD-ACK-05 clear-keys checks the server result; MD-ACK-06 SHADOW disarm is awaited/confirmed; MD-CFG-01 `showCapacityReport` wired to its own flag.
- **Second pass — implemented:** F-05 (entry COMPLETE without verified fill details no longer books a position); F-06 (entry poll exhaustion marks the order unresolved instead of silent PENDING); F-12 (synchronous double-click gate on the manual EXIT button); MD-ACK-04 (AutoTrader confirm modal applies the selected trading mode before starting); TIME-5 (scanner only treats trusted `ALPACA_LIVE` quotes as live; no fabricated timestamps); TIME-6 (`hourCycle:'h23'`); TIME-7 (ET wording); TIME-3 (2027 holidays + explicit early-close sessions).
- **Third pass — implemented:** F-01 (a REAL reconciliation report is now built from local-vs-broker truth on every sync + a quiet 30s reconcile; clean ⇒ Live allowed, discrepancies ⇒ paused); F-10 (server-executor open positions/counters persisted through the durable store, hydrated durably at boot); MD-ACK-08 (removed the fabricated "88.4% Monte Carlo" and Zerodha branding from the order-result modal); MD-ACK-07 (basket modal states it is a research preview, not a routed order).
- **Fourth pass — implemented:**
  - F-13 centralized exit gate: `handleExitPosition` owns one synchronous reservation for guardian + manual + linked exits (idempotent), released for SHADOW in `finally`; LIVE released on terminal non-fill/HOLD.
  - F-11 broker-truth-before-closure: force-remove refuses to journal a closure while the broker still holds the position; persistence failure is surfaced (MD-ACK-09).
  - F-16 pre-live parity: the AutoTrader confirm modal compares local LIVE count vs broker positions and fails the check on mismatch (not just HTTP success).
  - F-04 exit/entry reconcile-before-retry: a placement error queries recent broker orders before releasing/marking rejected, so a transport error cannot duplicate an order.
  - MD-ACK-10: partial entry fills book the filled portion (reduced quantity) instead of losing exposure.
  - MD-EXEC-02: heartbeats are tagged `server`/`browser`; the watchdog judges server-executor liveness from the SERVER heartbeat so an open tab cannot mask a dead server executor.
  - MD-SEC-03: credential mutation and LIVE arm are operator-gated (terminal + fresh Google identity); the client sends `getOperatorAuthHeaders()`.
  - CONN-2: the ticker uses the holiday-aware server session, ending the holiday disagreement with the header.
  - F-20 (partial): `MANUAL_CLOSED_ON_KITE_APP` → `MANUAL_CLEARED_DESK`.
- **Fifth pass — implemented:**
  - F-02 phantom-closure: local-only LIVE positions are surfaced (log + alert) and broker truth wins.
  - F-17: REST `isLtpAvailable` requires freshness; missing timestamps are treated as stale (no fabricated "now").
  - F-07: per-logical-attempt nonce threaded client→server so legitimate re-entries get unique ids while a single attempt's retries reuse one id.
  - CONN-1/3: the modal and ticker consume the canonical connection/stream state (one derivation); CONN-4/MD-EXEC-09: AutoTrader status polling is coalesced across consumers.
  - FEED-9: option symbols filtered from the client stream set; FEED-11: the INDICATIVE banner inspects all quotes.
  - CRED-3/4/5: malformed direct vault key no longer selects the vault; DELETE reports a still-active env credential; a configured durable store is not shadowed by the local file.
  - PAPERLIVE-4/5: dashboard link follows the environment; modal precedence text corrected.
  - Housekeeping: CONN-6 header shows SYNCING (not "KEYS MISSING") before config loads; legacy India seeds untracked + gitignored.
  - MD-EXEC-04: server-side Shadow book count surfaced in the ticker.
  - MD-CFG-02: settings save reports staged (not-yet-wired) preferences honestly.
  - MD-EXEC-07: documented min-instances=1 / Cloud Scheduler requirement.
  - MD-SEC-01/02: terminal auth and operator allowlist now **fail closed** on a deployment with no secret/allowlist (local dev still auto-provisions).
  - F-08: durable server-side LIVE position metadata + sync route + an observability monitor that alerts on stop/target breaches with no browser. **Automatic server-side LIVE exit placement is intentionally NOT implemented** (`placementImplemented: false`) — it is a real-money surface needing a dedicated tested phase.
- **Sixth pass — implemented:**
  - **F-08 placement:** `server/liveExitMonitor.ts` now places a reduce-only market exit on a stop/target breach when `ALPACA_SERVER_LIVE_EXITS=true` (default OFF), gated by live-arm + live adapter, with a per-symbol cooldown, broker open-order dedupe, broker-position flat check, and removal of exited symbols from the monitored set. Alert-only when the flag is off.
  - **F-15 server-derived corroboration:** `server/quoteObservationRegistry.ts` records every trusted (ALPACA_LIVE) quote the server serves (bounded, 12h TTL); `/api/evidence/record` downgrades a client's `VERIFIED_SHADOW` claim to `UNVERIFIED_SHADOW` when the server never observed a trusted quote for that symbol. Archival `hydrate-from-firestore` is unaffected.
- **Still remaining:**
  - FEED-10 (stream quote OHLC fallback) — low priority; client prefers HTTP OHLC.
  - Runtime proof for every `FIXED_UNVERIFIED` item (F-08 placement especially).
- Tests: `marketSessionCache`, `alpacaFeedSelection`, `operatorAuthHeaders`, `alpacaReconciliationReport`, `runtimeIntegrityExtras`. Full suite 154/154; lint/build green.
- Any item requiring real Alpaca/Cloud Run proof is `FIXED_UNVERIFIED`.
