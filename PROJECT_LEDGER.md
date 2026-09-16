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
- GG-007: static IPv4 broker egress IP: deferred during Shadow phase
- GG-008: live broker fills: blocked until ≥30 verified Shadow trades + pilot sign-off
- GG-FUT-01: futures execution: intentionally deferred; discovery/reporting remains

## Historical narrative moved to git commits

All detailed explanations, timestamps, and rationale are preserved in git history. This ledger tracks only current actionable items. Use `git log --oneline` or `git show <commit>` for full history.