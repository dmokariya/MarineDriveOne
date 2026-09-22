# MarineDrive / MarineDrive Terminal - Code Map & Navigation Directory

## 0. Issue → owner quick index

Start here for a fix; open the detailed sections below only when a row is not enough. Run the narrowest listed test for the change.

| User issue | First file / module | Second place if required | Relevant test |
|---|---|---|---|
| Google / operator auth, lockout, terminal session | `server/terminalAuth.ts` | `server/utils/googleIdToken.ts`, `server/operatorAuth.ts`, `src/components/TerminalSecurityLock.tsx` | `test/terminalAuthentication.ts`, `test/operatorAuthSignature.ts`, `test/googleIdToken.ts` |
| Alpaca credentials / environment / paper-live selection | `server/adapters/alpacaAdapter.ts` | `server/routes/alpacaRoutes.ts`, `src/components/AlpacaConnectionModal.tsx` | `test/alpacaCredentialsPersistence.ts`, `test/alpacaConnectionModal.ts` |
| Durable Alpaca credential storage (Secret Manager, precedence) | `server/credentialStore.ts` | `server/adapters/alpacaAdapter.ts` (resolver + boot hydration), `server.ts` (boot) | `test/alpacaDurableCredentials.ts` |
| Canonical Alpaca connection state (phase, entitlement, readiness) | `server/alpacaConnectionState.ts` | `server/routes/alpacaRoutes.ts` (`/api/alpaca/connection-state`), `server/routes/autoTraderRoutes.ts`, `src/hooks/useAlpacaConnectionState.ts` | `test/alpacaConnectionState.ts` |
| Alpaca diagnostics / "why is it failing" | `server/alpacaDiagnostics.ts` | `server/routes/alpacaRoutes.ts` (`/api/alpaca/diagnose`) | `test/liveArmAndDiagnostics.ts` |
| Market-data entitlement / feed tier (IEX/SIP/OPRA) | `server/adapters/alpacaAdapter.ts` (`getEntitlements`) | `server/utils/alpacaStream.ts` (`classifyFeedProvenance`) | `test/alpacaApiContract.ts`, `test/alpacaStream.ts` |
| REST quotes (freshness, missing, trust) | `server/serverQuoteProvider.ts` | `server/alpacaQuoteMapping.ts`, `src/hooks/useAlpacaHttpSync.ts` | `test/alpacaQuoteFreshness.ts`, `test/alpacaApiContract.ts` |
| WebSocket / feed transport | `server/utils/alpacaStream.ts` | `server/utils/alpacaStreamProtocol.ts`, `src/utils/alpacaStreamManager.ts`, `src/hooks/useAlpacaStreamSync.ts` | `test/alpacaStream.ts` |
| US market sessions / ET clock / holidays | `server/utils/usMarketSession.ts` | `src/utils/etClock.ts`, `src/utils/marketCalendar.ts`, `src/utils/usTradingCalendar.ts` | `test/marketCalendar.ts`, `test/marketSessionReplay.ts` |
| Options / OCC contracts / expiry | `src/utils/occOptionParser.ts` | `src/utils/quant/symbolParser.ts`, `src/utils/optionEngine.ts` | `test/occOptionParser.ts`, `test/candidateUniverseAndExpiry.ts` |
| Scanner / candidates / universe | `src/utils/quant/signalScanner.ts` | `src/utils/quant/candidateUniverse.ts`, `src/utils/autoTraderCandidatePolicy.ts` | `test/candidateUniverseAndExpiry.ts`, `test/quoteCoverage.ts` |
| AutoTrader lifecycle / cycles / not trading | `src/hooks/useAutoTraderEngine.ts` | `server/autoTraderExecutor.ts`, `server/autoTraderState.ts`, `src/utils/autoTraderDiagnostics.ts` | `test/automationTickReliability.ts`, `test/serverAutoTraderExecutor.ts` |
| Browser vs server ownership / double-dispatch | `src/hooks/useAutoTraderOwnership.ts` | `src/utils/autoTraderOwnership.ts`, `src/utils/outboxOwnership.ts`, `src/hooks/useAutoTraderServerState.ts` | `test/autoTraderOwnership.ts`, `test/autoTraderServerState.ts` |
| Shadow mode / capacity / verification | `src/utils/autoTraderCapacity.ts` | `src/utils/shadowExecutionPreparation.ts`, `src/utils/shadowLifecycleTracker.ts`, `src/utils/shadowEvidence.ts` | `test/shadowPolicyBroadness.ts`, `test/shadowLifecycle.ts`, `test/shadowExitUnverified.ts` |
| Paper mode | `server/adapters/alpacaAdapter.ts` (env resolution) | `src/components/AlpacaConnectionHeader.tsx` | `test/alpacaCredentialsPersistence.ts`, `test/alpacaApiContract.ts` |
| LIVE arming / readiness | `server/liveArmStore.ts` | `src/components/LiveArmConfirmModal.tsx`, `src/utils/readinessTree.ts` | `test/liveArmAndDiagnostics.ts`, `test/readinessTree.ts` |
| Entries | `src/utils/alpacaEntryResolution.ts` | `src/utils/alpacaEntryExecution.ts`, `src/utils/livePositionConstructor.ts` | `test/alpacaEntryResolution.ts` |
| Exits / square-off / trailing | `src/utils/alpacaExitExecution.ts` | `src/hooks/usePositionManager.ts`, `src/utils/liveExitResolution.ts`, `src/utils/dualLegComboExit.ts` | `test/shadowExitUnverified.ts`, `test/closureLifecycle.ts` |
| Risk gates / governor / daily loss | `src/utils/riskGate.ts` | `src/utils/portfolioRiskGovernor.ts`, `src/utils/positionRiskGuardian.ts`, `server/riskEnforcement.ts` | `test/portfolioRiskGovernor.ts`, `test/serverRiskEnforcement.ts` |
| USD accounting / fees / sizing | `src/utils/usTransactionCosts.ts` | `src/utils/riskGate.ts` (`calculateTransactionCosts`) | `test/optionsAndSizingMath.ts` |
| Reconciliation | `src/utils/alpacaReconciliation.ts` | `src/utils/brokerReconciliation.ts`, `src/utils/reconciliationHealth.ts`, `src/hooks/useAlpacaHttpSync.ts` | `test/alpacaReconciliation.ts`, `test/brokerReconciliationAndSafety.ts` |
| Positions / orders | `src/hooks/usePositionManager.ts` | `src/utils/alpacaOrderApi.ts`, `src/components/positions/*` | `test/alpacaOrderApi.ts`, `test/alpacaOrderIdempotency.ts` |
| Evidence / trusted outcomes | `src/utils/shadowEvidence.ts` | `server/tradeEvidenceStore.ts`, `server/routes/tradeEvidenceRoutes.ts` | `test/evidenceIntegrity.ts`, `test/evidenceChainEndToEnd.ts`, `test/evidenceLegacySchemaMigration.ts` |
| Forward evidence / learning eligibility | `src/utils/forwardEvidence.ts` | `src/utils/learningEligibility.ts`, `src/utils/learningPipelineOrchestrator.ts`, `src/utils/probabilityCalibrator.ts` | `test/forwardEvidence.ts`, `test/learningPipelineOrchestrator.ts` |
| Champion / Challenger research | `src/utils/championEvaluation.ts` | `src/utils/learningDashboardComputation.ts`, `src/components/ChampionChallengerPanel.tsx` | `test/championEvaluation.ts`, `test/championLifecycleIntegration.ts` |
| Shadow strategy lifecycle / Brain / operator questions | `src/utils/marineDriveBrain.ts` | `server/marineDriveBrainStore.ts`, `server/routes/marineDriveBrainRoutes.ts`, `src/utils/marineDriveBrainDiagnostics.ts`, `src/screens/BrainScreen.tsx`, `src/utils/autoTraderShadowRotation.ts` (bounded SHADOW-only nudge) | `test/marineDriveBrain.ts`, `test/marineDriveBrainDiagnostics.ts`, `test/marineDriveBrainAllocation.ts` |
| Alerts (Telegram / email / incidents) | `server/alertPipeline.ts` | `server/alertIncidentTracker.ts`, `src/utils/alertEmit.ts`, `src/utils/clientAlertBridge.ts` | `test/alertPipeline.ts`, `test/clientAlertBridge.ts` |
| Mobile Ops dashboard | `src/components/MobileOperatorDashboard.tsx` | `src/components/OperationsCenterModal.tsx`, `server/routes/operationsRoutes.ts` | `test/reactComponentInfrastructure.ts` |
| Learning scheduler | `server/learningScheduler.ts` | `server/routes/learningPipelineRoutes.ts` | `test/learningRuntimeSeparation.ts`, `test/learningPipelineOrchestrator.ts` |
| Cloud Run / deployment / startup | `server.ts` | `index.html` (bootstrap), `docs/DEPLOYMENT_TODO.md`, `docs/READINESS_CHECKLIST.md` | `test/pushQualityHardening.ts` |

