# Read-only audit action plan — 2026-08-31

> **STATUS: HISTORICAL (superseded).** Frozen at 2026-08-31 read-only audit. The GG-0xx phase items below have since been implemented (see `docs/COMPLETED_LEDGER.md`); current status authority is **`PROJECT_LEDGER.md`**.

Linked from `PROJECT_LEDGER.md`, which remains the status and NEXT-item authority. This document preserves original audit observations and acceptance criteria, not a second status tracker. The user subsequently authorized all nine implementation batches and then requested wrap-up. Current implementation and remaining work are recorded in `docs/NINE_BATCH_HANDOFF.md`. No push or deployment performed.

## GG-043 implementation handoff — 2026-08-31

- User authorized timer reliability, separate Shadow capacity, incorrect exit-level fixes and verified manual Shadow learning after the read-only audit.
- Stable timers now survive quote/position updates and use latest committed state; automatic entry still requires ownership/online state, and stopping auto disables its entry interval. Risk exits retain their independent interval.
- Shadow automatic allowance remains configured up to 20, with a combined 40-position ceiling for automatic additions; manual positions no longer consume the automatic allowance. Existing global Live cap remains three. Cooldowns and evidence gates remain unchanged.
- Card direction defaults to the actual signal; BUY/SELL changes preserve original setup risk/reward distances rather than imposing option decay targets on equities. Displayed target/stop match the payload; invalid Shadow entry geometry is rejected.
- Verified manual Shadow outcomes enter the shared calibrator and regime learning; origin is retained in records, group rows and calibration evidence labels. Lifecycle totals split AUTO/manual rather than counting manual outcomes as AUTO. No historical evidence is fabricated or deleted; no manual Live eligibility change.
- Existing open positions are NOT migrated or silently repriced. Review their stored targets/stops before deploying: repaired timers may promptly evaluate previously dormant rules. New-entry correctness does not repair historical geometry or earlier bad records.
- Automatic Live exit reservations remain held until closure/reconciliation removes the position, preventing repeat submissions while asynchronous broker verification is pending; rejected/uncertain Live exits require reconciliation/manual review, not blind retries. This is not restart-safe Live execution proof.
- Verification: seven new focused tests pass, including actual hook code in a deterministic 250ms render harness, capacity, direction geometry, real-depth preparation, time-stop evaluation and manual evidence eligibility; 29/29 scripted suites pass. Initial full run caught outdated lifecycle totals; origin-specific totals and assertions were corrected. Typecheck and build pass; existing bundle-size warning remains.
- New modules are 12–17 lines and the focused test is approximately 110 lines; no dependencies, cloud services, high-frequency persistence or application monolith growth introduced for feature logic.
- Deployment still required: confirm automatic entries occur with free capacity, a valid stagnant Shadow position closes once under streaming quotes, and verified manual/AUTO closures appear once in durable learning with correct origins. Do not enable Live as part of this check.

## Evidence boundary

- Source inspected at local commit `38ce2d4`; deployed commit was not established, so source/UI differences require verification rather than assuming identical builds.
- Existing isolated tests passed 28/28 suites, zero failures or unrun suites; typecheck and build were not rerun for this audit. Passing fixtures do not prove deployed behavior.
- Read-only desktop inspection observed connected Kite WebSocket, updating quotes, an existing active Shadow session, working navigation and visible emergency stop; no orders, modes or settings were changed.
- Learning matrix showed zero trusted/usable outcomes despite a populated historical journal. This does not prove data loss or that no learning code exists.
- Mobile, deployed restart continuity, real fills and improvement over time were not verified. No autonomous Live-readiness or profitability claim is supported by this audit.

## User decisions — preserve during every phase

1. ~~Keep one chosen terminal password until the user wants to change it; do not introduce rotation or change authentication now.~~ SUPERSEDED 2026-09-10 by GG-029: user directed Google-only terminal auth; default password and password login removed, server fails closed without configured secrets.
2. Make Quick Strike Ribbon use genuine live data; do not solve its demo prices by hiding the ribbon.
3. Preserve current signal-card detail/layout; the user likes it. Correct misleading values/labels without compacting the cards. Broader card redesign is deferred.
4. Retain Top Alpha, 75% WIN and AUDITED badges, but qualify each with evidence and show insufficient/unverified evidence honestly.
5. Preserve broad Shadow exploration across configured instruments, directions, expiries and regimes; these tasks do not authorize new strategies, indicators, restrictive profitability filters or Live promotion.
6. Keep mode, emergency stop, auto state, quote freshness/last sync, exposure, net P&L, rejection reasons and learning health conspicuous.

## Phase 1 — Make operational state and displayed numbers truthful

