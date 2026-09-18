# UI Performance & Click-Feedback Audit (2026-09-17)

Owner: `PROJECT_LEDGER.md` (status/next action). This doc owns the detailed findings only.

**Trigger:** operator report — "the app is slow and buggy; clicking on things is not super responsive and feedback isn't available when clicked."

**Diagnosis:** two independent causes, neither of which is "one slow screen".

1. **Feedback is coupled to request completion, not to the click.** The highest-value
   buttons (place order, exit, mode toggle, kill-switch) dispatch async work from
   `onClick` with no pending state, no `disabled`, no spinner and no `aria-busy`. The
   toast tray is post-hoc, transient (2.5–4 s), renders only the last 2 items, and has
   no live region, so an error the operator looked away from is simply gone.
2. **The main thread is saturated by state churn.** A 920-line `App.tsx` with 39
   `useState` calls and **zero** `React.memo` in the entire tree is driven by ~16
   independent timers plus an unbatched WebSocket merge, so the whole dashboard
   repaints every 1–3 s and cannot answer a click promptly.

No fix here touches the protected learning files or changes trading, risk, sizing,
eligibility or evidence semantics.

## STATUS (2026-09-18)

**Implemented:** UX-001…005 (Phase A, all) · CORR-001…007 (Phase B, all) ·
PERF-001…008 (Phase C, all) · SRV-001…006 (Phase D, all) · TEST-001…003 (Phase E, all).

Phase C — frontend performance:
- **PERF-002** (HIGH): per-signal `evaluateContractQuantMetrics` (Black-Scholes/IV/
  confluence) is now computed once per poll *outside* the `setLiveSignals` updater
  (StrictMode double-invokes updaters, which doubled the work) and memoized on a
  conservative input signature in `useAlpacaHttpSync.ts`.
- **PERF-003** (MED): `React.memo` on the hot leaves — `SignalCardItem`,
  `PositionsTable`, `ClosedTradesTable`, `OrderHistoryTable`, `ContractCatalog`,
  `LiveTickerBar`, `ContractSparkline`; stable empty-array defaults so the memos and
  `useMemo`s can hold; the `Math.random()` sparkline fallback replaced with
  deterministic geometry (it redrew a different shape every render).
- **PERF-005** (MED): positions/orderHistory persistence coalesced into one deferred
  write per burst plus a `pagehide` flush, instead of a synchronous
  `JSON.stringify` + write on every change (writes were also removed from inside the
  broker-sync state updaters).
- **PERF-006** (MED): `SniperHubScreen` / `PositionsDeskScreen` / `QuantResearchScreen`
  lazy-loaded behind one `Suspense`. Measured: main chunk **1,596 kB → 1,300 kB**
  (438 kB → 357 kB gzip); `SniperHubScreen` 86.9 kB and `PositionsDeskScreen` 70.2 kB
  now split out.
- **PERF-007** (LOW): every poller now skips while `document.hidden`; `/api/alpaca/account`
  is fetched through a shared, coalesced `fetchAlpacaAccountShared` so the header and
  the LIVE-mode gate issue one request per cycle.

Phase D — server:
- **SRV-003** (MED): `dataFileLogger` reads are served from an mtime-validated
  in-memory cache (writes stay atomic/synchronous, so durability is unchanged).
- **SRV-004** (MED): the independent entitlements/stock/option awaits in
  `/api/alpaca/quotes` run concurrently; the `getOpenInterest` fan-out
  (~25 roots × 3 pages) runs with bounded concurrency (5) instead of serially.
- **SRV-005** (LOW): `/orders`, `/journal`, `/audit-logs` gained `limit`/`offset`
  (default 500, max 2000) and `download-all-bundle` is capped by file count and rows.
- **SRV-006** (LOW): the never-called single-symbol `updateRejectedTradesWithLivePrice`
  was replaced by a batched, wired `updateRejectedTradesWithLivePrices` (called from
  the quotes route after the response). The rejected-trade record now carries
  `evaluatedPrice`/`simulatedTargetPrice`/`simulatedStopLossPrice` and defaults to
  `TRACKING`, so outcomes can actually leave `TRACKING`.

Phase E — test infrastructure:
- **TEST-001** (HIGH): jsdom + `@testing-library/react` added; `test/reactComponentInfrastructure.ts`
  proves a real component render, deterministic sparkline geometry, and `renderHook`.
- **TEST-002** (MED): `scripts/run-tests.mjs` now records a failing suite and continues
  instead of `break`-ing (one failure used to hide every remaining suite).
- **TEST-003** (LOW): `test/googleIdToken.ts` is registered in the runner.

**Also fixed:** `EmergencyStopModal.tsx` kill-switch copy now says Alpaca, not Zerodha.

Verification status for every implemented item is `FIXED_UNVERIFIED` — the code-level
evidence (tsc / lint / build / suite) is green but no runtime click-through has been
observed.

---

## Phase A — Click feedback (perceived gain per line is highest)