Reliability owners: `server/terminalAuth.ts` owns signed terminal sessions; `src/hooks/useAutoTraderOwnership.ts` and `src/utils/autoTraderOwnership.ts` own browser dispatch exclusivity/offline notices; `src/utils/outboxOwnership.ts` owns durable retry account matching. `scripts/run-tests.mjs` owns isolated suite execution. Deployment handoff: `docs/BATCH_HANDOFF.md`.
Remix context: MarineDrive is the Alpaca/US terminal remix of GoldenGate (the primary upstream app). Bug-fixes from GoldenGate are selectively ported; India/Zerodha specifics are discarded.

**GoldenGate→MarineDrive fork (GG-MD-001) — Phase 1 classification:**
- **KEEP EXACTLY:** `tradingPhilosophy.ts`, `strategyMandates.ts`, `learningEligibility.ts`, `championEvaluation.ts`, `shadowExplorationBuckets.ts`, `learningPipelineOrchestrator.ts`, `evidenceSummary.ts`, `exitLearningResearch.ts`, `executionBoundary.ts`, `shadowLifecycleTracker.ts`, `coverageFunnelMetrics.ts`, `blackScholes.ts`, `orderFlowDepth.ts`, `multiTimeframeConfluence.ts`, `killSwitchExecutionDrill.ts`, `brokerOrderTimeoutRecovery.ts`, `brokerRestartRecovery.ts`, `dualLegComboExit.ts`, `autoTraderCandidatePolicy.ts`, `probabilityCalibrator.ts` (logic), `opportunityReplay.ts` (structure)
- **KEEP LOGIC, RENAME MARKER**: `shadowEvidence.ts` — `ZERODHA_KITE_LIVE` → `ALPACA_LIVE` literal string replacement in `isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome` and their tests (P4 only). This is the ONLY permitted touch of learning files — literal string replacement only, nothing else. Learning logic/math/eligibility MUST NOT change. Never weaken quote freshness/depth requirements or sample eligibility thresholds.
- **KEEP LOGIC, GENERALIZE:** `riskGate.ts` (liquidity thresholds), `confluenceEngine.ts` (VIX input), `signalScanner.ts` (instrument input), `positionRiskEngine.ts` (lot → contract-multiplier), `casStrategy.ts` (time windows), `quoteLookup.ts` (exchange prefixes), `symbolParser.ts` (CE/PE → CALL/PUT)
- **KEEP LOGIC, RENAME CURRENCY FIELDS:** `capitalAllocationResearch.ts`, `capitalProductivityMetrics.ts`, `probabilityCalibrator.ts` (`INR` → `USD` type fields)
- **REPLACE:** `zerodhaAdapter.ts` → `alpacaAdapter.ts`, `kiteTickerManager.ts` → `alpacaStreamManager.ts`, `zerodhaOrderNormalization.ts` → `alpacaOrderNormalization.ts`, `server/routes/zerodhaRoutes.ts` → `alpacaRoutes.ts`, `useZerodhaKiteSync.ts` → `useAlpacaStreamSync.ts`, `istClock.ts` → `etClock.ts`, `data/contracts.ts` → US instrument universe, `server/routes/zerodhaRoutes.ts` hardcoded tokens/URLs

This index map allows instant, 1-step navigation across the entire codebase without repository scanning.

## How to Use This Map

Use §0 above to locate the owning subsystem; use the detailed sections below only when a row is not enough. Current work status and the single next action live in `/PROJECT_LEDGER.md`; repository-wide search, editing, safety, and verification rules live in `/ENGINEERING.md`; the day-to-day engineering workflow (start small, execution independence, diagnostics-first, verification cadence, test hygiene, concise reports) lives in `/docs/CODE_MAP.md`. Update this map whenever code ownership moves.

Tracking documents: completed summaries live in `/docs/COMPLETED_LEDGER.md`; implemented-but-unverified detail lives in `/docs/FIXED_UNVERIFIED_LEDGER.md`; environment and market-session checks live in `/docs/READINESS_CHECKLIST.md`. Runtime full-auto Shadow proof lives in `/docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md`. Read them only when the task concerns their scope. Self-serve verification checklists for each FIXED_UNVERIFIED item live in `/docs/verification/` (README + TEMPLATE + one file per item) — click through each in the live environment to capture real runtime/deployment evidence.

