# 1st audit — MarineDrive: completed work and exact remaining plan

Audit and implementation date: 2026-10-08. Baseline reviewed: bc049e5. Repository: /Users/dinesh/Documents/GitHub/MarineDriveOne.

This is the consolidated handoff for this chat's wiring audit, the eight findings W1–W8, their authorized sequential remediation, runtime observations, and the six remaining must-do items. It includes the follow-up areas identified during the audit. Earlier fixes already present at the baseline were not independently re-audited.

## 1. Current status

**Code phase completed; overall status: FIXED_UNVERIFIED.** W1–W7 have code remediations. W8 has bounded measurement, with no demonstrated displacement requiring a sampling change. Named local tests passed; several original acceptance conditions require genuine market-session evidence.

- Final npm test: **253/253 suites passed; zero failed or unrun suites**.
- npm run lint, npm run build, and git diff --check passed.
- Local production backend was rebuilt and restarted; health, Shadow-book restoration and resumed server cycles were observed.
- Authenticated Evidence Lab rendered the new path/window diagnostics. New open-entry learning labels were visible.
- No canonically trusted samples or qualifying new observed exit paths were present in the inspected runtime inputs. The reason must be traced before interpreting this as a learning failure.
- Paper connection and OPRA entitlement were visible. US regular trading was closed during inspection.
- No discretionary broker orders were submitted. No real-capital round-trip, autonomous profitability, or complete runtime readiness was established.
- This handoff writes only this file from the already completed audit. It is ready for the operator to select and commit using GitHub Desktop; no staging, commit or push is performed.

“Implemented” means source changes exist and the named checks passed. It does not mean the broker/runtime acceptance condition passed. Preserve this distinction when updating the ledger.

## 2. Every audit finding: problem, solution, method, reason and unfinished proof

### W1 — P1: advisory work could delay Shadow exits

**Problem and evidence:** the baseline server executor awaited Brain evaluation and selection reporting before running its Shadow exit cycle. Those advisory calls can load/persist durable state. A cycle-overlap guard skips subsequent invocations while the cycle remains active. Catching a rejection did not prevent slow advisory work from delaying exits. No missed exit or measured latency was established.

**Done:** moved the exit cycle immediately after quote retrieval and ahead of entry-only entitlement/candle work. Brain ranking consumes cached state; Brain refresh and selection reporting use a deferred scheduler with bounded backlog.

**Owners:** [server/autoTraderExecutor.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/autoTraderExecutor.ts) and [server/executorAdvisory.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/executorAdvisory.ts). The scheduler allows one Brain task and eight selection tasks including active work, catches/reports failures, and does not add a cloud worker or service.

**Method and why:** separate asynchronous advisory tasks from the awaited economic cycle. This keeps a hanging advisory refresh from preventing risk-reducing work while maintaining bounded free-tier resource use. It does not remove dependence on genuine market quotes.

**Passed:** [test/executorAdvisory.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/executorAdvisory.ts) checks deferred execution, hanging-task bounds, queue capacity, failure recovery and exit ordering. [test/marineDriveBrainResponsibility.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/marineDriveBrainResponsibility.ts) verifies deferred error handling, health reporting and Brain independence from risk-reducing modules.

**To do:** during an isolated Paper/Shadow verification session, observe exit management while an advisory operation is slow or fails using controlled test instrumentation. Compare exit timestamps/cycle diagnostics and verify an explicit advisory failure record. Do not introduce failure instrumentation into an active real-capital terminal. The tests establish the scheduling boundary; actual exit latency has not been measured.

### W2 — P2: browser/server CAS coverage and session policy differed

**Problem and evidence:** the browser produced CAS closing-flow candidates while the server scanner did not. CAS detection is designed for 15:00–15:55 ET, but the shared policy rejected new candidates after 15:30 ET. The pre-09:45 restriction also narrowed broad Shadow exploration.

**Done:** added one shared CAS producer and wired it into both browser and server Shadow scanning. Successfully fetched real Alpaca candles now carry broker dataset provenance. Browser candle retention increased from 60 to 250 bars for prior-session/opening-range context. Opening/closing strategy restrictions now apply to LIVE admission; Shadow retains regular-session bounds and genuine quote/data/risk gates.

