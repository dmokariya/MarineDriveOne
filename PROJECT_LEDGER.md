# MarineDrive Project Ledger

Compact source of truth for unfinished development work. Completed history lives in `docs/COMPLETED_LEDGER.md`; environment/market checks live in `docs/READINESS_CHECKLIST.md`.

## Rules (5 lines)

- Keep exactly one item marked `NEXT`; all others use `NOT_STARTED`, `IN_PROGRESS`, `FIXED_UNVERIFIED`, `BLOCKED`, or `DEFERRED`.
- Never reuse or renumber an ID. Move completed items to `docs/COMPLETED_LEDGER.md` after their named evidence passes.
- Each item stays within seven fields: priority, owner, status, problem, fix, evidence, files/dependency.
- Do not store secrets, account identifiers, trade records, test logs, or long explanations here.
- During fork renames (e.g. `ZERODHA_KITE_LIVE`→`ALPACA_LIVE`), every setter and checker must be renamed atomically. A split rename silently breaks the learning gate; `isTrustedLearningOutcome` will reject all Shadow outcomes with no visible crash.

## Current state snapshot (5 lines)

- **Active priority:** GG-005 — representative verified Shadow sample (BLOCKED_MIGRATION)
- **GG-MD-WS-002:** Alpaca WebSocket protocol correction (FIXED_UNVERIFIED; single NEXT) — liveness honesty landed: pre-first-data stall detection (`isStreamStalled`), status `lastDataAgeMs`/`ackedSubscriptionsCount`/`symbolLimit`/`symbolsTruncated`, client resets reconnect budget on healthy open, capped indefinite retry + SSE watchdog, and HTTP auto-poll now throttled only when the stream delivered a trusted tick in the last 5s. Needs US-market-hours live proof.
- **TS/lint:** `tsc --noEmit` 0 errors; `npm run build` green
- **Build:** 100/100 suites pass; `npm run lint` 0 errors
- **New this week:** GG-MD-RSK-001 option 100× multiplier risk fix (shares unit, greeks ×100, REDUCE in contracts)
- **New this week (2):** GG-MD-EXP-001 Shadow expiry-class breadth — WEEKLY/MONTHLY classified from contract's own OCC expiry; monthly SPY/QQQ candidates confirmed in Shadow pool
- **GG-MD-PORT-001 (2026-09-11):** golden ports from GoldenGate: GG-070 counterfactualExitBenchmarks, GG-071 profitGivebackLearning, GG-072 exitRoutinePolicy, G5b effectiveSampleSize (test only), GG-LR-08 learningProvenance registry — read-only/research-only, USD/US labels; suite 100/100, tsc/lint/build green; pushed auto (commit 51c02ce)
- **Known divergence:** ported giveback metadata not yet persisted in tradeEvidenceStore DDL (no column); `exitLearningResearch.ts` (protected) lacks GG's `suggestedExitRoutine` — flagged, not added
- **Live-order block hardened (2026-09-16):** `ALPACA_ENV=LIVE` may be set to use the live account for READ-ONLY account/data (incl. OPRA); real order placement stays blocked — `/api/alpaca/order` and `/api/alpaca/cancel` reject non-paper calls, `liveTradingBlocked` is always true, and the client LIVE toggle is blocked when the server is non-paper
- **Alpaca integration hardening (2026-09-16):** options endpoints corrected (`/v1beta1/options/snapshots`, trading-host `/v2/options/contracts`, OPRA entitlement probe, string-field coercion, `symbol`-not-`id` OCC); option symbols now fetched via `/api/alpaca/quotes`; broker-paper-as-Shadow misclassification fixed (`positionBook.isShadowBookPosition`); fabricated order latency replaced with measured/broker-derived values; timestamp precedence bug fixed; `extended_hours` forwarded. tsc/build/101 tests green; needs live Paper round-trip proof
- **GGMD reconciliation (2026-09-16):** doc-only review vs GG HEAD `2d69da9` at `docs/GOLDENGATE_TO_MARINEDRIVE_SYNC_2026-09.md` — 44 tasks classified (12 done, 17 partial, 3 GGMD-005/011/013/015/021/024/036..039 gaps, 2 deferred); new GGMD-045..047 research TODOs; GGMD-048..051 N/A/deferred. Top coded gaps: operator token signature verify, IST date bucketing on trusted evidence, EOD revisioning, strangle roll wire-up
- **Next action:** runtime readiness — Google-only terminal auth configured and active for operator@example.com; :3000 server rebuilt & restarted; see `docs/verification/RUNTIME_READINESS_2026-09-11.md` (operator: sign in with Google to unlock desk, verify Alpaca paper keys)

## Active items (one line each)

