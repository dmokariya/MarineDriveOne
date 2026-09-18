# MarineDrive Project Ledger

Compact source of truth for unfinished development work. Completed history: `docs/COMPLETED_LEDGER.md`. Detailed `FIXED_UNVERIFIED` record: `docs/FIXED_UNVERIFIED_LEDGER.md`. Environment/market checks: `docs/READINESS_CHECKLIST.md`. Full rationale: git history.

## Rules (5 lines)

- Keep exactly one item marked `NEXT`; all others use `NOT_STARTED`, `IN_PROGRESS`, `FIXED_UNVERIFIED`, `BLOCKED`, or `DEFERRED`.
- Never reuse or renumber an ID. Move completed items to `docs/COMPLETED_LEDGER.md` after their named evidence passes.
- Each item stays within seven fields: priority, owner, status, problem, fix, evidence, files/dependency.
- Do not store secrets, account identifiers, trade records, test logs, or long explanations here.
- During fork renames (e.g. `ZERODHA_KITE_LIVE`→`ALPACA_LIVE`), every setter and checker must be renamed atomically. A split rename silently breaks the learning gate; `isTrustedLearningOutcome` will reject all Shadow outcomes with no visible crash.

## How to read this file

For a `TARGETED_FIX`, read the `NEXT` line and the Active items table only. Do not read the archive or history unless the task is that specific item.

## Current state snapshot

**NEXT:** runtime verification (Phase 4) — configure Alpaca Paper/paid-feed creds + Cloud Run min-instances=1, sign in with the allowlisted Google operator, START AutoTrader (SHADOW), close the browser, and confirm `/api/autotrader/status` keeps advancing server-side cycles (`serverExecutor.lastCycleAtMs`/`openPositionCount`) and a closed Shadow trade lands in `/api/trade-evidence/outcomes`. Then run "Runtime Verification → Run due checks" during US regular hours so `FIXED_UNVERIFIED` recipes self-promote. See `docs/DEPLOYMENT_TODO.md` §4a/4c + `docs/READINESS_CHECKLIST.md`.

- **Active priority:** GG-005 — representative verified Shadow sample (BLOCKED_MIGRATION)
- **Build/TS:** `tsc --noEmit` 0 errors; `npm run lint` 0 errors; `npm run build` green; suite 145/145
- **GG-MD-WS-002 (FIXED_UNVERIFIED):** stream liveness honesty landed (pre-data stall, reconnect budget reset, capped retry, SSE watchdog); needs US-market-hours live proof
- **GG-MD-CONTINUITY-001 (2026-09-18, FIXED_UNVERIFIED):** app-open no-idle + ops batch; needs device/live observation
- **GG-ZERO-IDLE-02 (2026-09-18, FIXED_UNVERIFIED):** server-side AutoTrader executor (SHADOW-only); needs deployed warm-instance runtime proof
- **New this week:** GG-MD-RSK-001 option 100× multiplier risk fix; GG-MD-EXP-001 Shadow expiry-class breadth
- **GG-MD-PORT-001 (2026-09-11):** golden ports GG-070/071/072, effectiveSampleSize, GG-LR-08; research-only, USD/US labels
- **Known divergence:** ported giveback metadata not persisted in tradeEvidenceStore DDL; `exitLearningResearch.ts` lacks GG's `suggestedExitRoutine` (protected, flagged)
- **Live-order block (2026-09-16):** `ALPACA_ENV=LIVE` may be used for read-only account/data; real order placement stays paper-only (`liveTradingBlocked` always true)
- **Alpaca integration hardening (2026-09-16):** options endpoints corrected, OPRA entitlement probe, misclassification + timestamp fixes; needs live Paper round-trip proof
- **GGMD reconciliation (2026-09-16):** doc review vs GG HEAD `2d69da9` in `docs/GOLDENGATE_TO_MARINEDRIVE_SYNC_2026-09.md` (44 tasks classified)
- **Swing expansion (2026-09-17):** GG-SWINGLAB-002 research-only; needs live Alpaca screener entitlement + real scan proof
- **UI feedback/perf audit (2026-09-18):** Phases A–E done; backlog in `docs/UI_PERFORMANCE_AND_FEEDBACK_AUDIT.md`
- **Operational hardening (2026-09-18/19):** diagnostics, live-arm store, server AutoTrader continuity, alert pipeline, Operations Center, mobile dashboard; details in git
- **Actionable backlog DONE (2026-09-17):** remaining is Phase-4 runtime proof, GGMD-L10N-001, GGMD-012, clean `npm ci` prod-start
- **Next action:** runtime readiness — Google-only terminal auth active; see `docs/verification/RUNTIME_READINESS_2026-09-11.md`