| ID | Priority | Files | Problem | Fix |
|---|---|---|---|---|
| GG-MD-UX-001 | HIGH | `signals/SignalCardItem.tsx`, `positions/PositionsTable.tsx`, `LiveSignalsView.tsx` | EXECUTE/SHADOW dispatch `onExecuteSignal*` without awaiting; shadow path adds 250 ms artificial latency; no double-click guard. EXIT row has the same shape. | Done — per-action pending state (ref guard + spinner + `disabled` + `aria-busy`) on both card buttons and the position row. |
| GG-MD-UX-002 | HIGH | `App.tsx`, `TerminalHeader.tsx`, `EmergencyStopModal.tsx`, `TerminalModalHost.tsx` | LIVE toggle awaits `/api/alpaca/config` *before* `setTradingMode`, with no pending state. Kill-switch closed the modal instantly and reported per-position exit failures only to `console.warn`. | Done — `switchingTo` drives a pending button label; kill-switch modal stays open with "DISPATCHING EXITS…" and surfaces per-position dispatch failures as a toast. |
| GG-MD-UX-003 | MEDIUM | `App.tsx`, `ToastContainer.tsx`, `utils/toastGrouping.ts` | Auto-dismiss `setTimeout` was never cleared and removed toasts by `title+message`, so an older timer deleted a newer grouped toast. No `aria-live`/`role` anywhere. | Done — timers keyed by `toastGroupKey` and restarted on re-fire; `dismissToast`/clear-all cancel timers; ERROR 8 s / WARNING 6 s / INFO 4 s; per-toast `role`/`aria-live`. |
| GG-MD-UX-004 | MEDIUM | `components/GoogleAuthButton.tsx` | Terminal-session exchange after Google sign-in failed into `catch {}` — signed in to Google but silently locked out of every authenticated call. | Done — `syncTerminalSession` reports the real cause (HTTP status / server error) via `onFeedback` and the auth-error banner. |
| GG-MD-UX-005 | MEDIUM | `hooks/useAlpacaHttpSync.ts` | The 401/403 payload carries `error`, not `message`, so the real cause was replaced by a generic "feed disconnected"; and the notice was gated on `!isAuto`, so the 3 s poll never told the operator anything. | Done — uses the actual error, notifies on a bounded cadence (60 s auth / 30 s otherwise), resets on recovery. |

## Phase B — Verified correctness bugs

| ID | Priority | Files | Problem |
|---|---|---|---|
| GG-MD-CORR-001 | HIGH | `utils/liveMarketPresentation.ts:61`, `SquareOffNotificationBanner.tsx:25-41`, `test/auditPhaseReliability.ts:40,42` | US option expiry parsed as `T15:30:00+05:30` (= 06:00 ET), so expiring contracts silently drop out of the strike ribbon from 06:00 ET. The test encodes the same wrong convention. Also an IST 15:25 square-off window rendered in a US terminal. |
| GG-MD-CORR-002 | HIGH | `App.tsx:627`, `components/OptionChainView.tsx:180` | Intervals depend on `quotes`/`spotIndices`/`spot`, which change every ~3 s, so the timer is torn down and re-armed before it ever fires. The 15 s signal re-calibration loop is effectively dead while quotes flow. |
| GG-MD-CORR-003 | HIGH | `hooks/useAlpacaHttpSync.ts:192,458`, `server/adapters/alpacaAdapter.ts` | In-flight latch with no `AbortSignal.timeout`: one half-open request wedges the poller and the manual Refresh button until reload. `utils/apiClient.ts:43` already has the pattern. No timeout on any adapter method either. |
| GG-MD-CORR-004 | MEDIUM | `hooks/useAlpacaHttpSync.ts:291` | HTTP path replaces the whole quote store with no sequence guard, so a slow REST snapshot clobbers newer stream ticks and is stamped fresh for replay MFE/MAE. |
| GG-MD-CORR-005 | MEDIUM | `utils/opportunityReplay.ts:199,218,555,604`, `OpportunityReplayView.tsx` | Empty catches swallow `QuotaExceededError` at the evidence write point; sibling writers have no try/catch at all and are called from the stream callback. Persisted replay JSON is unvalidated and `.toFixed()`-ed during render → an old record throws into `ErrorBoundary`. |
| GG-MD-CORR-006 | MEDIUM | `App.tsx:63-83,143-146,164` | Unguarded `localStorage.getItem` in `useState` initializers; `safeStorage` wraps only `setItem`. Throws in Safari private / blocked-cookie mode → boot lands on the error screen. |
| GG-MD-CORR-007 | LOW | `server/telemetryStore.ts:105` | `reEntryCooldowns` map has no size cap (unlike `idempotencyCache`). |

## Phase C — Frontend performance