| ID | Status | Problem summary |
|---|---|---|
| GG-005 | BLOCKED_MIGRATION | Small/regime-concentrated sample cannot establish repeatable edge |
| GG-MD-WS-002 | FIXED_UNVERIFIED | WS layer: array-frame parsing, auth FSM, monotonic gap detection, bounded coalescing; liveness honesty (pre-data stall, status fields, reconnect budget reset, capped indefinite retry, SSE watchdog); needs live market-hours proof |
| GG-MD-ORD-001 | FIXED_UNVERIFIED | Alpaca order execution (entry/exit/reconciliation) wired into usePositionManager/useZerodhaKiteSync, gated by activeBrokerKind; needs live Paper round-trip proof |
| GG-MD-CLK-001 | FIXED_UNVERIFIED | Server clock: ET session extracted to shared server/utils/usMarketSession.ts, risk-state serves ET (IST shim dead); needs /v2/clock live proof |
| GG-MD-OPT-001 | FIXED_UNVERIFIED | OCC parser, contract/quote/chain endpoints, display-vs-ID separation done; test wired into runner; needs live options-feed runtime proof |
| GG-MD-FEED-002 | FIXED_UNVERIFIED | Shared trust gate across HTTP/stream; INDICATIVE blocked on both transports |
| GG-MD-RSK-001 | FIXED_UNVERIFIED | Option 100× multiplier: risk/greeks in share-equivalents, REDUCE returns whole contracts; option detection OCC-aware; net-delta gates rescaled to 300/600 |
| GG-MD-EXP-001 | FIXED_UNVERIFIED | expiryClass stamped from OCC embedded expiry (weekly vs monthly) across scanner/evaluator/signals; monthly ladders confirmed in Shadow pool; needs live options-feed proof |
| GG-MD-L10N-001 | BLOCKED | Fork-wide `*INR`→`*USD` identifier rename (127 identifiers / 1069 occurrences, 6 protected learning files, CSV export + server log schemas). Needs explicit approval for an atomic rename-only phase and backward-compatible readers for persisted/exported keys; must not change learning logic. Details: `docs/GOLDENGATE_TO_MARINEDRIVE_SYNC_2026-09.md` |

## Deferred items (table)

| ID | Owner | Reason |
|---|---|---|

## Fixed-unverified items (list)