**Owners:** [src/utils/casCandidateProducer.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/casCandidateProducer.ts), [src/hooks/useAutoTraderEngine.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useAutoTraderEngine.ts), [server/autoTraderExecutor.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/autoTraderExecutor.ts), [src/utils/autoTraderCandidatePolicy.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/autoTraderCandidatePolicy.ts), [server/serverCandleProvider.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/serverCandleProvider.ts), [src/hooks/useCandleCache.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useCandleCache.ts).

**Method and why:** reuse the canonical evaluator and level derivation instead of creating a second strategy formula. Change admission scope rather than loosening evidence checks. The operator authorized the Shadow timing change by requesting implementation of all remediation items.

**Passed:** [test/casCandidateProducer.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/casCandidateProducer.ts) covers shared wiring, missing-data diagnostics, deduplication and cutoff behavior; [test/autoTraderCandidatePolicy.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/autoTraderCandidatePolicy.ts) covers Shadow/LIVE timing differences plus missing-quote and off-hours rejection. The producer test does not prove a real market signal was emitted.

**To do:** run the server-owned Shadow path during 15:00–15:55 ET. Record CAS observations, emitted candidates, admitted/rejected counts and exact reasons. Check genuine candles, verified levels and required depth/context for the actual contract; do not substitute underlying prices or fake missing data. A qualifying fixture passing and a genuine runtime candidate are separate evidence.

### W3 — P2: learning badges overclaimed eligibility

**Problem and evidence:** the baseline closed-trade badge checked labels/origin/regime rather than the canonical outcome gate. A synthetic pre-epoch VERIFIED_SHADOW row displayed eligible even though the canonical gate rejected it. Open entries also appeared eligible before exit proof existed.

**Done:** closed badges require the matching empirical outcome and call the existing canonical trust checker. Missing outcome/proof is unknown or excluded with a reason. Open verified entries show “Entry verified — learning pending closure.” Both the positions table and server Shadow panel use the same badge model.

**Owners:** [src/components/positions/TradeBadges.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/positions/TradeBadges.tsx), [src/components/positions/ClosedTradesTable.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/positions/ClosedTradesTable.tsx), [src/components/ShadowBookPanel.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/ShadowBookPanel.tsx).

**Method and why:** derive presentation from canonical evidence rather than duplicate eligibility logic. Preserve the gate; correct the claim made to the operator.

**Passed:** [test/tradeBadges.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/tradeBadges.ts) covers epoch, complete/incomplete proof, LITE, unknown regime, off-hours and ID mismatch. Open pending labels rendered after the production restart.

**To do:** after a genuine eligible closed outcome exists, compare its closed badge, Learning Health and canonical acceptance. Also inspect a rejected outcome and verify its reason. An entry badge is not proof of accepted learning.

### W4 — P2: scheduled/API exit research had empty path inputs

**Problem and evidence:** the scheduler and pipeline API supplied empty counterfactual exits and no replays. A successful report run therefore could not establish entry/exit path hypotheses. This did not prove that probability calibration or the separate Brain was broken.

**Done:** built a bounded adapter from durable paths to research observations. It requires a canonical trusted outcome, matching server trade identity/symbol/direction/entry/exit, a BROKER_OBSERVED_PATH_V1 marker, and real post-exit ticks. New capture records fresh broker observations; historical unproven paths remain excluded. Unmeasured alternative fill/P&L fields are unavailable rather than invented.

**Owners:** [server/exitResearchInputs.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/exitResearchInputs.ts), [server/exitPathStore.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/exitPathStore.ts), [src/utils/exitPathAnalysis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/exitPathAnalysis.ts), [server/learningScheduler.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/learningScheduler.ts), [server/routes/learningPipelineRoutes.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/routes/learningPipelineRoutes.ts), [server/autoTraderExecutor.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/autoTraderExecutor.ts), [src/components/research/EvidenceResearchLab.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/research/EvidenceResearchLab.tsx).