Founder/product memory lives in `/docs/FOUNDER_JOURNEY.md`; update it when Dinesh's thinking, roadmap, or tradeoff decisions materially change.

Cross-app sharing documents: `/docs/CROSS_APP_LEARNING_PROTOCOL.md` defines what MarineDrive and a future MarineDrive app may share; `/docs/CROSS_APP_FIX_LOG.md` stores reusable bug/fix lessons; `/docs/MARINEDRIVE_FORK_NOTES.md` lists fork-safe copy/replace rules.

## 1. Top-Level Entry Points & Hooks
- `src/App.tsx`: Top-level orchestration, state providers, layout shell & modal routing (~875 lines; further extraction pending).
- `src/hooks/useAutoTraderEngine.ts`: Autonomous trade scanner loop, funnel ranking & auto-entry policy.
- `src/hooks/useStableInterval.ts`: Quote-independent scheduling with latest committed callbacks for entry and risk workers. Optional `catchUpOnVisible` fires one immediate cycle when a backgrounded/throttled tab returns to the foreground (wired into `useAutoTraderEngine` + `usePositionManager`) so an app-open loop never silently idles.
- `src/components/MobileOperatorDashboard.tsx`: phone/tablet operator console (`block lg:hidden`) — server-authoritative AutoTrader status, START/STOP, real Alpaca P&L/equity, ops lines, alert channels, and a real server kill switch (≥44px targets).
- `src/utils/autoTraderCapacity.ts`: Separate bounded manual/automatic Shadow capacity; existing global Live cap.
- `src/utils/executionBoundary.ts`: Thin typed boundary between execution and learning/audit side effects. `emitEvidenceSafely` guarantees a journal/counterfactual/Firestore/telemetry side effect can never throw into, delay, or break order placement, risk logic, or exits; failures are recorded into a bounded non-trading buffer. Never changes trading behavior.
- `src/utils/autoTraderDiagnostics.ts`: Pure, bounded observation of WHY the AutoTrader did not trade (rejection reason categories), with `observed = eligible + blocked` reconcile invariant and a single-slot publisher for read-only debug UI; never affects trading.
- `src/utils/autoTraderCapacityReport.ts`: Pure Shadow/Live capacity model surfacing open automated/manual Shadow positions, configured capacity, remaining session quota, heat (read-only), and a block reason; never alters risk limits.
- `src/components/AutoTraderCapacityPanel.tsx`: Compact read-only navbar panel showing AutoTrader capacity, session quota, heat, and latest rejection diagnostics.
- `src/utils/signalActionLevels.ts`: Direction-aware action risk/reward distances and entry-level geometry validation.
- `src/hooks/usePositionManager.ts`: Position manager, live/shadow order routing, Risk Guardian (SL/TSL/Breakeven) & square-off (~680 lines; modularized with sub-utilities).
- `src/hooks/useAutomaticEodSnapshot.ts`: Idempotent weekday 15:30 IST EOD archive trigger and summary-open orchestration.
- `src/hooks/useZerodhaKiteSync.ts`: HTTP quote polling (3s), request-overlap guards & broker reconciliation; merges `useAlpacaStreamSync` stream quotes into the quote store and exposes transport `wsStatus` from the Alpaca stream (Kite `useKiteTickerSync` retained as dead compat shim).
- `src/hooks/useKiteTickerSync.ts`: Dedicated Kite WebSocket client lifecycle, dynamic subscription batching, heartbeat guard & 4 explicit connection statuses (dead Kite surface retained as compat shim).
- `src/hooks/useAlpacaStreamSync.ts`: Hosts the browser Alpaca stream client (GG-MD-WS-001); auto-connects/restarts only on symbol-set change, exposes honest transport status.
- `src/utils/alpacaStreamManager.ts`: Browser-side Alpaca stream client consuming the terminal-authenticated SSE bridge; SSE parse + `NormalizedQuote` overlay (`source: ALPACA_LIVE` only for fresh trade+bid+ask), bounded retry/backoff. Keys never reach the browser.
- `server/utils/alpacaStream.ts`: Server-side Alpaca WebSocket hub (GG-MD-WS-001) — server-env auth, bounded symbol subscriptions (IEX 30/SIP 250), reconnect backoff, sequence-gap degradations, batch broadcast to up to 8 SSE clients; pure mapping helpers `mapStreamQuote`/`computeSymbolLimit`/`buildSubscribePayload`/`backoffDelayMs` are unit-tested. Feed-provenance classifier (GG-MD-FEED-001): `isOptionSymbol` (OSI/CE-PE) + `classifyFeedProvenance` → `IEX`/`SIP`/`OPRA`/`INDICATIVE`; `mapStreamQuote` fails closed so an un-entitled option quote (INDICATIVE) can never reach trusted `ALPACA_LIVE` source.
- `server/alpacaHeartbeat.ts`: Off-hours Alpaca connectivity heartbeat (GG-MD-HB-001) — bounded, cached (10s TTL), authenticated REST probe (`getAccount`) returning `{ connected, probe, accountStatus, lastVerifiedAtMs, lastError }`, classified via `classifyProbeHttpStatus` (auth vs transport). Observability only; never places orders or touches risk/learning.
- `server/routes/alpacaRoutes.ts`: Alpaca config/account/quotes + terminal-auth SSE stream bridge; quotes stamp `feedProvenance`, config reports `feedTier` (`IEX_FREE`/`SIP_CORE`) + `optionEntitlement` (`OPRA`/`NONE`/`UNKNOWN`) (GG-MD-FEED-001). `GET /api/alpaca/heartbeat` exposes the heartbeat + server stream snapshot + market session. Clock/calendar endpoints use the shared `server/utils/usMarketSession.ts` ET gate (GG-MD-CLK-001).
- `server/utils/usMarketSession.ts`: Canonical US/ET market-session gate (GG-MD-CLK-001) — `getMarketSessionET` + US holidays + bounded 30-entry cache, shared by `alpacaRoutes` clock/calendar endpoints and the `risk-state` session field. `src/utils/marketCalendar.ts` (India holidays) is legacy, not in the session path.
- `src/utils/optionEngine.ts`: `buildOptionTradingSymbol` emits standard US OCC symbols (`SPY250228C00580000`); `UNDERLYING_CONFIGS` uses US exchanges (CBOE), no `NFO` remnants. `src/utils/quant/symbolParser.ts` `parseContractSymbol` is OCC-aware. See `docs/OPTION_MULTIPLIER_AUDIT.md` for the 100× option-contract sizing audit.
- `src/utils/effectiveSampleSize.ts`: independence-aware effective sample size (research/reporting only; never changes eligibility).
- `src/utils/learningDashboardComputation.ts`: read-only Learning Dashboard computation — reuses `isTrustedLearningOutcome`/`championEvaluation`/`probabilityCalibrator`; ET clock; USD display fields. `src/components/LearningDashboard.tsx` + `src/components/ChampionChallengerPanel.tsx` render it under Research → Learning Dashboard (`QUANT_LEARNING`). Approve/Reject buttons are LOCAL UI state only — never persisted, never auto-promote.
- `server/terminalAuth.ts` + `server/utils/googleIdToken.ts`: Google-only terminal sessions (GG-029) — no built-in password, fail-closed without `TERMINAL_MASTER_HASH`/`TERMINAL_PASSWORD`, mint only via `POST /api/auth/google` (tokeninfo-verified ID token + `MARINEDRIVE_OPERATOR_ALLOWLIST`). Read-only `GET /api/auth/status` exposes the fail-closed barrier. Lock screen is `src/components/TerminalSecurityLock.tsx` (Google button + auth-status banner).
- `server/riskEnforcement.ts`: GGMD-03 server-side risk admission (kill-switch/loss/consecutive-loss gates, reduce-only flattening allowed) run before `placeOrder` in `alpacaRoutes`.
- `server/riskStoreDurable.ts`: Durable (Firestore) mirror + hydration of the risk store (kill switch / daily loss) so it survives a Cloud Run redeploy; fail-closes when the backend is unreachable on a fresh instance.
- `server/evidenceDurableMirror.ts`: Automatic, throttled server-side backup of the SQLite evidence store to Firestore + boot hydration, so verified outcomes survive a Cloud Run redeploy with no browser tab open.
- `server/inFlightBasketStore.ts`: GGMD-07 durable account/mode-scoped in-flight basket journal (restart-surviving, resolved-only retention bound).
- `src/utils/clientAlertBridge.ts`: GGMD-30 bounded, non-blocking alert bridge (dedupe/rate-limit, swallow-safe sink) wired to Alpaca transport status.
- `src/utils/shadowExecutionPreparation.ts`: GGMD-05 — unverified Shadow exit returns `approved:false` (price 0), caller keeps position open; OCC-based option detection.
- `server/verification/` (GG-VERIFY): typed verification recipes + crash-safe engine + authoritative store + passive evidence log. `server/routes/verificationRoutes.ts` exposes read-only `GET /api/verification`, operator `POST /api/verification/run` (Run due checks) and `POST /api/verification/signoff`; `src/components/RuntimeVerificationPanel.tsx` renders the read-only panel. Observational only — never enables Live, places orders, relaxes risk, or synthesizes evidence.
- `server/adapters/alpacaAdapter.ts`: `AlpacaServerAdapter` (server-env crypto secrets only), data-feed resolution (`ALPACA_DATA_FEED` IEX default), and FailSoft `getEntitlements()` (`GET /v2/{feed}/entitlements`, 5-min bounded cache, null on error) feeding feed-tier/OPRA classification (GG-MD-FEED-001). `getAlpacaServerAdapter()` exposes one shared singleton (entitlement + OI caches).
- `server/alpacaQuoteMapping.ts`: canonical mapping of raw Alpaca stock/option snapshots → `AlpacaQuoteOut`/`AlpacaOptionSnapshotOut` with the shared trust gate (`isQuoteTrusted`). Extracted from `alpacaRoutes` so the REST path and the server executor make identical trust decisions (GG-ZERO-IDLE-02).
- `server/serverQuoteProvider.ts`: server-side Alpaca REST quote provider (`fetchServerQuotes`, `extractSpotIndices`) for the no-browser executor — batch equity/option snapshots + OI, normalized to `NormalizedQuote`, `source:'ALPACA_LIVE'` only when trusted. Fails closed.
- `server/autoTraderExecutor.ts`: server-side AutoTrader execution engine (GG-ZERO-IDLE-02, US/Alpaca). Reuses canonical `scanGoldenFunnelUniverse`/eligibility/policy/risk-governor/risk-guardian/shadow-evidence; SHADOW-only (LIVE stays browser/ARM-gated); persists open positions (`autotrader_executor_state.json`) and hydrates on restart; writes one `VERIFIED_SHADOW` outcome per close to the server evidence store. Single AUTO executor — the browser yields via `useAutoTraderEngine.serverExecutorActive`.
- `src/main.tsx`: React DOM mount point.
- `server.ts`: Express API server, Zerodha Kite proxy & WebSocket bridge.
- `server/telemetry.ts`: OpenTelemetry OTLP traces/metrics wrapper; observability must fail gracefully without affecting trading.
- `server/routes/observabilityRoutes.ts`: Protected observability health endpoint (`/api/observability/health`) with redacted exporter status.
- `server/routes/shadowSampleRoutes.ts`: Protected read-only GG-005 helper endpoint (`/api/evidence/shadow-sample-progress`) reporting trusted-AUTO sample count and 30/100 targets; never alters trading.
- `metadata.json`: App identity and permissions.