- GGMD-035(a): operator token now cryptographically verified via `verifyGoogleIdToken` (`createRequireOperatorAuth`), fail-closed 503 on verifier outage, `test/operatorAuthSignature.ts` 6/6; live Google round-trip pending
- GG-047: `tradingPhilosophy.ts` survival-first objective wired; runtime enforcement pending
- GG-049: `strategyMandates.ts` versioned metadata attached; no formula changes
- GG-053 Unit 1: champion/challenger lifecycle committed; runtime proof pending
- GG-054: exit-learning research; research-only, never changes live exits
- GG-055: shadow exploration buckets; allocates into CORE/EXPLORATION/CHALLENGER
- GG-056: observability expansion; funnel metrics monitoring-independent
- GG-026: session CSV/JSON export; research-only, summary over verified outcomes only
- GG-029: Google-only terminal auth unified across main screen & terminal; verifies Firebase Auth & Google tokens via Identity Toolkit + certs; allowlist default operator@example.com; tests pass (5/5)
- GG-REG-01: `test/shadowLifecycle.ts` midnight flake fixed test-side (pinned mid-day IST clock; protected source untouched); full suite 82/82 green 2026-09-10
- GGMD-018a (2026-09-16): fabricated analytics removed from `regimeRouter.ts` — `rankUniverseOpportunities` no longer invents ADX 26.5/RVOL 1.65/mtf/breadth/win-rate 0.68/sample 42/Indian costs; now reports NOT-measured (0) with `INSUFFICIENT_DATA` verdict (new union member in types.ts); `DESTRUCTIVE_SETUPS_CATALOG` + `getSetupCombinationMatrix` historical stats zeroed and IST→ET (America/New_York) times; removed now-unused `calculateIndianFnoTransactionCosts` import. tsc/lint/build green. Remaining in-file residue is INR identifiers (accountCapitalINR/costINR) + NIFTY/HDFCBANK heavyweights in `calculateVolatilityScaledPosition`/`calculateDynamicExitPlan`/`calculateRelativeStrength` — that is GGMD-L10N-001 (BLOCKED) + GGMD-043 quarantine, not mock stats.
- GGMD-011 (2026-09-16): discrete order-lifecycle evidence ported + wired — `src/utils/orderLifecycleEvents.ts` (pure `computeOrderLifecycleEvents` diff: SUBMITTED/FILLED/PARTIAL_FILL/CANCELLED/REJECTED/EXITED from order-history snapshots; fire-and-forget `recordOrderLifecycleDiff`); `firestoreDurableStore.ts` gained `COLL_ORDER_LIFECYCLE_EVENTS` + `saveOrderLifecycleEventToFirestore`; `useAlpacaHttpSync.ts` invokes `recordOrderLifecycleDiff(prev, merged)` on each Alpaca order sync. Test `test/orderLifecycleEvents.ts`; wired into run-tests.mjs; tsc/lint/build green.
- GGMD-020a/031/035a/015 (2026-09-16): partial-completion batch — `keyMarketLevels.ts` IST(+330)→ET (ORB 09:30–09:45 ET via `etClock`; test updated); `useAutomaticEodSnapshot.ts` Asia/Kolkata 15:30 IST → America/New_York 16:00 ET (`getEtSessionClock`; eodAutomation test updated); `terminalAuth.ts` 503 no longer discloses env-var names; `firestoreDurableStore.ts` gained recursive `sanitizeForFirestore` (undefined→null / omit keys) applied at both setDoc boundaries + `test/firestoreUndefinedSanitization.ts`. tsc/lint/build green. Deferred: client/server `optionEngine` CE/PE/NFO + 24800 defaults + India option specs (whole GGMD-020/043 rewrite); GGMD-013 guard suite blocked on GGMD-006 non-destructive resets.
- GGMD-002a/003a (2026-09-16): honest regime engine ported from GoldenGate — `src/types/regimeTypes.ts`, `src/utils/regimeHysteresis.ts`, `src/utils/marketRegimeClassifier.ts`, `src/utils/regimeSnapshot.ts` (honest producer: fail-closed UNCERTAIN/UNKNOWN, per-symbol hysteresis); `regimeRouter.ts` `classifyAndRouteRegime` refactored to delegate to `buildRegimeSnapshot` + new `routeStrategyFromRegime` (removed hardcoded 80/90/85/88/92 confidences + Hurst routing + fabricated `met:true` RVOL/retest/oscillator → `NOT_MEASURED`); tests `marketRegimeClassifier`/`regimeHysteresis`/`regimeSnapshot`/`regimeInsufficientData` updated; tsc/lint/build green.
- GGMD-036/037/038/039 (2026-09-16): startup/deploy reliability ported from GoldenGate — `server/routes/diagnosticRoutes.ts` (bounded NDJSON crash recorder `/api/diagnostics/crash`, unauthenticated+sendBeacon, 500-entry rotation, sanitized; wired in server.ts); `index.html` (pre-mount crash armor + bootstrap stage machine + cold-start watchdog + stale-bundle self-heal + splash, rebranded MD); `src/main.tsx` (bootstrap stage signaling: main-executing/react-mounted, watchdog cancel, crash-overlay dismiss); `src/components/TerminalHeader.tsx` (matchMedia addEventListener/addListener fallback). Test `test/diagnosticRoutes.ts` (sanitization + rotation cap); wired into run-tests.mjs. tsc/lint/build green. Deviation: omitted `operatorEmail` from crash entry (PII). Remaining cluster-13 gap: clean `npm ci` prod-start verification (GGMD-041) still pending. GGMD-039 (cache policy) also closed: server.ts now serves `/assets` immutable (1y), other dist maxAge 1h, missing-asset 404 guard, index.html no-cache/no-store.
- GGMD-011a/012a (2026-09-16): evidence-integrity leaf modules + stamp wired — `src/utils/inFlightGate.ts` (bounded in-flight dedupe gate) + `src/utils/evidenceConfigFreeze.ts` (evidence-config generation freeze/versioning); `outcomeProvenance.ts` now stamps `evidenceConfigVersion` (MD-EVIDENCE-CONFIG-V1) on every outcome via `buildOutcomeProvenanceStamps` (called at runtime from `quantMemory.ts:453`, not just tests). Tests green. Deliberately NOT wired: `validateProvenance`/`generationsCompatible` production call sites — their only sane enforcement point is the PROTECTED learning-eligibility/trusted-outcome path (`learningEligibility`/`isTrustedLearningOutcome`), which ENGINEERING.md forbids touching; flagged for explicit approval, not silently skipped. The larger evidence files (candidateEvidence/executionQualityEvidence/forwardEvidenceLearning/eodEvidenceReport) are NOT ported — coupled to protected learning files + India modules; need MD-native building (GGMD-004/031/045).
- GG-MD-PAR-001 (2026-09-17): production-parity + data-durability audit fixes — `server.ts` PORT reads `process.env.PORT` (Cloud Run cold-start) + SIGTERM/SIGINT flush deferred SQLite writes (exported `flushDatabaseDeferred`); `optionAnalyticsRoutes` now `requireTerminalAuth`; removed orphaned `/api/quant/rejected-candidates` fire-and-forget (dead — no server route, silently 404'd, no consumer); `recordClosedTradeToJournal` returns null when the localStorage journal write fails → SHADOW exit now FAIL-CLOSED (position stays open + 15s retry in `usePositionManager`; LIVE exit surfaces the failure via `alpacaExitExecution` instead of silent zeroed PnL); journal date keys `getISTDateStr`/`getTodayISTDateString` now ET (`America/New_York`, matching `istClock`→`etClock` aliasing). 112/112 tests, tsc/lint/build green.
- GG-008: live broker fills: blocked until ≥30 verified Shadow trades + pilot sign-off
- GG-FUT-01: futures execution: intentionally deferred; discovery/reporting remains

## Historical narrative moved to git commits

All detailed explanations, timestamps, and rationale are preserved in git history. This ledger tracks only current actionable items. Use `git log --oneline` or `git show <commit>` for full history.