**Method and why:** adapt genuine observed paths into existing research consumers without changing protected learning math or promoting legacy simulations. The adapter reads at most 300 paths/150 ticks each; the UI endpoint reads at most 20 paths and requires terminal authentication.

**Passed:** [test/exitResearchInputs.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/exitResearchInputs.ts) proves observed hypotheses, identity/trust/legacy exclusions, absent-path status and no invented hypothetical fills. The authenticated research screen displayed INSUFFICIENT_PATH_EVIDENCE honestly.

**To do:** complete an eligible server-owned Shadow trade, observe genuine quotes after exit, then use Evidence Lab → Refresh and the authenticated /api/evidence/exit-research-inputs response to verify matching path/outcome inputs. Run the existing research pipeline once and check observed-path/hypothesis counts. The pipeline endpoint /api/evidence/learning-pipeline is throttled to once per five minutes; its throttle 429 is separate from the broker polling 429 discussed below.

**Capture limitation to measure:** existing capture samples no more than once per five seconds, retains at most 150 ticks per entire path, tracks at most 40 paths, retains at most 300 completed paths, and has a 30-minute post-exit horizon. The tick limit can be reached before a longer-held position closes, leaving no post-exit observations. Record tick-cap versus other exclusion reasons before proposing a bounded capture change. No cap increase or sampling redesign was made in this audit.

### W5 — P2: automatic LIVE-view reconciliation left quantities stale

**Problem and evidence:** automatic browser sync removed missing symbols and added new ones but did not merge changes into an already-present symbol. Manual Sync applied fuller reconciliation. An external partial close or direction change could leave position views inconsistent. An oversized economic order caused by this stale display was not established.

**Done:** automatic sync merges broker position fields and overlays canonical server authority, retaining Shadow state and tracked lineage. Existing canonical positions update quantity, direction, entry/current price and unrealized P&L.

**Owners:** [src/utils/liveAuthoritySync.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/liveAuthoritySync.ts), [src/utils/liveAuthorityReconciliation.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/liveAuthorityReconciliation.ts), [src/hooks/useAlpacaHttpSync.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useAlpacaHttpSync.ts).

**Method and why:** reuse canonical reconciliation instead of maintaining separate automatic/manual interpretations. The server-authority read has a five-second timeout and can fail without creating orders.

**Passed:** [test/liveAuthorityReconciliation.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/liveAuthorityReconciliation.ts) covers partial-close quantities, direction changes, metadata and Shadow preservation.

**To do:** in Alpaca Paper, let the operator perform a controlled external partial close; observe automatic synchronization without pressing manual Sync. Compare broker, canonical book and main table. Test a same-symbol direction change in Paper and repeat after refresh/restart. Confirm Shadow positions are unaffected. Paper broker positions can appear in the app's “LIVE” view; record the actual Paper endpoint so view terminology is not confused with real capital.

### W6 — P2: research could borrow another trade's initial stop

**Problem and evidence:** the baseline research join used the first replay with the same symbol. Repeated trades in that symbol could receive the wrong initial-risk denominator and therefore incorrect 1R/2R benchmarks.

**Done:** initial stop attribution requires stable trade ID plus exact symbol, direction and entry price. Ambiguous, invalid or unmatched risk remains unavailable. Server-observed research inputs now carry the corresponding risk basis.

**Owners:** [src/utils/counterfactualRiskBasis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/counterfactualRiskBasis.ts) and [src/components/research/EvidenceResearchLab.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/research/EvidenceResearchLab.tsx).

**Method and why:** use provenance to bind a stop to its actual trade; never guess from symbol resemblance.

**Passed:** [test/counterfactualRiskBasis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/counterfactualRiskBasis.ts) covers valid matches, repeated-symbol mismatches, ambiguous inputs and missing/invalid stops.

**To do:** inspect two completed observations sharing a symbol but different entries/stops. Check each displayed benchmark against its own original risk, and confirm an unmatched observation stays unavailable. Keep all counterfactual outputs research-only.

### W7 — P3: mounted research snapshots stayed stale