## Active items (one line each)

| ID | Status | Problem summary |
|---|---|---|
| GG-ZERO-IDLE-02 | FIXED_UNVERIFIED | Server-side AutoTrader executor (US/Alpaca): `server/autoTraderExecutor.ts` + `server/serverQuoteProvider.ts` + `server/alpacaQuoteMapping.ts` run the canonical scan/entry/exit engine on the existing Node process with no browser. SHADOW-only (LIVE stays browser/ARM-gated); persists/hydrates open Shadow positions across restart; writes one `VERIFIED_SHADOW` outcome per close to the server evidence store; browser yields AUTO dispatch while the server is reachable (`useAutoTraderEngine.serverExecutorActive`). Evidence: `test/serverAutoTraderExecutor.ts` 4/4, full suite 143/143, tsc/build green. Needs deployed warm-instance runtime proof (close-browser cycle continuation + a real Alpaca-feed round trip). |
| GG-MD-ALP-CRED-001 | FIXED_UNVERIFIED | Alpaca 24/7 connectivity and credential persistence: multi-source credential resolution (Config > Env > Stored File `data/alpaca_credentials.json`), REST endpoints (`POST/DELETE /api/alpaca/credentials`), masked key + source diagnostics, clickable status badges and `AlpacaConnectionModal` for 24/7 visibility even when markets are off. Evidence: `test/alpacaCredentialsPersistence.ts` 5/5, `test/alpacaHeartbeat.ts` passed, suite 143/143, tsc/build green. **2026-09-18 wiring fix:** modal sent retired `x-terminal-session`/`terminal_session_token` instead of the canonical `getTerminalAuthHeaders()` (`x-terminal-token`/`Authorization`), so every save/diagnose call 401'd with a generic "Failed to authenticate" even with valid keys; modal now uses canonical headers and surfaces `data.message`. Evidence: `test/alpacaConnectionModal.ts` 3/3, `tsc --noEmit` 0 errors, `npm run build` green. Needs live Paper save proof. **Known behavior:** credential priority is Config > env > file, so any `ALPACA_API_KEY/SECRET` (or `ALPACA_ENV`) in `.env` overrides the modal-saved file and pins the endpoint; local `.env` keys commented out so the modal is authoritative. `alpacaAdapter.ts` credential file path also hardcodes `process.cwd()/data` instead of honoring `MARINEDRIVE_DATA_DIR`/`GOLDENGATE_DATA_DIR` (latent). **2026-09-18 clear fix:** browser-saved keys resolve as `DURABLE` (not `FILE`), but the clear button only rendered for `FILE`, so the operator could not forget keys and re-enter (e.g. PAPER→LIVE). Button now shows for `FILE`/`DURABLE` (env-managed keys excluded) and is relabeled "Clear Stored Keys"; `test/alpacaConnectionModal.ts` 9/9, `tsc --noEmit` 0 errors, `npm run build` green. Still needs live PAPER→LIVE save proof. |
| GG-MD-CONTINUITY-001 | FIXED_UNVERIFIED | App-open no-idle + operator monitoring: `useStableInterval` foreground catch-up (visibilitychange → one immediate cycle) wired into `useAutoTraderEngine`/`usePositionManager`; mobile dashboard now renders on phones (`block lg:hidden`, was `hidden sm:block`), real server kill switch (`POST /api/server/kill-switch` + AutoTrader STOP), START/STOP + real Alpaca P&L/equity, all touch targets ≥44px; server AutoTrader RECOVER alert + server-side kill-switch alerts; legacy Zerodha OAuth intercept removed from `App.tsx`; `executionModel.winRateByLiquidity` no longer publishes a fabricated 0% (UNAVAILABLE). Evidence: `test/automationTickReliability.ts` 8/8 (incl. catch-up), suite 143/143, tsc/build green. Needs device/viewport + live market-hours observation. |
| GG-005 | BLOCKED_MIGRATION | Small/regime-concentrated sample cannot establish repeatable edge |
| GG-MD-WS-002 | FIXED_UNVERIFIED | WS layer: array-frame parsing, auth FSM, monotonic gap detection, bounded coalescing; liveness honesty (pre-data stall, status fields, reconnect budget reset, capped indefinite retry, SSE watchdog); needs live market-hours proof |
| GG-MD-ORD-001 | FIXED_UNVERIFIED | Alpaca order execution (entry/exit/reconciliation) wired into usePositionManager/useZerodhaKiteSync, gated by activeBrokerKind; needs live Paper round-trip proof |
| GG-MD-ORD-002 | FIXED_UNVERIFIED | App-placed LIVE Alpaca fills booked no position: `normalizeAlpacaOrderStatus` set `fillDetailsVerified` only when `filled_qty`/`filled_avg_price` were JS `number`, but Alpaca REST returns them as JSON **strings**, so every genuine fill was treated as unverified and `alpacaEntryExecution.ts:152` refused to book (repeated same-symbol re-entries, no Positions row). Now coerces parseable numeric strings while still failing closed on absent/blank/zero fields. Evidence: `test/alpacaOrderApi.ts` 8/8, `tsc --noEmit` 0 errors; needs live Paper round-trip proof. |
| GG-MD-CLK-001 | FIXED_UNVERIFIED | Server clock: ET session extracted to shared server/utils/usMarketSession.ts, risk-state serves ET (IST shim dead); needs /v2/clock live proof |
| GG-MD-OPT-001 | FIXED_UNVERIFIED | OCC parser, contract/quote/chain endpoints, display-vs-ID separation done; test wired into runner; needs live options-feed runtime proof |
| GG-MD-FEED-002 | FIXED_UNVERIFIED | Shared trust gate across HTTP/stream; INDICATIVE blocked on both transports |
| GG-MD-HB-001 | FIXED_UNVERIFIED | Off-hours Alpaca connectivity heartbeat: cached authenticated REST probe (`server/alpacaHeartbeat.ts`) + `GET /api/alpaca/heartbeat`; guardian now reports real `alpacaProbe` (was hardcoded `NOT_RUN`) and treats an authenticated-but-quiet stream off-hours as idle, not `RECONNECTING`; header shows `ALPACA: <ENV> CONNECTED · verified Xs ago` + server stream state. Evidence: `test/alpacaHeartbeat.ts`, `test/marketSessionDisplay.ts`, `test/sessionGuardian.ts`, full suite 142/142, tsc/build green; needs deployed off-hours observation |
| GG-MD-RSK-001 | FIXED_UNVERIFIED | Option 100× multiplier: risk/greeks in share-equivalents, REDUCE returns whole contracts; option detection OCC-aware; net-delta gates rescaled to 300/600 |
| GG-MD-EXP-001 | FIXED_UNVERIFIED | expiryClass stamped from OCC embedded expiry (weekly vs monthly) across scanner/evaluator/signals; monthly ladders confirmed in Shadow pool; needs live options-feed proof |
| GG-MD-L10N-001 | BLOCKED | Fork-wide `*INR`→`*USD` identifier rename (127 identifiers / 1069 occurrences, 6 protected learning files, CSV export + server log schemas). Needs explicit approval for an atomic rename-only phase and backward-compatible readers for persisted/exported keys; must not change learning logic. Details: `docs/GOLDENGATE_TO_MARINEDRIVE_SYNC_2026-09.md` |
| GG-SWINGLAB-002 | FIXED_UNVERIFIED | Swing expansion research: broad screener discovery pre-filter, 10/20-day horizons + ±5..±30% threshold ladder, EARLY/ACTIVE/EXTENDED move stage. Research-only; must not touch AutoTrader/orders/evidence. Extends `src/swingLab`. |
| GG-MD-UX-001 | FIXED_UNVERIFIED | Signal EXECUTE/SHADOW and position EXIT dispatched async work with no pending state (shadow path adds 250 ms latency), so the buttons looked inert. Now per-action spinner/disabled/`aria-busy` + ref double-click guard (`SignalCardItem.tsx`, `PositionsTable.tsx`). Evidence: tsc/build green, `test/uiSafety.ts` 3/3; needs manual click-through. |
| GG-MD-UX-002 | FIXED_UNVERIFIED | LIVE/SHADOW toggle awaited `/api/alpaca/config` before changing mode with no pending state; kill-switch closed instantly and sent per-position exit failures to `console.warn` only. Now `switchingTo` pending label + "DISPATCHING EXITS…" modal that surfaces dispatch failures as a toast (`App.tsx`, `TerminalHeader.tsx`, `EmergencyStopModal.tsx`). |
| GG-MD-UX-003 | FIXED_UNVERIFIED | Toast auto-dismiss `setTimeout` was never cleared and removed by `title+message`, so an older timer deleted a newer grouped toast; tray had no live region. Now group-keyed restartable timers + `dismissToast`/clear-all cancellation + per-toast `role`/`aria-live` + longer ERROR/WARNING windows (`App.tsx`, `ToastContainer.tsx`, `toastGrouping.ts`). |
| GG-MD-UX-004 | FIXED_UNVERIFIED | Google sign-in terminal-session exchange failed into `catch {}` — operator signed in to Google but silently locked out of every authenticated call. Now `syncTerminalSession` reports the real cause (HTTP status/server error) via `onFeedback` + the auth-error banner (`GoogleAuthButton.tsx`). |
| GG-MD-UX-005 | FIXED_UNVERIFIED | Quote-poll 401/403 showed a generic "feed disconnected" (payload carries `error`, not `message`) and the notice was gated on `!isAuto`, so the 3 s poll never reported anything while prices froze. Now uses the real cause + bounded re-notify cadence + reset on recovery (`useAlpacaHttpSync.ts`). |
| GG-MD-CORR-001…007 | FIXED_UNVERIFIED | Phase B correctness batch, all 7 done: CORR-001 (US option expiry was parsed as IST `15:30+05:30` = 06:00 ET → now ET 16:00 via `etClock`; `SquareOffNotificationBanner` IST/Zerodha/$50+GST copy neutralized to a 15:45 ET US close warning), CORR-002 (`App` 15 s re-calibration + `OptionChainView` 4 s interval were starved by 3 s quote churn → refs), CORR-003 (quote fetch had no timeout and wedged the in-flight latch → `AbortController` 8 s), CORR-004 (slow REST snapshot clobbered newer stream ticks → `httpQuoteRequestSentMsRef` guard), CORR-005 (`opportunityReplay` swallowed `QuotaExceededError` + unguarded `setItem` on the quote-tick path → `setReplayStorage`), CORR-006 (unguarded `localStorage.getItem` in `useState` initializers), CORR-007 (`reEntryCooldowns` unbounded). Evidence: tsc/build green, 135/135. |
| GG-MD-PERF-001/004/008 | FIXED_UNVERIFIED | PERF-001 SSE frames coalesced to one render per animation frame (`scheduleStreamRender`, refs/tick-capture stay synchronous); PERF-004 `PositionsTracker` journal re-read 1.5 s→10 s and dead `setTickerNow` removed; PERF-008 `getDynamicTradeableContractsMemo` (spot-keyed) wired into SniperHub/scanner/quote-sync. Evidence: tsc/build green, 135/135. |
| GG-MD-SRV-001/002 | FIXED_UNVERIFIED | SRV-001 `getOutcomesFromDb` applied `LIMIT` only when a filter supplied one → default cap 1000 + new `countOutcomesFromDb` COUNT query for true totals (hydration + `persistenceHealth`); SRV-002 dual-persist mirror re-read+re-serialized on every insert (O(N·M) during hydration) → in-memory `mirrorCache` with O(1) upsert and one coalesced deferred flush, cache reset on `clearOutcomesDb`. Evidence: tsc/build green, 135/135. |
| GG-MD-EXEC-03 | FIXED_UNVERIFIED | LIVE toggle blocked as "Alpaca not connected or live feed unavailable" while the header showed `ALPACA: PAPER READY` / `STREAM: LIVE`: the gate (`App.tsx:553`) reads the client `quoteSource`, set only by the REST quote path, which CORR-004 suppresses/early-returns while the stream is fresh, so it could stay `CONNECTING`/`UNAVAILABLE` on a healthy feed. Fix: `applyAlpacaStreamQuotes` now sets `quoteSource='ALPACA_LIVE'` on a trusted non-stale tick; the gate toast/log now names the exact failing half. Evidence: `tsc --noEmit` 0 errors, `npm run build` green. Needs live US-hours click-through proof. |
| GG-MD-ORD-003 | NOT_STARTED | Broker orders placed at Alpaca never appear in order history until the manual Sync button: the 30 s reconcile fetches positions only (`useAlpacaHttpSync.ts:675`) and `mergeServerOrders()` is never called, so neither auto order-sync nor server-file hydration runs. Owner: `useAlpacaHttpSync.ts` (`mergeLiveOrders`/`mergeServerOrders`). |

## Deferred items (table)

| ID | Owner | Reason |
|---|---|---|

## Fixed-unverified archive

Detailed chronological record moved to `docs/FIXED_UNVERIFIED_LEDGER.md` (reference-only; do not read for ordinary fixes).

## Historical narrative moved to git commits

All detailed explanations, timestamps, and rationale are preserved in git history. This ledger tracks only current actionable items. Use `git log --oneline` or `git show <commit>` for full history.