### GG-035: Broker reconciliation failures (SHARED)
- Observed: deployed console reported HTML parsed as JSON from the reconciliation call; source parses JSON without a response-status/content-type guard. A failed request can leave a previous report displayed. The reviewed Live gate checks an existing unclean report; absence is not blocked by that particular gate, though other gates may apply.
- Action: identify the actual failing route/status and deployed revision, handle non-JSON failures explicitly, track freshness/unknown state and verify the complete Live gating path. Do not misdiagnose the separate Vite HMR socket failure as Kite WebSocket failure.
- Owners: `src/hooks/useZerodhaKiteSync.ts`, `src/hooks/useAutoTraderEngine.ts`, `server/routes/zerodhaRoutes.ts`.

- Confirmed: `src/components/TradingPerformanceSummary.tsx` contains hard-coded payoff 2.98, Sharpe 2.64 and drawdown 1.8%; the UI displayed them with no closed trades that day.
- Action: derive metrics from an explicitly labelled eligible dataset/time window, or display insufficient data; define zero/empty/breakeven handling and cost basis.
- Acceptance: empty, all-win, all-loss, mixed and breakeven fixtures; every metric identifies source, period and sample size, with no static performance claims.

- Observed: a contract card showed lot size 10 alongside quantity 1 and inconsistent capital amounts; this is a UI discrepancy, not proof of an actual invalid order because execution normalization exists. Put delta/narrative signs differed; equities used option-specific action labels; Shadow positions were described as running in Zerodha.
- Action: use canonical instrument quantity/lot and quote inputs across previews/actions; align Greeks with the selected contract and distinguish option type from trade direction; make instrument/mode labels accurate without changing card detail.
- Owners: `src/screens/SniperHubScreen.tsx`, `src/components/LiveSignalsView.tsx`, `src/hooks/usePositionManager.ts`, existing sizing/normalization utilities (locate exact child owner before editing).
- Acceptance: equity, future, CE/PE and BUY/SELL preview fixtures agree with execution normalization and capital basis; Shadow never claims broker placement; rejected actions never emit successful-placement messaging.

## Phase 2 — Prove the learning path, without deleting old evidence

### GG-036 / GG-004: Journal, provenance and learning intake (SHARED)
- Observed: journal showed 201 historical closures while regime matrix showed two recorded, both excluded and zero usable; all 35 displayed open positions were labelled MANUAL. Source passes AUTO from the auto loop and persists origin, so these counts alone do not prove attribution is broken.
- Action: trace bounded samples by outcome ID from entry to close, persistence, verification and calibration; expose dataset scope and exact exclusion reasons/counts. Determine whether manual labels are genuine before changing attribution. Preserve historical records; quarantine ineligible data rather than deleting it.
- Owners: `src/hooks/usePositionManager.ts`, `src/utils/quantMemory.ts`, `src/utils/shadowLifecycleTracker.ts`, journal/regime/learning-health components and existing storage owners.
- Acceptance: one genuine AUTO Shadow closure appears exactly once across refresh/restart with entry/exit evidence; verified manual Shadow outcomes also train with origin retained per subsequent user approval; synthetic/unverified records remain audit-only; count differences reconcile by scope and ID.
- Lifecycle caveat: positions beyond 12 minutes do not alone prove failed exits because the time-stop policy is conditional on stagnation. Test target, SL, trailing, conditional time stop, manual close and restart/orphan recovery explicitly.
- Context check: stored entry context includes fallback RSI/RVOL/ATR/spread/Kelly values; mark unknown/default context as such, keep verified PDH/PDL/CPR/ORB provenance and never treat placeholders as observed features.

## Phase 3 — Evidence-backed claims, execution quality and improvement

- Observed: Top Alpha/75% WIN/AUDITED labels coexist with uncalibrated or insufficient samples; journal claims an applied confidence penalty and validated trailing behavior. The inspected penalty code creates descriptive text, not evidence that a policy adjustment was applied.
- Action: retain badges with visible evidence details: dataset/window, eligible N, model estimate versus empirical rate, uncertainty, validation scope and timestamp. Top Alpha must state its ranking basis, not guaranteed alpha; 75% WIN must distinguish an estimate from measured outcomes; AUDITED must name checks actually passed, not imply an independent audit.
- Action: distinguish a retrospective recommendation from an actually applied rule, link any applied change to its tested policy/version, and separate breakevens from losses in journal aggregation.
- Owners: badge/card owners, `src/components/QuantLearningJournalModal.tsx`, `src/utils/quantMemory.ts`, `src/utils/probabilityCalibrator.ts`.
- Acceptance: zero/low-N, excluded-only and sufficiently evidenced fixtures produce truthful qualifications; no unsupported applied/validated/guaranteed wording. Do not change strategy thresholds to satisfy labels.