**Problem and evidence:** mutable-store getters were memoized with empty dependencies. New observations could remain invisible until remount.

**Done:** the existing explicit Refresh revision invalidates opportunity history, exit replays and benchmarks. Refresh also retrieves bounded server paths; remote-input changes invalidate dependent computations.

**Owner:** [src/components/research/EvidenceResearchLab.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/research/EvidenceResearchLab.tsx).

**Method and why:** use the existing refresh action rather than a new polling timer or high-frequency cloud writes.

**Passed:** lint/build and successful research-screen rendering after restart. There is no focused new-path-without-remount runtime proof yet.

**To do:** keep Evidence Lab mounted while a real path completes; press Refresh once. Verify the new observation and matching benchmarks appear without navigating away, preserving unavailable fields where evidence is absent.

### W8 — P3/design risk: latest-1,000 window can displace older trusted evidence

**Problem and evidence:** existing evidence consumers request a bounded latest-1,000 active rows before applying the canonical trust filter. Recent unverified/other-mode rows could crowd out older useful samples. The original audit did not establish that this had happened.

**Done:** exposed bounded stored/scanned/trusted/excluded counts, trusted strategy/ET-session coverage, read duration and execution-verified flags outside the sample. Outside-window canonical eligibility is explicitly NOT_SCANNED. Current runtime inspection showed no displaced rows, so the existing sampling architecture was retained.

**Owners:** [server/evidenceWindowDiagnostics.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/evidenceWindowDiagnostics.ts), [server/tradeEvidenceStore.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/tradeEvidenceStore.ts), [server/routes/learningPipelineRoutes.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/routes/learningPipelineRoutes.ts) and the research screen.

**Method and why:** use aggregate storage counts plus canonical checking within the existing bounded sample. A stored verification flag is not equivalent to full canonical eligibility. Measurement precedes a new query/sampling design.

**Passed:** [test/evidenceWindowDiagnostics.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/evidenceWindowDiagnostics.ts) covers bounded rows, displacement flags, unavailable counts and honest outside-window uncertainty. Diagnostics rendered through authenticated UI.

**To do:** as evidence grows, record displacement and strategy/session coverage during existing research refreshes. If exclusion of older useful evidence is demonstrated, propose bounded pagination or a representative window with measured read latency and unchanged eligibility. Do not switch to an unbounded scan or change protected consumer logic without the required authorization.

## 3. Six remaining must-do items, in order

### R1 — Prove the evidence → learning chain

**Why:** code correctness cannot establish that runtime trades feed learning. Current inspected inputs had no trusted samples.

**Exact method:**

1. Sign in using the intended Google operator; confirm terminal authentication and the actual persistence mode.
2. During a genuine US regular session, inspect excluded outcomes through Learning Health/Evidence Lab. Record the exact canonical exclusion class; trace producer/wiring gaps rather than altering eligibility.
3. Keep real-capital Live mode off, connect Alpaca Paper for genuine data, and let server-owned Shadow create a naturally qualified entry with original prediction/provenance.
4. Let it close through normal management. Check entry and exit quotes/timestamps, executable-side prices/depth, lot metadata, origin, regime, costs, version and ALPACA_LIVE provenance.
5. Compare the same outcome across the closed book, authenticated /api/trade-evidence/outcomes and Learning Health. Confirm canonical eligibility and the intended learning consumer actually receives it; a green badge alone is insufficient.
6. Refresh/restart and verify exactly one persisted outcome, then gather genuine post-exit quotes and verify R1/W4/W6/W7 together.
7. Record rejected observations separately; retain their reasons and never relabel stale/fallback/off-hours/LITE/legacy evidence as trusted.

**Acceptance:** a real eligible completed outcome persists exactly once and reaches the correct learning consumer; exclusions remain honest; a matching observed exit path reaches research without invented prices.

**Tools:** existing operator UI, authenticated evidence/research responses, sanitized server diagnostics and the runtime-record format below. Use existing isolated regression tests for failure cases, not mutation of production evidence.

### R2 — Verify a genuine Alpaca Paper entry/exit and reconciliation