## 2. Navigation & Headers
- `src/components/TerminalHeader.tsx`: Main terminal identity and utility header; owns compact/mobile live-mode protection.
- `src/components/GoogleAuthButton.tsx`: Home screen Google authentication status indicator & cloud session manager.
- `src/components/AlpacaConnectionHeader.tsx`: Alpaca US broker connection header — Paper ACTIVE, equity/buying-power/cash (with `getTerminalAuthHeaders()` on every fetch, `AlpacaConfigResponse`/`AlpacaAccountResponse` canonical contract, gate display). Feed-tier badge `FEED: SIP CORE`/`FEED: IEX FREE` (+ `· OPRA`) from config (GG-MD-FEED-001). Off-hours-aware connection badge shows `ALPACA: <ENV> CONNECTED · verified Xs ago` + server stream state via `buildAlpacaConnectionDisplay` (GG-MD-HB-001).
- `src/components/ZerodhaConnectionHeader.tsx`: Legacy Zerodha Kite login modal (quarantined/inactive in US profile).
- `src/utils/marketDataTransport.ts`: Broker-neutral `MarketDataTransportStatus` (`WS_CONNECTED`/`WS_DEGRADED`/`HTTP_FALLBACK`/`DISCONNECTED`), re-exported by `kiteTickerManager.ts` for compat.
- `src/components/WorkspaceNavBar.tsx`:
  - **Row 1 (Tabs)**: `🎯 LIVE SNIPER HUB`, `💼 POSITIONS & ORDERS`, `📊 VERIFIED P&L`, `🔬 RESEARCH & QUANT LABS`, `📜 AUDIT & JOURNAL LOGS`
  - **Row 2 (Middle Utilities in order)**: `🚨 EMERGENCY STOP`, `🤖 START AUTO-TRADE`, `📊 PE/CE BREAKDOWN`, `🧠 QUANT JOURNAL`, `📁 DATA LOGBOOK`, `🧺 BASKET / HEDGE`