| ID | Priority | Files | Problem |
|---|---|---|---|
| GG-MD-PERF-001 | HIGH | `hooks/useAlpacaHttpSync.ts:88-131` | Every SSE frame applies a full quote-map rebuild + `setQuotes` + `setSpotIndices` + replay ticks + `toLocaleTimeString`, with no rAF/throttle (server flushes at 250 ms). |
| GG-MD-PERF-002 | HIGH | `hooks/useAlpacaHttpSync.ts:293-434` | One function on the 3 s poll commits 5 state slices and re-runs `evaluateContractQuantMetrics` (Black-Scholes/IV/confluence) per signal, per position, per order. |
| GG-MD-PERF-003 | MEDIUM | `SignalCardItem.tsx`, `ContractSparkline.tsx`, `ContractCatalog.tsx`, position/order tables, `LiveTickerBar.tsx` | Zero `React.memo` in the tree. `ContractSparkline` default `candles = []` creates a new array each render so its `useMemo` never holds, and its fallback path calls `Math.random()`. |
| GG-MD-PERF-004 | MEDIUM | `LiveSignalsView.tsx:76`, `PositionsTracker.tsx:51`, `AutomationHealthPanel.tsx:10`, `SquareOffNotificationBanner.tsx:49`, `InactivityWatchdog.tsx:62` | 1 s/1.5 s pure-clock re-renders; `PositionsTracker` re-reads the whole journal from storage every 1.5 s. |
| GG-MD-PERF-005 | MEDIUM | `App.tsx:207-213`, `useAlpacaHttpSync.ts:512,520` | Synchronous `JSON.stringify` of `positions`/`orderHistory` to `localStorage` on every change (multiple times/second). |
| GG-MD-PERF-006 | MEDIUM | `App.tsx:16-17`, `SniperHubScreen.tsx`, `screens/QuantResearchScreen.tsx` | `SniperHubScreen`/`PositionsDeskScreen` are statically imported, pulling the whole quant engine + `firebase/auth` into the initial chunk. Measured: main bundle 1,596 kB (438 kB gzip). |
| GG-MD-PERF-007 | LOW | all pollers, `AlpacaConnectionHeader.tsx:185`, `useAlpacaAccountStatus.ts:37` | No poller checks `document.hidden`; `/api/alpaca/account` is polled twice independently. |
| GG-MD-PERF-008 | LOW | `data/contracts.ts:159-222`, `SniperHubScreen.tsx` | `getDynamicTradeableContracts()` rebuilds several hundred objects on every SniperHub render. |

## Phase D — Server

| ID | Priority | Files | Problem |
|---|---|---|---|
| GG-MD-SRV-001 | HIGH | `server/tradeEvidenceStore.ts:832-938` | `getOutcomesFromDb` appends `LIMIT` only when a filter passes it; four report routes + `persistenceHealth.ts:45` + EOD snapshot full-scan and `JSON.parse` every depth ladder per request. |
| GG-MD-SRV-002 | HIGH | `server/tradeEvidenceStore.ts:796-807,1057-1078` | Every outcome write rewrites the whole mirror JSON synchronously; `hydrateOutcomesFromDurableList` calls it per row → O(N²) I/O. |
| GG-MD-SRV-003 | MEDIUM | `server/dataFileLogger.ts:154-179` | Read-whole/parse-whole/`stringify(data.slice(-2000), null, 2)`/write per request, no in-memory cache, no lock. |
| GG-MD-SRV-004 | MEDIUM | `server/routes/alpacaRoutes.ts:411-430`, `server/adapters/alpacaAdapter.ts:432-483` | `/api/alpaca/quotes` awaits entitlements→stocks→options→OI serially though independent; `getOpenInterest` fans out to ~75 sequential fetches. |
| GG-MD-SRV-005 | LOW | `server/routes/dataFileRoutes.ts:315-350`, data-file routes | `download-all-bundle` reads/parses/re-serializes every file in `data/`; `/orders`, `/journal`, `/audit-logs` have no limit/offset. |
| GG-MD-SRV-006 | LOW | `server/dataFileLogger.ts:333` | `updateRejectedTradesWithLivePrice` is dead code (defined, never called) → every rejected trade stays `TRACKING` forever and the rejection-quality loop gets no input. |

## Phase E — Test infrastructure (why all of the above accumulated)

| ID | Priority | Files | Problem |
|---|---|---|---|
| GG-MD-TEST-001 | HIGH | `package.json`, `test/` | 135 suites, **zero** React/component/hook tests; no `@testing-library`, `jsdom` or coverage tool. Every Phase A–C finding lives in a hook or component. |
| GG-MD-TEST-002 | MEDIUM | `scripts/run-tests.mjs:139` | Breaks on first failure, so one failure silently skips every remaining suite; serial `spawnSync` means wall-clock is mostly `tsx` cold starts. |
| GG-MD-TEST-003 | LOW | `test/googleIdToken.ts` | The suite exists but is never registered in the runner — the Google auth-token verifier has no executing test. |

---

## Sequencing note

Phase A → Phase B (CORR-001/002/003 first) → Phase C (PERF-001/002) → Phase D (SRV-001/002) → Phase E.

**GG-FB-08** ("App.tsx refactor: reorganization-only, no measured bottleneck") is
**falsified in premise but not superseded**: the bottleneck is now measured, yet it lives
in state/timer churn rather than file organization. Splitting `App.tsx` before fixing the
churn would relocate the problem, so GG-FB-08 should stay deferred and these items tracked
separately.