**Why:** mocked tests do not prove broker contract quantity, partial-fill accounting, executable exit pricing or position truth.

**Exact method:** confirm the actual endpoint is Paper, then have the operator execute a controlled Paper option round-trip under existing readiness/risk gates. Compare the submitted broker contract count with app share/lot representation; reconcile order status, fills, average price and remaining quantity. Include an operator-controlled partial fill/close where feasible; finish the test position through the normal reduce-only exit flow. Verify no duplicate orders, orphan/phantom positions or stale quantities after automatic sync, refresh and restart. Do not disturb unrelated positions to make the test “flat.”

**Acceptance:** broker and server/browser state agree for the test lifecycle, costs/fills are correctly represented and the test position closes once. If genuine partial fills do not occur, mark that subcase unverified and retain its isolated regression evidence.

**Tools:** Alpaca Paper dashboard, app order/position views, canonical LIVE book, existing reconciliation diagnostics and existing focused entry/exit/sizing tests. Any operator trade instructions must explicitly identify Paper; no real-capital trade is required for this check.

### R3 — Prove browser-closed continuity and sleep/wake recovery

**Why:** a visible browser cycle and successful restart are only partial evidence of server independence.

**Exact method:** record server ownership, last-cycle time and cycle count in SHADOW. Close every MarineDrive browser session; wait a bounded observation interval (for example 60 seconds). Use local server diagnostics/logs to verify newer server cycle timestamps without a browser heartbeat; reopen and confirm consistent state. In a separately controlled Paper/Shadow session, suspend/wake the laptop or exercise the documented blackout scenario. Confirm wakeRecovery blocks only new exposure until genuine fresh quotes/reconciliation recover, while exits/protection remain enabled. Review rather than clear stale positions.

**Acceptance:** server cycles demonstrably continue without app browsers; state survives; wake recovery pauses and resumes new entries for the recorded reason. A missing fresh quote must remain an explicit block.

**Tools:** AutoTrader cockpit, server status/cycle timing diagnostics, local launchd service com.marinedrive.terminal, existing launchd logs and [test/localRuntime.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/localRuntime.ts). Local restart restoration already passed. Hardware sleep, reboot/login and power conditions require their own recorded results.

**Deployment scope:** this audit exercised local production. Cloud Run settings are conditional on a later cloud deployment; no min-instance/cloud-cost change is requested for the current local app.

### R4 — Prove CAS coverage using genuine session data

**Why:** shared wiring and timing tests do not prove actual candidate generation or executable market-data coverage.

**Exact method:** observe server SHADOW from 15:00–15:55 ET, covering before and after 15:30. For configured eligible contracts, record whether canonical CAS evaluated, emitted, or rejected each setup. Inspect genuine candle/level provenance, contract identity, fresh quotes and required depth/context. Verify the shared producer is reached and disposition reasons are surfaced. Check ordinary Shadow admission near opening/closing boundaries, while LIVE admission restrictions remain intact.

**Acceptance:** a genuinely qualifying setup produces a correctly attributed CAS candidate; missing-data/no-pattern setups are explicitly classified. If no valid pattern occurs, wiring reachability can be observed but runtime emission remains pending.

**Tools:** AutoTrader disposition/capacity diagnostics, shared producer diagnostics and the W2 focused tests. No fake candles, depth or signals should be inserted into trusted runtime evidence.

### R5 — Investigate observed broker HTTP 429

**Why:** rate-limited order polling can hide broker state and weaken operational visibility. The triggering request/rate and recurrence were not established.

**Exact method:** reproduce once in a bounded observation window using browser Network plus sanitized server diagnostics. Record endpoint, status, timestamp, request frequency, active polling owners/tabs, retry behavior and any Retry-After header. Separate broker-order 429 from the intentional five-minute research-pipeline throttle. Identify duplicate or overlapping pollers before choosing a fix. If demonstrated, reuse existing polling ownership and add bounded backoff according to the observed response; preserve exit/reconciliation priority and distinguish stale/unavailable status from an empty book. Do not add a cache, queue or broad polling rewrite without measured justification.