- `src/components/LiveTickerBar.tsx`: Real-time US benchmark ticker strip (SPY, QQQ, DIA, IWM, VIX) with USD formatting.
- `src/components/LiveTradingCautionBanner.tsx`: High-contrast warning banner when Real Live Mode is engaged.

## 3. Dedicated Screen Views (`src/screens/`)
- `src/screens/SniperHubScreen.tsx`: Main Sniper Hub Screen — integrates Contract Universe radar (`ContractCatalog.tsx`), Quick Strike Ribbon (`QuickSelectRibbon.tsx`), and Signal execution cards (`LiveSignalsView.tsx`).
- `src/screens/PositionsDeskScreen.tsx`: Positions & Orders Screen — integrates Performance summary (`TradingPerformanceSummary.tsx`) and Active Positions Desk (`PositionsTracker.tsx`).
- `src/screens/QuantResearchScreen.tsx`: Lazy-loaded research hub wrapper for Option Chain (`OptionChainView.tsx`), Regime Discovery (`SetupRegimeDiscoveryMatrix.tsx`), Microstructure (`MicrostructureExecutionLab.tsx`), Opportunity Replay (`OpportunityReplayView.tsx`), Quant Lab (`StrategyResearchLab.tsx`), and Audit Logs (`ExecutionLogs.tsx`).
- `src/components/UnifiedPnLDashboard.tsx`: Verified P&L Statement, trade logbook, tax calculations, cumulative equity curve.

## 4. Modal Dialogs & Tools
- `src/components/SettingsModal.tsx`: Guarded Terminal Settings panel — 9 tabs (UI/Layout, Shadow, Live, Diagnostics, Quote, Learning, Security, Storage, Observability) with GREEN (safe editable) / AMBER (confirmation) / RED (locked/constitutional) levels, Save/Reset, and WIRED vs STAGED badges. Read-only; never alters trading/risk/learning.
- `src/config/terminalSettings.ts`: Declarative settings schema registry + `WIRED_UI_SETTING_KEYS`; pure data, defines which settings are editable vs constitutional.
- `src/utils/terminalSettingsStore.ts`: Bounded localStorage-backed settings store (`marinedrive_settings_v1`, ≤16 KiB, editable keys only) + typed `readUiFlags()` for UI/diagnostic display flags; never stores secrets and is never imported by execution modules.
- `src/components/EmergencyStopModal.tsx`: Emergency kill-switch for immediate position square-off and auto-trader halt.
- `src/components/AutoTraderConfirmModal.tsx`: Confirmation prompt to start automated execution.
- `src/components/TradeAnalyticsReportModal.tsx`: PE vs CE win/loss ratio, profit factors, institutional analytics report.
- `src/components/QuantLearningJournalModal.tsx`: Quant Trade Journal & empirical learning memory.
- `src/components/TradeTraceabilityAuditModal.tsx`: End-to-end trade evidence audit modal (Signal & Depth -> Journal Record -> Bayesian Calibrator).
- `src/components/DataFilesLogbook.tsx`: Local database logbook, rejected trades, price error logs & CSV/JSON export.
- `src/components/LearningHealthFunnelCard.tsx`: 7-stage learning health funnel visual pipeline & exclusion breakdown card.
- `src/components/PositionDetailModal.tsx`: Read-only detail view of a single open/closed position; opened by clicking a row in `PositionsTable.tsx`. Never alters trading, ranking, persistence, or learning.
- `src/components/MultiStrikeBasketModal.tsx`: Multi-strike basket & hedge order builder.
- `src/components/TerminalSecurityLock.tsx`: Passcode & PIN lock screen for terminal security.
- `src/components/HelpKnowledgeModal.tsx`: System documentation & quant engine knowledge base.