### GG-040: Execution realism and research presentation (SHARED)
- Confirmed/observed: Shadow preparation uses executable-side bid/ask and evidence gates, but source records fixed latency 12 ms; microstructure UI showed 100% fill quality with zero fills and approved a hypothetical example. Actual partial-fill/latency realism is unproven.
- Action: distinguish assumed versus measured latency, account for available depth/quantity and costs in simulations, preserve no-look-ahead and evidence integrity, and label hypothetical microstructure outputs research-only. Show insufficient data instead of 100% when no fills exist.
- Owners: `src/utils/shadowExecutionPreparation.ts`, `src/utils/executionEligibility.ts`, `src/hooks/usePositionManager.ts`, `src/components/MicrostructureExecutionLab.tsx`.
- Acceptance: deterministic BUY/SELL examples show signal → timestamped bid/ask/depth → simulated fill → slippage/costs → net result; missing/stale evidence cannot become a verified fill, and research approval cannot claim broker execution quality.

### GG-042: Demonstrate calibration and improvement (SHARED)
- Confirmed: entry probability is retained, but the inspected calibrator uses sample count (100+) for a validated label; held-out validation and a prediction-versus-outcome report were not established in this audit. Some category/regime filtering is conditional on subgroup sample size.
- Action: report exact eligible sample scope, preserve prediction/model version at entry, compare predictions with outcomes using calibration error/Brier score and a chronological held-out baseline; expose pooled versus specific-setup estimates and uncertainty.
- Acceptance: no look-ahead, unverified contamination or double-counting; manual Shadow provenance remains explicit. A frozen baseline and out-of-sample report demonstrate whether improvement exists rather than assuming more trading days help. Sample count alone cannot authorize Live promotion or sizing increases.

## Phase 4 — Live ribbon and consistent market identity

### GG-039: Quick Strike Ribbon and ticker aliases (SHARED)
- Observed: ribbon showed demo spot and pending quotes while other screens had updating quotes; ticker repeated aliases for the same index. Current local SniperHub already passes spot/quote props, so missing props are not an established root cause.
- Action: trace symbol/token normalization and deployed wiring; use canonical live spot and instrument-master strikes/expiries, retain the ribbon, show freshness and explicit unavailable/stale state without invented prices; deduplicate ticker aliases by canonical identity.
- Owners: `src/components/QuickSelectRibbon.tsx`, `src/screens/SniperHubScreen.tsx`, `src/components/LiveTickerBar.tsx`, existing quote/instrument normalization owner.
- Acceptance: ribbon, ticker and selected contract agree on canonical identity/price/timestamp; reconnect, missing-data and expiry tests pass; no demo price is presented as live. Runtime proof needs a connected session.

## Phase 5 — Reduce surrounding noise, preserve preferred detail

- Proposal: consolidate overlapping refresh actions with clear scope; collapse secondary broker/protocol/expiry diagnostics while retaining connection health and last sync; keep Research navigation accessible rather than delete its tools.
- Proposal: move scenario controls (time advance, simulated jump/drop/cutoff) into a clearly labelled research area away from real position actions; distinguish all-record journal from the eligible learning dataset in navigation/counts.
- Proposal: keep notifications concise and non-overlapping, reserve prominent alerts for actionable failures, and verify menus, cautions and safety controls remain accessible on narrow screens. No fresh mobile verification has occurred.
- Owners: header/navigation components, `src/components/PositionsTracker.tsx`, related notification and research owners from `docs/CODE_MAP.md`.
- Acceptance: desktop and mobile screenshots plus keyboard/menu checks; mode, stop, auto state, freshness, exposure, P&L and rejection/learning health remain visible; existing signal-card detail is unchanged.

## Existing work is still tracked, not superseded

- GG-030 remains the single NEXT: durable authoritative risk state and restart/multi-instance proof before Live.
- GG-003/004/005, GG-006, GG-019, GG-021/024, GG-027 and GG-033 cover broker-session, lifecycle, representative sample, reconciliation, durable account continuity, single-browser ownership/offline handling, real instrument coverage and critical-flow verification; avoid duplicate implementations.
- GG-014/020/022/034 retain EOD idempotency, request pacing and bounded memory/storage work. GG-025 paired exits remains open; this audit did not verify dual-leg recovery.
- GG-007/008 remain user-dependent Live prerequisites; GG-029 is deliberately deferred. No claim that Live is ready follows from this plan.
- Before each approved phase, check latest Git state and exact owners, implement a bounded batch, run focused tests then required quality checks, and update ledger status with actual evidence and remaining deployment actions.