**Acceptance:** identified cause plus a narrow regression test, then observed broker refresh recovery under the same conditions without starving risk-reducing work. One successful request does not prove the rate-limit problem resolved.

**Tools/owners:** browser Network, [src/hooks/useAlpacaHttpSync.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useAlpacaHttpSync.ts), [src/utils/alpacaOrderApi.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/alpacaOrderApi.ts), [server/routes/alpacaRoutes.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/routes/alpacaRoutes.ts), [server/adapters/alpacaAdapter.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/adapters/alpacaAdapter.ts). Record only sanitized timing/count/status evidence; redact tokens, account identifiers and private broker payloads.

### R6 — Establish evidence of edge before live-capital promotion

**Why:** passing software checks does not establish profitability; zero trusted samples cannot support an edge claim.

**Exact method:** collect broad forward Shadow evidence including losses/rejections across configured strategies, instruments, directions, expiries and regimes. Preserve entry-time predictions and separate AUTO/MANUAL provenance. Use existing historical research and forward research to compare distinct training/test periods, costs/slippage, sample size, drawdown and multiple unseen windows. Show insufficient/overfit/no-edge outcomes honestly. Check that quote/session coverage did not silently narrow the sample.

**Acceptance:** documented out-of-sample results with adequate representative trusted evidence under existing thresholds. Research findings may rank hypotheses; they must not automatically promote a strategy, loosen live risk or increase sizing. Any live promotion remains an explicit operator decision.

**Tools/owners:** existing Evidence Lab, Learning Dashboard, [src/utils/historicalStrategyScreener.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/historicalStrategyScreener.ts), [scripts/historicalResearch.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/scripts/historicalResearch.ts), [src/components/research/HistoricalResearchPanel.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/research/HistoricalResearchPanel.tsx), and existing champion/walk-forward reports. Historical bars/replay analysis are research evidence, not genuine broker fills.

## 4. Other criticisms, exclusions and audit coverage limits

- **Trailing-stop R denominator concern:** investigated but not confirmed; inspected normal trailing uses trailingStopLossPrice separately. Do not change stop/R math based on the unproven concern.
- **Screens present versus usable:** Technical Chart, Evidence Lab, Brain, historical research, Shadow book and LIVE book had source routing. Only the runtime views explicitly described above were exercised; a visible route is not functional certification.
- **Authentication beyond current checks:** a full auth review was not performed. Next method: isolated tests of absent/invalid/expired terminal and operator identity, wrong-account authorization and protected endpoints; use existing terminal/auth owners and named auth tests. Why: verify unauthorized callers cannot control execution or read protected evidence. Keep credentials out of reports.
- **Alerts:** end-to-end delivery was not tested. Next method: first test deduplication/failure paths locally, then perform one authorized test notification to the operator's configured destination and record receipt/failure. Why: a successful enqueue is not delivery. Owners: [server/alertPipeline.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/alertPipeline.ts) and [server/alertIncidentTracker.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/alertIncidentTracker.ts). Do not message recipients without authorization.
- **Backups:** full disaster recovery was not tested. Next method: follow [docs/BACKUP_RESTORE.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/BACKUP_RESTORE.md) to create/validate a backup and restore it into an isolated temporary environment; check checksums, schema and expected record counts without overwriting the live database. Why: a backup filename is not a proven recoverable system.
- **Performance:** no general benchmark or missed-exit latency was measured. Next method: collect existing bounded cycle timing p50/p95/max and endpoint durations under a representative session; isolate an actual bottleneck before architecture changes. Why: structural file splits do not themselves establish faster runtime.
- **Strategy-formula coverage:** every formula/scenario was not audited. Next method: one canonical strategy at a time, deterministic OHLCV/depth fixtures and session/expiry/OCC edge cases; compare expected detection with attribution/disposition and later genuine runtime observations. Why: registration alone does not prove implementation intent. No formula changes are authorized by this documentation phase.
- **Long-lived exit paths:** assess the tick-cap limitation described in W4 during R1. This is a capture-coverage concern, not permission to fabricate post-exit prices or relabel old paths.
- **Transient post-restart HTTP 401:** initially visible; authenticated research access recovered after session restoration. Record sustained recurrence if observed before changing auth/session behavior.
- **Earlier ledger work:** prior option sizing, evidence migration, ownership and exit changes were baseline work. This audit's tests include their regression suites, but no new real broker or multi-instance proof was obtained for them.