## 5. Quantitative Engines (`src/utils/`) & Broker Adapters (`src/adapters/`)
- `src/adapters/brokerAdapter.ts`: Canonical Broker Adapter interfaces (Quote, OrderRequest, OrderResult, Position, Margin).
- `src/adapters/zerodhaAdapter.ts`: Zerodha Kite broker adapter implementation wrapping raw Kite Connect payloads into canonical domain shapes.
- `src/utils/occOptionParser.ts`: Shared OCC option-symbol parser/builder (moved from `server/utils/`; pure). Used by the server option routes and the client execution path.
- `src/utils/alpacaOrderApi.ts`: Thin typed client over the terminal-auth'd `/api/alpaca/*` order endpoints (server-env keys, never browser keys); pure status/side/type normalizers.
- `src/utils/alpacaEntryResolution.ts`: Maps a `LiveTradeSignal` to a broker-native Alpaca order request (equity ticker or OCC option symbol); fails closed when option expiry/strike is incomplete.
- `src/utils/alpacaEntryExecution.ts`: Live Alpaca entry core (resolve → portfolio-risk governor → place → poll → construct position); consumed by `usePositionManager` via a thin wrapper.
- `src/utils/alpacaExitExecution.ts`: Live Alpaca square-off core (place → poll → journal → remove position); linked-combo recursion delegated back to the hook.
- `src/utils/alpacaReconciliation.ts`: Pure mapping from raw Alpaca positions/orders into `ActivePosition`/`TradeOrder` (broker-synced positions stay unverified).
- `src/hooks/useAlpacaAccountStatus.ts`: Lightweight Alpaca Paper connection status for the LIVE-mode gate (no browser keys).
- `src/hooks/useAlpacaConnectionHeartbeat.ts`: Polls terminal-auth `/api/alpaca/heartbeat` (30s, hidden-tab skipped) so the header proves Alpaca connectivity off-hours; server REST truth + stream snapshot (GG-MD-HB-001). `buildAlpacaConnectionDisplay`/`formatVerifiedAge` live in `src/utils/marketSessionDisplay.ts`.
- `src/utils/quantEngine.ts`: Main barrel export for all quantitative models.
- `src/config/tradingPhilosophy.ts`: Machine-readable MarineDrive constitution: survival-first objective, diagnostic-only win-rate/trade-count rules and learning autonomy boundaries.
- `src/config/strategyMandates.ts`: Strategy mandate metadata helper for COMPOUNDER/ASYMMETRIC/EXCEPTIONAL/RESEARCH evaluation and outcome provenance without changing formulas.
- `src/utils/learningEligibility.ts`: Canonical trusted-sample/session-span/OOS/regime-context eligibility gate for learning consumers.
- `src/utils/evidenceSummary.ts`: Canonical read-only reporting fingerprint (GG-FB-01) — `buildEvidenceSummary(outcomes)` computes ONE unified `{uniqueTradingDays, calendarSpanDays, maxSingleDayContributionPct, regimeDistribution, volatilityDistribution, totalTrustedCount}` surfaced verbatim on capital-allocation, exit-learning and Shadow-bucket reports so all three reconcile identically. REPORTING ONLY: it never computes the learning decision, so each module's eligibility behavior is byte-identical.
- `src/utils/capitalAllocationResearch.ts`: Capital-efficiency report, canonical learning eligibility consumer and mandate-aware research ranking output. Surfaces the unified `evidenceSummary` report field (GG-FB-01) on `CapitalEfficiencyGroup`s and the top-level report while keeping its own eligibility decision unchanged.
- `src/utils/exceptionalOpportunity.ts`: Event-state and NORMAL/STRONG/EXCEPTIONAL_CANDIDATE classification helper plus bounded runner-policy provenance; does not change normal entries/exits by itself.
- `src/utils/instrumentExpressionResearch.ts`: Research-only comparison of instrument expressions (equity/future/weekly/monthly) by mandate; never auto-switches instruments (GG-051).
- `src/utils/championEvaluation.ts`: Shadow-only Champion/Challenger evaluation with multi-day/OOS promotion gates and an explicit approval step; never auto-promotes to Live (GG-053). Includes GG-LR-01 lifecycle: champion history/rollback (`recordChampionSnapshot`, `preserveChampionBeforePromotion`, `rollbackChampion`), HYPOTHESIS lifecycle stage, R-distribution/drawdown/capital/regime comparison, and read-only `ChallengerResearchContext`/`championResearchBoost`. `src/utils/autoTraderShadowRotation.ts` may accept an optional `ShadowResearchContext` to surface challengers in SHADOW only (LIVE and no-context paths are unchanged). GG-FB-02 extends that context with optional `priorityAdjustments`/`pipelineAudit` so the read-only pipeline can apply bounded soft ranking deltas (clamped [-5,+8]) in SHADOW only; LIVE ranking is byte-identical when the param is absent.
- `src/utils/exitLearningResearch.ts`: Research-only exit-learning study of runners, time stops and partial exits from replay/counterfactual path research; never changes live exits (GG-054). Surfaces the unified `evidenceSummary` report field (GG-FB-01).
- `src/utils/shadowExplorationBuckets.ts`: Separates Shadow evidence allocation into CORE/EXPLORATION/CHALLENGER buckets; never narrows discovery, allocates capital or changes live sizing (GG-055). Surfaces the unified `evidenceSummary` report field (GG-FB-01).
- `src/utils/learningPipelineOrchestrator.ts`: Read-only pipeline aggregator + throttle + soft Shadow-selection guidance (GG-FB-02 + FB-04 throttle + LR-02 soft selection). Pure `buildLearningPipelineReport(input)` merges capital-allocation/exit-learning/Shadow-bucket reports into one `LearningPipelineReport` (`researchOnly:true`, `mayAlterTrading:false`), produces bounded soft `priorityAdjustments` (`gsDelta` clamped [-5,+8], eligibility-gated, never eliminates) plus a `byStrategy` map limited to `exit:*` keys, and exposes `shouldThrottlePipeline`/`pipelineRunDue` (default ≤ once/5min). Emits recommendations only; the auto-trader applies them via `ShadowResearchContext.priorityAdjustments`.
- `src/utils/coverageFunnelMetrics.ts`: Monitoring-independent observed/rejected/executed/verified/learning-eligible funnel; never relabels unverified as verified and never affects trading (GG-056).
- `src/utils/sessionExport.ts`: Pure, monitoring-independent IST-date-scoped session export that builds honest CSV/JSON payloads from signals/trades/verified-outcome rows; summary computed over verified outcomes only, never relabels unverified rows (GG-026).
- `src/utils/istClock.ts`: Canonical IST (UTC+5:30) leaf helpers — `IST_OFFSET_MS`, `IST_TIMEZONE`, `istDateKey(ms)`, `istMinutesOfDay(ms)`. Single source of truth replacing the previously duplicated inline offset math in sessionExport/capitalAllocationResearch/evidenceSummary/shadowSampleProgress/quantMemory/opportunityReplay and the server tradeEvidenceStore/riskStore copies. Leaf module (imports nothing) so it is circular-import-safe.
- `server/eodLearningDigest.ts`: Consolidated End-of-Day (EOD) Learning Intelligence Digest generator synthesizing cross-feature outcomes into `docs/EOD_LEARNING_DIGEST.md` and `data/eod_learning_digest.json` (runtime generated artifacts; ignored in Git).
- `src/utils/quant/confluenceEngine.ts`: Put-Call Ratio (PCR), India VIX regimes & IV crush risk filters.
- `src/utils/quant/positionRiskEngine.ts`: Dynamic trail-to-cost, auto-breakeven & capital risk lot sizing.
- `src/utils/quant/orderFlowDepth.ts`: Top-5 bid/ask depth volume imbalance, institutional absorption & flow bias calculation.
- `src/utils/quant/multiTimeframeConfluence.ts`: Multi-Timeframe (MTF) trend confluence engine resampling 1m candles to 5m/15m views.
- `src/utils/quant/candidateUniverse.ts`: Canonical instrument universe representation (all 11 categories), bounded quotas & official weekly/monthly expiry classification.
- `src/utils/quant/symbolParser.ts`: OCC-aware contract symbol parser; `parseContractSymbol` exposes `expirationDate` (ISO) for OCC symbols. `src/utils/quant/contractEvaluator.ts` stamps each option signal's `expiryClass` (WEEKLY/MONTHLY/UNKNOWN) from the contract's own expiry via `classifyExpirySeries`. Test: `test/shadowExpiryBreadth.ts`.
- `src/utils/strategyRegistry.ts`: Versioned, genuinely-distinct US intraday strategies (30 curated; deadweight overlaps removed) — each with explicit entry/stop/target/invalidation/time-stop rules and an independently measurable `strategyVersion`. Strategy groups live in `src/utils/strategies/` (trendMomentum, channelBreakout, oscillatorReversion, volumePattern, levelReversion); types in `src/utils/strategyTypes.ts`. `evaluateAllStrategies`/`selectBestQualifiedStrategy` feed `contractEvaluator`; `STRATEGY_COUNT` is the live count. Test: `test/strategyRegistry.ts`.
- `src/utils/strategyCoverage.ts`: Broad-exploration coverage — tracks per-strategy ET-day SHADOW executions and gives under-quota strategies soft ranking priority (`DAILY_STRATEGY_COVERAGE_QUOTA = 2`) so every strategy gets exercised/learnable. Wired into `rankAutoTraderCandidates` (`ShadowResearchContext.executedTodayByStrategy`) from both `useAutoTraderEngine` and `server/autoTraderExecutor`. Test: `test/strategyCoverage.ts`.
- New indicator primitives (SMA/MACD/Stochastic/CCI/Williams%R/MFI/OBV/Donchian/Keltner/Ichimoku/Hull/Heikin-Ashi/patterns) live in `src/utils/technicalIndicators.ts`; test: `test/technicalIndicatorsExpanded.ts`.
- `src/utils/kiteTickerManager.ts`: Kite v3 full-mode WebSocket client, binary depth/OI parser, bounded subscriptions, batched ticks, reconnect and heartbeat guard.
- `src/utils/zerodhaOrderNormalization.ts`: Pure Zerodha entry-request and broker order-status normalization used by position management.
- `src/utils/learningEventBus.ts`: Cross-module real-time empirical learning event bus.
- `src/utils/probabilityCalibrator.ts`: Bayesian win rate calibration from empirical broker evidence.
- `src/utils/shadowEvidence.ts`: Shadow vs. Live trade verification and integrity checks.
- `src/utils/shadowSampleProgress.ts`: Read-only GG-005 helper — pure trusted-AUTO sample counter and 30/100 target shortfall, reusing `isTrustedLearningOutcome`; never alters trading.
- `src/utils/targetReachability.ts`: Research-only post-hoc target-reachability measurement (`captureTargetPlan`, `measureTargetReachability`, `buildTargetReachabilityReport`) with explicit UNKNOWN/egress-exempted handling; never changes live exits. Requires `ActivePosition.entryTimeContext.targetPlan` (`src/types.ts`).
- `src/utils/profitGivebackLearning.ts`: Pure `classifyProfitGiveback` labeling of profitable MFE giveback into exit-quality classes; research-only, never feeds live/SL behavior (GG-071).
- `src/utils/exitRoutinePolicy.ts`: Research-only `selectExitRoutinePolicy` (TREND_RUNNER/VOLATILITY_BANK_AND_RATCHET/CHOP_QUICK_CAPTURE/NORMAL_DEFENSIVE) from market regime/mandate/liquidity; `researchOnly:true`, `mayChangeLiveExits:false` (GG-072).
- `src/utils/counterfactualExitBenchmarks.ts`: Pure evaluator of the 3 fixed canonical exit benchmarks (FIXED_1R/FIXED_2R/TRAILING_ATR) over post-exit tick streams; safe-fails on missing R/ATR basis (GG-070). Defines local `CounterfactualExitBenchmarkResult`/`CounterfactualExitBenchmarkSet` (MD's `opportunityReplay.ts` has no benchmark types).
- `src/utils/learningProvenance.ts`: Read-only unified learning-record provenance/versioning registry (`attachProvenance`, `validateProvenance`, `generationsCompatible`, `comparisonProvenanceFromStamps`); LEGACY/UNKNOWN honest, never backfilled (GG-LR-08).
- `src/utils/opportunityReplay.ts`: Opportunity-replay & counterfactual-exit evidence capture. Item C: snapshots retention dimensions at registration (instrument/option/expiry/positionSide/marketRegime/timeBucket/eventState) and captures top-of-book bid/ask depth on every verified observed tick; completed observations archived off-thread to bounded Firestore outbox (fail-closed, research-only, never relabels).
- `src/utils/shadowLifecycleTracker.ts`: Shadow position lifecycle tracking, idempotency deduplication, exclusion categorization & orphan detection. Also owns open-position lifecycle CLOSURE classification: `classifyOpenLifecycle` (ACTIVE/STALE_QUOTE/EXPIRED_CONTRACT/PREVIOUS_SESSION/END_OF_SESSION), `markPositionUnverifiedClosed` (NEEDS_REVIEW + `UNVERIFIED_CLOSED` without fabricating an exit price), and the extended diagnostic funnel counts (stale/expired/needs-review/closed-today/verified-today/excluded-today).
- `src/utils/casStrategy.ts`: CAS_CLOSE_FLOW_V1 — Shadow-only closing-flow research strategy (GG-063). Pure, fail-closed detection of 4 close-15:00–15:25-IST variants (CLOSE_BREAKOUT_CONTINUATION / CLOSE_TRAP_REVERSAL / VWAP_CLOSE_MAGNET / EXPIRY_PIN_UNPIN) from verified broker candles + verified key levels + top-5 depth + PCR; emits RESEARCH-mandated `LiveTradeSignal`s (forced 15:28 IST time-stop, no overnight). Merged into the same engine feed so it reuses executionEligibility/policy/rotation; never affects Live, ranking, risk or learning eligibility.
- `src/utils/keyMarketLevels.ts`: Verified broker-candle PDH/PDL/PDC, CPR and 09:15–09:30 IST opening-range context; missing evidence fails as UNVERIFIED.
- `src/utils/autoTraderCandidatePolicy.ts`: Mode-aware candidate selection; broad Shadow exploration retains execution-evidence gates while Live keeps quality/risk selection gates.
- `src/utils/brokerOrderTimeoutRecovery.ts`: Client order tag generation & ambiguous broker timeout reconciliation resolver.
- `src/utils/brokerRestartRecovery.ts`: Crash/restart recovery position reconstruction from broker truth.
- `src/utils/killSwitchExecutionDrill.ts`: Emergency stop plan generator (halts auto-trader, cancels pending orders, dispatches market square-offs).
- `src/utils/emergencyStop.ts`: The SINGLE operator-facing EMERGENCY STOP contract (shared desktop + mobile) — kill switch + LIVE disarm + AutoTrader stop + cancel open broker orders; position square-off is delegated to the caller and reported per-position on broker fill.
- `src/utils/dualLegComboExit.ts`: Dual-leg paired combo exit resolution and square-off linking (GG-025).
- `src/utils/securitySanitizer.ts`: Security sanitizer and token redaction utility (GG-033). Wired into the central `addLog` sink in `App.tsx` so every surfaced log message is redacted for keys/tokens/secrets/passwords before storage/display.
- `src/utils/optionEngine.ts`: Black-Scholes pricing, dynamic ATM calculation, option Greeks.

## 6. Test Suite (`test/`)
- Nine-batch handoff: `docs/NINE_BATCH_HANDOFF.md`; owner/status remains `PROJECT_LEDGER.md`.
- `src/utils/automationHealth.ts`, `src/components/AutomationHealthPanel.tsx`: bounded entry/exit/reconciliation heartbeat and unhealthy position warnings.
- `src/utils/reconciliationHealth.ts`: strict response parsing and fresh-report Live gate.
- `src/utils/learningAudit.ts`, `src/components/LearningAuditPanel.tsx`: retained journal/outcome joins and versioned chronological prediction holdout.
- `src/utils/performanceEvidence.ts`, `src/components/SignalEvidenceSummary.tsx`: computed P&L statistics and qualified model/ranking evidence.
- `src/utils/liveMarketPresentation.ts`: fresh canonical aliases and master-backed ribbon contracts.
- `src/utils/depthFill.ts`: bounded side-specific depth-weighted fill calculation, shared with evidence validation.
- `test/auditPhaseReliability.ts`: ten focused reconciliation, metrics, ribbon, depth, learning and UI regression tests.
- `scripts/run-tests.mjs`: Runs every suite with a separate temporary data directory and cleanup; append focused suites here.
- `scripts/verify-fix.mjs`: VERIFY & FIX workflow (`npm run verify-fix`) — typecheck + build + isolated suite, bounded safe repairs, rerun, and auto-refresh of `state.json` (no manual ledger edit).
- `server/terminalAuth.ts`: Canonical signed terminal sessions and fail-closed credential configuration.
- `test/preLiveHardening.ts`: Core pre-live system invariants, evidence stack, 10-point shadow integrity & route auth (~460 lines).
- `test/optionsAndSizingMath.ts`: Black-Scholes Greeks, contract classification, lot sizing & statutory transaction costs (~180 lines).
- `test/shadowSampleProgress.ts`: GG-005 read-only helper test — trusted-AUTO counting, 30/100 targets, and exclusion of unverified/manual/off-hours/LIVE/UNKNOWN-regime outcomes (~130 lines).
- `test/brokerReconciliationAndSafety.ts`: Broker state reconciliation, risk circuit breakers, execution price model (~115 lines).
- Other focused tests: `executionReliability.ts`, `evidenceIntegrity.ts`, `telemetryAuth.ts`, `quantConfluenceAndRisk.ts`, `uiSafety.ts`, `eodAutomation.ts`, `keyMarketLevels.ts`, `autoTraderCandidatePolicy.ts`, `brokerOrderTimeoutRecovery.ts`, `brokerRestartRecovery.ts`, `killSwitchDrill.ts`, `marketSessionReplay.ts`, `shadowLifecycle.ts`, `candidateUniverseAndExpiry.ts`, `shadowMarketLevelsContext.ts`, `multiUserIsolation.ts`, `stockFnoAndMultiExpiryCoverage.ts`.
- `test/exceptionalOpportunity.ts`: Exceptional opportunity/event-state classification and bounded runner-policy provenance tests.
- `test/championLifecycleIntegration.ts`: Champion/Challenger lifecycle integration tests (GG-LR-01) — champion retention on unvalidated challenger, HYPOTHESIS staging, R-distribution/capital comparison, promotion requires explicit approval, and Shadow-only read-only auto-trader wiring.
- `test/evidenceSummary.ts`: GG-FB-01 canonical-reporting test — 100 trusted AUTO outcomes across 5 days/3 regimes reconcile identically across `buildEvidenceSummary`, capital-allocation, exit-learning and Shadow-bucket reports; junk (unverified/LIVE/off-hours/manual-LIVE) records excluded.
- `test/learningPipelineOrchestrator.ts`: GG-FB-02 orchestrator test — throttle logic, empty report, eligibility-gated soft deltas (ineligible 0, strong positive ≤+8, weak negative ≥-5), all bounded, `mayAlterTrading:false`.
- `server/routes/learningPipelineRoutes.ts`: Terminal-auth, read-only, throttled `GET /api/evidence/learning-pipeline` aggregator endpoint (5-min in-memory throttle, 429 with `nextAvailableMs` when throttled); registered in `server.ts`.
- `server/utils/rateLimiter.ts`: In-memory sliding-window rate limiter for read-only research/observability endpoints (429 + Retry-After); store is bounded by `maxStoreSize` with expired-key pruning and oldest-window eviction (free-tier safe). Applied to `/api/evidence/regime-matrix` via `researchRateLimiter`.
- `test/rateLimiter.ts`: Rate-limiter test — pass-through under limit, 429 on exceeding, reset after window, per-IP independence, and bounded-store eviction under many distinct clients.
- `test/autoTraderDiagnostics.ts`: Phase 1 tests — rejection-reason classification and `observed = eligible + blocked` reconcile invariant.
- `test/quoteCoverage.ts`: Phase 2 tests — `getDynamicTradeableContracts` covers every configured index category (incl. MIDCPNIFTY/BANKEX), stock options/equities, and stays within the 250-symbol quote cap.
- `test/signalExpiryRefreshLoop.ts`: Phase 3 tests — expired setup never trades; fresh recalibrated setup can become eligible; no per-instance spam.
- `test/shadowPolicyBroadness.ts`: Phase 4 tests — Shadow requires quote/depth evidence but NOT score/EV/delta/quality; Live keeps strict gates.
- `test/shadowCapacityReport.ts`: Phase 5 tests — capacity model shows wrongly-blocked valid candidate becoming eligible when a slot frees, while quota/heat-exhausted candidates stay blocked.
- `test/executionBoundary.ts`: Phase 2 tests — evidence/persistence side-effect throw never breaks execution; failure is recorded to a bounded non-trading buffer; successful evidence returns its value.
- `test/pushQualityHardening.ts`: Push-quality regression — package-lock direct dependency completeness, Node engine lock sync, execution/settings/research isolation, and instrument-expression research-only guarantees.
- `server/utils/alpacaStreamProtocol.ts`: Pure Alpaca stream protocol logic (GG-MD-WS-002): array-frame parsing, auth FSM, monotonic ordering, quality gates, fail-closed DEGRADED, per-client isolation, SSE heartbeats, bounded pending flush.