These are scoped follow-up checks and limitations; they are not all confirmed new bugs. Do not turn this document into authorization for unrelated redesigns.

## 5. Evidence protocol and order of work

Do R5's bounded read-only rate-limit investigation when convenient; R1/R2/R4 need valid US session data. R3 needs a controlled runtime window. R6 follows collection of trustworthy representative evidence. One subsystem per phase; report the observed block before spending on a speculative fix.

For each runtime check create a sanitized record under the existing docs/verification directory, following [docs/READINESS_CHECKLIST.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/READINESS_CHECKLIST.md) and [docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md).

Record: audit ID, date/time in ET, actual revision (or baseline plus uncommitted build identity), local/cloud environment, Paper/Shadow distinction, feed tier, scenario, expected result, observed result, relevant sanitized proof, pass/fail/insufficient status and remaining uncertainty. Keep secrets, account identifiers and private trade data out of repository records. Inspect private broker details in the authenticated runtime; store only necessary redacted conclusions.

Keep code items FIXED_UNVERIFIED until their named runtime acceptance evidence passes. Update the existing ledger item; do not infer verification from this checklist, a screenshot, a label or a green test suite alone.

## 6. Checks already run and how to reproduce them

The final code phase passed:

    npm test
    npm run lint
    npm run build
    git diff --check

Narrow test method, using an existing runtime without changing dependencies:

    node --import tsx test/executorAdvisory.ts

Substitute the relevant focused test path listed under W1–W8. The canonical full npm runner registers the five new focused test files and isolates test data. Do not run arbitrary database-mutating test scripts against production state.

The initial sandbox full-suite attempt failed to initialize tsx IPC with EPERM; that was an environment restriction. The first executable suite then passed 252/253: its only failure expected the old inline awaited Brain error handler. That assertion was corrected to check the deferred error boundary; the focused suite passed all five tests, and the final full suite passed 253/253. No remaining test failure is hidden by this report.

The production build had non-fatal bundle/import.meta warnings. Build success is not a claim that all warnings or runtime behaviors were independently reviewed. A clean isolated npm ci was not run in this audit; reproducible installation/release certification remains a separate release check if declaring release readiness.

Local runtime checks observed production health HTTP 200, a protected research endpoint returning HTTP 401 without authentication, restored Shadow state/cycles, visible pending-entry labels and successful authenticated research diagnostics. The market was closed; fresh execution proof was not manufactured.

No application code is changed, no checks are rerun and no Git staging is performed for this one-file handoff. The results above belong to the completed audit implementation.

## 7. Invariants preserved

- ALPACA_LIVE evidence marker and the canonical trust/freshness/depth/lot/epoch eligibility checks remain intact.
- Protected learning formulas/modules and researchOnly:true / mayAlterTrading:false invariants were not changed.
- LIVE risk thresholds, arming, kill switches, sizing formulas and safety admission gates were not weakened.
- Shadow opening/closing strategy admission broadened within the regular session as explicitly authorized; genuine execution/evidence gates still apply.
- No paid service, dependency upgrade, new worker, Firestore tick stream or unbounded evidence scan was added.
- package-lock.json and legacy bun.lock were not changed.

## 8. Commit handoff and complete file inventory

Suggested GitHub Desktop summary for this file: **Document first audit results and remaining verification**

Suggested description: Consolidate all eight audit findings, completed solutions, existing test/runtime evidence, six remaining must-do checks, exact verification methods, reasons and audit limitations. This commit adds documentation; the recorded implementation passed 253/253 suites, lint/build and local restart checks, while market-session proof remains pending.

The completed audit implementation touched the files below. This is its inventory, not a staging instruction: this handoff changes only 1staudit.md. The two build-state JSON files were test-runner-generated metadata; no generated market dataset or broker credential file was part of the audit batch.

- [state-files.json](/Users/dinesh/Documents/GitHub/MarineDriveOne/state-files.json)
- [state.json](/Users/dinesh/Documents/GitHub/MarineDriveOne/state.json)
- [PROJECT_LEDGER.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/PROJECT_LEDGER.md)
- [docs/CODE_MAP.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/CODE_MAP.md)
- [docs/WIRING_AUDIT_2026-10-08.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/WIRING_AUDIT_2026-10-08.md)
- [scripts/run-tests.mjs](/Users/dinesh/Documents/GitHub/MarineDriveOne/scripts/run-tests.mjs)
- [server/autoTraderExecutor.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/autoTraderExecutor.ts)
- [server/evidenceWindowDiagnostics.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/evidenceWindowDiagnostics.ts)
- [server/executorAdvisory.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/executorAdvisory.ts)
- [server/exitPathStore.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/exitPathStore.ts)
- [server/exitResearchInputs.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/exitResearchInputs.ts)
- [server/learningScheduler.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/learningScheduler.ts)
- [server/routes/learningPipelineRoutes.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/routes/learningPipelineRoutes.ts)
- [server/serverCandleProvider.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/serverCandleProvider.ts)
- [server/tradeEvidenceStore.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/server/tradeEvidenceStore.ts)
- [src/components/ShadowBookPanel.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/ShadowBookPanel.tsx)
- [src/components/positions/ClosedTradesTable.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/positions/ClosedTradesTable.tsx)
- [src/components/positions/TradeBadges.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/positions/TradeBadges.tsx)
- [src/components/research/EvidenceResearchLab.tsx](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/components/research/EvidenceResearchLab.tsx)
- [src/hooks/useAlpacaHttpSync.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useAlpacaHttpSync.ts)
- [src/hooks/useAutoTraderEngine.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useAutoTraderEngine.ts)
- [src/hooks/useCandleCache.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/hooks/useCandleCache.ts)
- [src/utils/autoTraderCandidatePolicy.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/autoTraderCandidatePolicy.ts)
- [src/utils/casCandidateProducer.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/casCandidateProducer.ts)
- [src/utils/counterfactualRiskBasis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/counterfactualRiskBasis.ts)
- [src/utils/exitPathAnalysis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/exitPathAnalysis.ts)
- [src/utils/liveAuthorityReconciliation.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/liveAuthorityReconciliation.ts)
- [src/utils/liveAuthoritySync.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/src/utils/liveAuthoritySync.ts)
- [test/autoTraderCandidatePolicy.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/autoTraderCandidatePolicy.ts)
- [test/casCandidateProducer.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/casCandidateProducer.ts)
- [test/counterfactualRiskBasis.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/counterfactualRiskBasis.ts)
- [test/evidenceWindowDiagnostics.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/evidenceWindowDiagnostics.ts)
- [test/executorAdvisory.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/executorAdvisory.ts)
- [test/exitResearchInputs.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/exitResearchInputs.ts)
- [test/liveAuthorityReconciliation.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/liveAuthorityReconciliation.ts)
- [test/marineDriveBrainResponsibility.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/marineDriveBrainResponsibility.ts)
- [test/tradeBadges.ts](/Users/dinesh/Documents/GitHub/MarineDriveOne/test/tradeBadges.ts)

GitHub Desktop method for a documentation-only commit: select this repository, select only 1staudit.md in Changes, review its contents, enter the suggested summary (or your own), and commit on the branch shown by Desktop. Existing audit code changes remain available for your separate review and commit. Commit and push are operator actions; neither was performed here.

Original discovery evidence and baseline line references remain in [docs/WIRING_AUDIT_2026-10-08.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/docs/WIRING_AUDIT_2026-10-08.md); compact ownership/status remains in [PROJECT_LEDGER.md](/Users/dinesh/Documents/GitHub/MarineDriveOne/PROJECT_LEDGER.md). This file is the consolidated explanation and execution checklist, not a replacement for canonical code navigation or runtime evidence records.
