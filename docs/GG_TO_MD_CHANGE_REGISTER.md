# Change register and evidence index

Companion to `GG_TO_MD_BACKLOG.md`; machine-readable tasks are in `GG_TO_MD_BACKLOG.json`.

Frozen GoldenGate `ce2659484b2d687e687e40a109f6da4167e65e72`; MarineDrive `3d0595b96081d0cbe6728ad206e1852a69af55c4`; inferred source baseline `003fb7c21f4d15ed04fe352efe6b21c2dce83ef2`.

This register preserves complete history/path coverage, **not a claim every line of every diff was semantically audited**. Main backlog entries contain the investigated behavior and recommendations. Owner assignments below are navigation hints; unmapped or cosmetic hunks remain REVIEW_ONLY. No data-file contents, secrets, account identifiers or private trade records are included.

## Verified source anchors

All line numbers below were resolved against the frozen revisions. Links require repository access.

| Task | Source | Location | Finding |
|---|---|---|---|
| GGMD-01 | MD | [server/operatorAuth.ts:47](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/server/operatorAuth.ts#L47) | Token claims decoded; no signature verification in this function. |
| GGMD-02 | MD | [server/terminalAuth.ts:5](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/server/terminalAuth.ts#L5) | Built-in fallback credential declared; value intentionally omitted from this report. |
| GGMD-02 | GG | [server/terminalAuth.ts:8](https://github.com/dmokariya/GoldenGateTwo/blob/ce2659484b2d687e687e40a109f6da4167e65e72/server/terminalAuth.ts#L8) | Upstream revocation file uses process.cwd data path; isolate before testing. |
| GGMD-03 | MD | [server/routes/alpacaRoutes.ts:403](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/server/routes/alpacaRoutes.ts#L403) | Order route has paper/account gates but not upstream persistent risk admission. |
| GGMD-04 | MD | [src/App.tsx:524](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/App.tsx#L524) | Handler fires asynchronous exits then immediately announces square-off completion. |
| GGMD-04 | MD | [src/utils/pendingSquareOffDispatch.ts:4](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/pendingSquareOffDispatch.ts#L4) | Client utility imports server storage owner instead of calling its authenticated API. |
| GGMD-05 | MD | [src/utils/shadowExecutionPreparation.ts:126](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/shadowExecutionPreparation.ts#L126) | Unverified Shadow exit falls back to stored currentPrice. |
| GGMD-05 | MD | [src/hooks/usePositionManager.ts:648](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/hooks/usePositionManager.ts#L648) | Caller proceeds to close/journal without a verified-exit early return. |
| GGMD-06 | MD | [src/utils/strangle/strangleRollExit.ts:99](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/strangle/strangleRollExit.ts#L99) | Timeout path manufactures FILLED state. |
| GGMD-08 | MD | [src/App.tsx:191](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/App.tsx#L191) | Unscoped position storage key. |
| GGMD-09 | MD | [src/utils/probabilityCalibrator.ts:241](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/probabilityCalibrator.ts#L241) | Cloud persistence deliberately omitted; porting writes changes this policy. |
| GGMD-09 | GG | [src/utils/durableBounds.ts:50](https://github.com/dmokariya/GoldenGateTwo/blob/ce2659484b2d687e687e40a109f6da4167e65e72/src/utils/durableBounds.ts#L50) | Upstream retention policy needs bounded-storage adaptation. |
| GGMD-13 | MD | [src/utils/autoTraderCandidatePolicy.ts:47](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/autoTraderCandidatePolicy.ts#L47) | P1/P2 policy exists; full pipeline still needs proof. |
| GGMD-16 | MD | [src/utils/executionModel.ts:120](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/utils/executionModel.ts#L120) | Expected metric substituted for missing actual. |
| GGMD-17 | MD | [server/routes/alpacaRoutes.ts:464](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/server/routes/alpacaRoutes.ts#L464) | HHMM-style value compared downstream with etMinutesOfDay. |
| GGMD-17 | MD | [server/routes/alpacaRoutes.ts:491](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/server/routes/alpacaRoutes.ts#L491) | Time-dependent session result cached by date. |
| GGMD-20 | MD | [src/components/signals/RollingStrangleStation.tsx:72](https://github.com/dmokariya/MarineDriveOne/blob/3d0595b96081d0cbe6728ad206e1852a69af55c4/src/components/signals/RollingStrangleStation.tsx#L72) | Station bypasses the separately implemented canonical helper. |
| GGMD-29 | GG | [server/routes/diagnosticRoutes.ts:94](https://github.com/dmokariya/GoldenGateTwo/blob/ce2659484b2d687e687e40a109f6da4167e65e72/server/routes/diagnosticRoutes.ts#L94) | Append boolean is ignored before recorded response. |
| GGMD-29 | GG | [server.ts:183](https://github.com/dmokariya/GoldenGateTwo/blob/ce2659484b2d687e687e40a109f6da4167e65e72/server.ts#L183) | Final HEAD chooses compiled assets based on dist presence; not identical to earlier commit narrative. |

## Inferred-import exceptions

The following 28 paths differ between GoldenGate baseline and MarineDrive import. They are not automatically post-remix omissions. Of these, 21 existed in both trees and seven were new in the import. All other 313 imported paths match exactly.

| Path | Import relationship |
|---|---|
| `ENGINEERING.md` | Different blobs |
| `PROJECT_LEDGER.md` | Different blobs |
| `bun.lock` | Different blobs |
| `docs/CODE_MAP.md` | Different blobs |
| `docs/CODE_MAP.md` | Different blobs |
| `docs/FOUNDER_JOURNEY.md` | Different blobs |
| `docs/MARINEDRIVE_FORK_NOTES.md` | Different blobs |
| `index.html` | Different blobs |
| `metadata.json` | Different blobs |
| `package-lock.json` | Different blobs |
| `package.json` | Different blobs |
| `scripts/run-tests.mjs` | Different blobs |
| `server/adapters/alpacaAdapter.ts` | Only in MD import |
| `src/adapters/alpacaAdapter.ts` | Only in MD import |
| `src/components/ErrorBoundary.tsx` | Only in MD import |
| `src/components/LiveTickerBar.tsx` | Different blobs |
| `src/components/LiveTradingCautionBanner.tsx` | Different blobs |
| `src/components/TerminalHeader.tsx` | Different blobs |
| `src/components/TerminalSecurityLock.tsx` | Different blobs |
| `src/components/WorkspaceNavBar.tsx` | Different blobs |
| `src/components/ZerodhaConnectionHeader.tsx` | Different blobs |
| `src/config/marketProfile.ts` | Only in MD import |
| `src/index.css` | Different blobs |
| `src/main.tsx` | Different blobs |
| `src/types/alpaca.ts` | Only in MD import |
| `src/utils/safeStorage.ts` | Only in MD import |
| `test/safeStorageAndErrorBoundary.ts` | Only in MD import |

## Complete GoldenGate post-baseline commit register

Chronological topological traversal of the 109 reachable commits. Commit subjects are historical labels, not verified completion statements. Listed paths are change metadata only. Merge commits with no normal diff-tree paths require comparing parent diffs if a future task depends on the merge resolution. The net tree inventory below includes the final result.

### [cd67385](https://github.com/dmokariya/GoldenGateTwo/commit/cd673853a0e647423d6e2d6ef6fed5b689846da8) — chore: update dependencies and improve UI feedback

Date: 2026-09-02T10:31:05+05:30. Navigation: GGMD-29, GGMD-35.

Paths: `bun.lock`, `package-lock.json`, `package.json`, `server/dataFileLogger.ts`, `src/App.tsx`, `src/components/AutoTraderCapacityPanel.tsx`, `src/components/DataFilesLogbook.tsx`, `src/components/ErrorBoundary.tsx`, `src/components/TerminalModalHost.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/main.tsx`, `src/utils/safeStorage.ts`.

### [eea80a5](https://github.com/dmokariya/GoldenGateTwo/commit/eea80a5377bd9130b112d205a11a3fb8bd484536) — chore: reset empirical seed and update auto-trader

Date: 2026-09-02T10:43:23+05:30. Navigation: GGMD-04, GGMD-11, GGMD-13, GGMD-15, GGMD-19, GGMD-22, GGMD-31, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `data/seed_empirical_memory.json`, `data/seed_orders_archive.json`, `data/seed_trade_journal.json`, `src/App.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/utils/terminalSettingsStore.ts`.

### [b5b5efe](https://github.com/dmokariya/GoldenGateTwo/commit/b5b5efe120cd747c3c414bedd96995ac96d9be6a) — 11.40am

Date: 2026-09-02T11:40:24+05:30. Navigation: GGMD-35.

Paths: `src/App.tsx`, `src/components/BacktestView.tsx`, `src/components/ContractCatalog.tsx`, `src/components/EdgeEngineDashboard.tsx`, `src/components/PositionDetailModal.tsx`, `src/components/SetupRegimeDiscoveryMatrix.tsx`, `src/components/TerminalModalHost.tsx`, `src/components/ToastContainer.tsx`, `src/components/TradeDetailsModal.tsx`, `src/components/TradeTraceabilityAuditModal.tsx`, `src/components/edge/HistoricalMatcherTab.tsx`, `src/components/positions/ClosedTradesTable.tsx`, `src/components/positions/OrderHistoryTable.tsx`, `src/components/positions/PositionsTable.tsx`, `src/components/signals/SignalCardItem.tsx`, `src/screens/PositionsDeskScreen.tsx`, `src/screens/QuantResearchScreen.tsx`, `src/screens/SniperHubScreen.tsx`, `src/utils/probabilityCalibrator.ts`.

### [f99ca39](https://github.com/dmokariya/GoldenGateTwo/commit/f99ca39f00608ceee367245537f7207c9ae6789d) — feat: add research-only exit routine policy

Date: 2026-09-02T11:48:09+05:30. Navigation: GGMD-23.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/components/ErrorBoundary.tsx`, `src/utils/exitLearningResearch.ts`, `src/utils/exitRoutinePolicy.ts`, `test/exitRoutinePolicy.ts`.

### [b4fb7c2](https://github.com/dmokariya/GoldenGateTwo/commit/b4fb7c2fdac561baa1af719aed30e81ecd109731) — fix: harden autotrader UI start path

Date: 2026-09-02T11:54:40+05:30. Navigation: GGMD-31.

Paths: `src/App.tsx`, `src/components/SettingsModal.tsx`, `src/components/TerminalModalHost.tsx`, `test/uiSafety.ts`.

### [d959f0c](https://github.com/dmokariya/GoldenGateTwo/commit/d959f0c5c0b3173e66b1906805526526085fa4a8) — fix: scope broker state by signed-in user

Date: 2026-09-02T12:16:15+05:30. Navigation: GGMD-08.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/App.tsx`, `src/components/BacktestView.tsx`, `src/components/ZerodhaApiBridgeModal.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/hooks/useKiteTickerSync.ts`, `src/hooks/usePositionManager.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/screens/PositionsDeskScreen.tsx`, `src/services/firebase.ts`, `src/utils/safeStorage.ts`, `src/utils/userScopedStorage.ts`, `test/multiUserClientStorage.ts`.

### [21650e2](https://github.com/dmokariya/GoldenGateTwo/commit/21650e229c36484649a5aacd82f596ac7889f9a0) — feedback: recalibrate button reports actual fresh-signal verdict

Date: 2026-09-02T12:44:52+05:30. Navigation: GGMD-31.

Paths: `src/App.tsx`, `src/components/LiveSignalsView.tsx`, `src/components/signals/SignalCardItem.tsx`, `src/hooks/usePositionManager.ts`, `src/screens/SniperHubScreen.tsx`.

### [b8767a7](https://github.com/dmokariya/GoldenGateTwo/commit/b8767a73216cd290a564648f515da0ada0593a04) — risk: server-side enforcement of daily-loss/consecutive-loss at order time

Date: 2026-09-02T12:57:52+05:30. Navigation: GGMD-03.

Paths: `docs/CODE_MAP.md`, `docs/LIVE_AUTOTRADE_READINESS.txt`, `scripts/run-tests.mjs`, `server/riskEnforcement.ts`, `server/routes/zerodhaRoutes.ts`, `test/serverRiskEnforcement.ts`.

### [4fe14c9](https://github.com/dmokariya/GoldenGateTwo/commit/4fe14c96218b0cd809aff34346dcff726c70e615) — readiness+types: close B6-B10 and live-quote typing

Date: 2026-09-02T13:53:45+05:30. Navigation: GGMD-03, GGMD-14, GGMD-30.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/COMPLETED_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `docs/LIVE_AUTOTRADE_READINESS.txt`, `docs/READINESS_CHECKLIST.md`, `scripts/run-tests.mjs`, `server.ts`, `server/alertAdapter.ts`, `server/dataFileLogger.ts`, `server/instrumentExecutability.ts`, `server/riskEnforcement.ts`, `server/routes/alertRoutes.ts`, `server/routes/zerodhaRoutes.ts`, `src/buildIdentity.ts`, `src/components/TerminalModalHost.tsx`, `src/components/TerminalSecurityLock.tsx`, `src/components/lazyLegalComplianceModal.tsx`, `src/utils/livePositionConstructor.ts`, `src/utils/quoteLookup.ts`, `test/alertAdapter.ts`, `test/instrumentMasterEdgeCases.ts`, `test/liveQuoteTyping.ts`, `vite.config.ts`.

### [1d52503](https://github.com/dmokariya/GoldenGateTwo/commit/1d52503272db9d028ba15672f9cd4d9fe27f7807) — fix: zerodha "API key is missing" on OAuth redirect

Date: 2026-09-02T14:28:43+05:30. Navigation: GGMD-08.

Paths: `src/App.tsx`, `src/utils/authSession.ts`, `src/utils/userScopedStorage.ts`, `test/multiUserClientStorage.ts`.

### [811d55e](https://github.com/dmokariya/GoldenGateTwo/commit/811d55e1812185fdf1d3c4c8f1be275f0c80971b) — ui: move Zerodha API/IP config from inline block into a modal

Date: 2026-09-02T14:38:40+05:30. Navigation: Merge/history or REVIEW_ONLY.

Paths: `src/components/ZerodhaConnectionHeader.tsx`, `test/preLiveHardening.ts`.

### [f48055d](https://github.com/dmokariya/GoldenGateTwo/commit/f48055ded0238fa60eb440a105f55a753242b61a) — evidence: surface silent outcome SQLite sync failures via bounded retry

Date: 2026-09-02T15:04:38+05:30. Navigation: GGMD-09.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/utils/probabilityCalibrator.ts`, `test/outcomeSyncPersistence.ts`.

### [80dd20c](https://github.com/dmokariya/GoldenGateTwo/commit/80dd20cd4a5e56dbc763f5d9290fdb906b0b4f11) — alerts+sample: GG-069 client-server alert bridge and GG-005 verified-sample funnel

Date: 2026-09-02T16:44:05+05:30. Navigation: GGMD-25, GGMD-30.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `server/routes/alertRoutes.ts`, `server/utils/rateLimiter.ts`, `src/components/DataFilesLogbook.tsx`, `src/components/ShadowSampleProgressCard.tsx`, `src/hooks/useKiteTickerSync.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/utils/clientAlertBridge.ts`, `test/clientAlertBridge.ts`, `test/clientAlertRoutes.ts`, `test/shadowSampleFunnelCard.ts`.

### [a49b004](https://github.com/dmokariya/GoldenGateTwo/commit/a49b0042f871528d742276d8384e631a026c1c94) — ledger: record ranking-basis decision; defer ₹/R-multiple weighting (GG-LR-11)

Date: 2026-09-02T16:48:47+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`.

### [8d8ef95](https://github.com/dmokariya/GoldenGateTwo/commit/8d8ef9540da1229fd7488624a14640c06abb816c) — refactor: wrap express app in http server

Date: 2026-09-03T10:41:24+05:30. Navigation: GGMD-29.

Paths: `server.ts`.

### [14fa08f](https://github.com/dmokariya/GoldenGateTwo/commit/14fa08fb0373fada2896f24fbafc45cec8d0a950) — evidence+eod: canonical EOD report automation, verified-samples export, cloud creds, morning login

Date: 2026-09-03T11:50:41+05:30. Navigation: GGMD-12, GGMD-17.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server/eodEvidenceReport.ts`, `server/routes/tradeEvidenceRoutes.ts`, `src/App.tsx`, `src/components/EodStatusBadge.tsx`, `src/components/ShadowSampleProgressCard.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/components/ZerodhaApiBridgeModal.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/hooks/useAutomaticEodSnapshot.ts`, `src/screens/PositionsDeskScreen.tsx`, `src/services/firestoreEodReportStore.ts`, `src/services/zerodhaCredentialCloudStore.ts`, `src/utils/probabilityCalibrator.ts`, `src/utils/tradeEvidenceExport.ts`, `test/eodEvidenceReport.ts`, `test/morningLoginWorkflow.ts`, `test/tradeEvidenceExport.ts`, `test/zerodhaCredentialCloudStore.ts`.

### [a12952c](https://github.com/dmokariya/GoldenGateTwo/commit/a12952cb7293dadd3db298e2d28efbd044aac824) — feat(core): implement decision-time data pipeline

Date: 2026-09-03T12:13:31+05:30. Navigation: GGMD-18, GGMD-32.

Paths: `.env.example`, `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `server/routes/zerodhaRoutes.ts`, `src/hooks/useZerodhaKiteSync.ts`.

### [1845e5f](https://github.com/dmokariya/GoldenGateTwo/commit/1845e5fe5829bdf3f8c90af234168d5c190b99ad) — evidence(gg-070): unified decision-time context + counterfactual exit benchmarks

Date: 2026-09-03T12:39:57+05:30. Navigation: GGMD-10, GGMD-18, GGMD-23.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server/routes/tradeEvidenceRoutes.ts`, `server/tradeEvidenceStore.ts`, `src/types.ts`, `src/utils/counterfactualExitBenchmarks.ts`, `src/utils/opportunityReplay.ts`, `test/counterfactualExitBenchmarks.ts`, `test/gg070ExitBenchmarksPersistence.ts`.

### [56be629](https://github.com/dmokariya/GoldenGateTwo/commit/56be629875d86b8ca1987b9989237d600777eb4a) — ledger: close GG-070 as FIXED_UNVERIFIED (code complete, runtime proof pending)

Date: 2026-09-03T12:40:55+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`.

### [d3f724a](https://github.com/dmokariya/GoldenGateTwo/commit/d3f724ac5718bcfa70920ff921cde21cbdecfa8c) — fix: block wide-spread shadow execution bursts

Date: 2026-09-03T13:04:16+05:30. Navigation: GGMD-13.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `src/hooks/usePositionManager.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/utils/autoTraderShadowRotation.ts`, `src/utils/executionEligibility.ts`, `src/utils/quant/signalScanner.ts`, `src/utils/shadowExecutionPreparation.ts`, `test/auditPhaseReliability.ts`, `test/autoTraderShadowRotation.ts`, `test/brokerReconciliationAndSafety.ts`.

### [67b48d5](https://github.com/dmokariya/GoldenGateTwo/commit/67b48d523b63d556df3266ac7af0f8d1429b3461) — remediation group 1 (items 1-2) + zerodha connection work

Date: 2026-09-03T13:48:00+05:30. Navigation: GGMD-01, GGMD-04.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server.ts`, `server/operatorAuth.ts`, `server/routes/riskRoutes.ts`, `src/App.tsx`, `src/components/LiveTradingCautionBanner.tsx`, `src/components/LiveTradingCornerIndicator.tsx`, `src/components/TerminalModalHost.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/hooks/useZerodhaKiteSync.ts`, `src/services/zerodhaCredentialCloudStore.ts`, `src/utils/emergencyLatch.ts`, `test/emergencyLatch.ts`, `test/operatorAuth.ts`, `test/terminalAuthentication.ts`, `test/zerodhaCredentialCloudStore.ts`.

### [4cbb5ae](https://github.com/dmokariya/GoldenGateTwo/commit/4cbb5ae62a790f82c13fdf47d1cdf976680af393) — ledger: record full 15-point remediation list (R1-R15) with status/grouping

Date: 2026-09-03T13:54:48+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`.

### [6c627ae](https://github.com/dmokariya/GoldenGateTwo/commit/6c627aefe6037b0b967a9678b3a8ebe7aadff029) — feat(trading): uncouple Shadow mode from upstream filters

Date: 2026-09-03T14:41:04+05:30. Navigation: GGMD-13, GGMD-14.

Paths: `ENGINEERING.md`, `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/App.tsx`, `src/components/AutoTraderCapacityPanel.tsx`, `src/components/LiveSignalsView.tsx`, `src/config/riskPolicy.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/utils/autoTraderDiagnostics.ts`, `src/utils/executionEligibility.ts`, `src/utils/executionModel.ts`, `src/utils/quant/signalScanner.ts`, `test/autoTraderDiagnostics.ts`, `test/constitutionalShadowUncoupling.ts`.

### [3fa997e](https://github.com/dmokariya/GoldenGateTwo/commit/3fa997efc7d70e0373503af5d6a00036c60d7356) — feat(core): formalize shadow execution P1/P2 logic

Date: 2026-09-03T16:03:54+05:30. Navigation: GGMD-01, GGMD-04, GGMD-08, GGMD-13.

Paths: `ENGINEERING.md`, `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `server/instrumentMaster.ts`, `server/operatorAuth.ts`, `server/riskStore.ts`, `server/routes/zerodhaRoutes.ts`, `src/App.tsx`, `src/components/LiveSignalsView.tsx`, `src/hooks/useAutoTraderOwnership.ts`, `src/services/firebase.ts`, `src/utils/autoTraderDiagnostics.ts`, `src/utils/crossTabCoordinator.ts`, `src/utils/emergencyLatch.ts`, `src/utils/kiteTickerManager.ts`, `src/utils/operatorAuth.ts`, `test/operatorAuth.ts`.

### [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0) — feat(risk): complete remediation R3-R15 + operational follow-ups

Date: 2026-09-03T17:19:51+05:30. Navigation: GGMD-03, GGMD-04, GGMD-28, GGMD-31, GGMD-35.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `server/riskStore.ts`, `src/App.tsx`, `src/components/ContractCatalog.tsx`, `src/components/InactivityWatchdog.tsx`, `src/components/LiveSignalsView.tsx`, `src/components/PnLChart.tsx`, `src/components/PositionsTracker.tsx`, `src/components/TradingPerformanceSummary.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/utils/benchmarkKeepalive.ts`, `src/utils/opportunityReplay.ts`, `src/utils/pendingSquareOffManifest.ts`, `src/utils/probabilityCalibrator.ts`, `src/utils/quoteLookup.ts`, `test/pendingSquareOffManifest.ts`.

### [81bfaf8](https://github.com/dmokariya/GoldenGateTwo/commit/81bfaf8d1ebf212dc4aa092550b4b381db9885fc) — ledger + journey: record GG-AS-01 Adaptive Strangle-to-Straddle Phase 0 decision

Date: 2026-09-04T00:41:10+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`.

### [62810f0](https://github.com/dmokariya/GoldenGateTwo/commit/62810f0483608fce9d443139f5c3d71afbb09043) — feat(GG-AS-01): Phase 1 — skew-aware delta-neutral balancing + lifecycle types

Date: 2026-09-04T00:54:18+05:30. Navigation: GGMD-20.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `src/types/rollingStrangleTypes.ts`, `src/utils/strategies/skewAwareBalance.ts`, `test/rollingStrangleSkewBalance.ts`, `test/shadowLifecycleClosure.ts`.

### [ff18391](https://github.com/dmokariya/GoldenGateTwo/commit/ff1839177a1111f1ffeab80657171a3c2fa91b60) — feat(GG-AS-01): Phase 2 — pure rolling-strangle lifecycle evaluation engine

Date: 2026-09-04T01:08:36+05:30. Navigation: GGMD-20.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/types/rollingStrangleTypes.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `test/rollingStrangleEngine.ts`.

### [7b377f8](https://github.com/dmokariya/GoldenGateTwo/commit/7b377f8a00edb6109eec43824ca96b4e123da177) — feat(GG-AS-01): Phase 3 — lifecycle hook + fail-closed namespace guard

Date: 2026-09-04T01:21:06+05:30. Navigation: GGMD-20.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/hooks/usePositionManager.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/types.ts`, `src/utils/strategies/rollingStrangleGuard.ts`, `test/rollingStrangleGuard.ts`.

### [e726bbd](https://github.com/dmokariya/GoldenGateTwo/commit/e726bbdec691ee0d6942ea88ad9bc7090f90ccc4) — feat(GG-AS-01): add React testing toolchain + runtime-test lifecycle hook (P3)

Date: 2026-09-04T01:40:01+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `package-lock.json`, `package.json`, `scripts/run-tests.mjs`, `src/hooks/useRollingStrangleLifecycle.ts`, `test/helpers/jsdomSetup.ts`, `test/rollingStrangleLifecycleHook.ts`.

### [6201654](https://github.com/dmokariya/GoldenGateTwo/commit/620165418522c23126b2396b0fc763a3c6340ba5) — feat(GG-AS-01): Phase 4 — Shadow rolling-strangle lifecycle Station UI

Date: 2026-09-04T01:51:13+05:30. Navigation: GGMD-20.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `test/rollingStrangleStation.tsx`.

### [88986e3](https://github.com/dmokariya/GoldenGateTwo/commit/88986e33ea48851caca0f9a9a1e0942d4e596716) — feat(GG-AS-01): Phase 5a — risk projection estimators

Date: 2026-09-04T01:57:51+05:30. Navigation: GGMD-20.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/utils/strategies/rollingStrangleProjection.ts`, `test/rollingStrangleProjection.ts`.

### [065a787](https://github.com/dmokariya/GoldenGateTwo/commit/065a787315421ba6b8060f82b8c11761643ba91e) — feat(GG-AS-01): Phase 5b — bounded forward-Shadow structure-outcome evidence journal

Date: 2026-09-04T02:05:52+05:30. Navigation: GGMD-20, GGMD-21.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/utils/strategies/rollingStrangleEvidence.ts`, `test/helpers/jsdomSetup.ts`, `test/rollingStrangleEvidence.ts`, `test/rollingStrangleLifecycleHook.ts`.

### [dafceef](https://github.com/dmokariya/GoldenGateTwo/commit/dafceeff5f4a566ac8644d952134066546f414b6) — feat(GG-AS-01): Phase 5c — mount RollingStrangleStation as research tab

Date: 2026-09-04T05:14:48+05:30. Navigation: GGMD-04, GGMD-11, GGMD-31, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `src/App.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/screens/QuantResearchScreen.tsx`.

### [0b7a35d](https://github.com/dmokariya/GoldenGateTwo/commit/0b7a35d08fbcc3c6bc87f5870aac3e3ca063bdd4) — feat(GG-AS-01): live short-strangle spread gate — dynamic 2.5-3.0% carve-out

Date: 2026-09-04T05:25:43+05:30. Navigation: GGMD-33.

Paths: `ENGINEERING.md`, `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/config/riskPolicy.ts`, `src/utils/executionEligibility.ts`, `test/liveShortStrangleSpreadGate.ts`.

### [820a3a5](https://github.com/dmokariya/GoldenGateTwo/commit/820a3a537c0c06708a515ca7ac733f935975da11) — feat(GG-AS-01): P6.1 — deploy passes real executable-quote gate (evidence integrity)

Date: 2026-09-04T05:38:04+05:30. Navigation: GGMD-20, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `src/components/signals/RollingStrangleStation.tsx`, `test/rollingStrangleStation.tsx`.

### [7d36222](https://github.com/dmokariya/GoldenGateTwo/commit/7d362228c4bafae88cb6f832f39e061218b09140) — feat(GG-AS-01): P6.2 — live short-strangle entry orchestrator + executor routing

Date: 2026-09-04T06:04:30+05:30. Navigation: GGMD-06.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/App.tsx`, `src/components/signals/RollingStrangleStation.tsx`, `src/screens/QuantResearchScreen.tsx`, `src/utils/strategies/strangleLiveDeploy.ts`, `test/rollingStrangleStation.tsx`, `test/strangleLiveDeploy.ts`.

### [ed9ef1d](https://github.com/dmokariya/GoldenGateTwo/commit/ed9ef1d26f982d525a51a3f37bb4880811dfd7f0) — feat(GG-AS-01): P6.3 — fail-closed roll/exit/protective-stop orchestrator + station wiring

Date: 2026-09-04T06:25:59+05:30. Navigation: GGMD-06.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/utils/strategies/strangleRollExit.ts`, `test/strangleRollExit.ts`.

### [13308d0](https://github.com/dmokariya/GoldenGateTwo/commit/13308d0050a0eb747f267113629817a66a434cff) — feat(GG-AS-01): P6.3 reconciliation + P6.4 verified risk hard-stops for strangle path

Date: 2026-09-04T06:38:10+05:30. Navigation: GGMD-06.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/utils/strategies/strangleReconciliation.ts`, `test/strangleLiveHardStops.ts`, `test/strangleReconciliation.ts`.

### [fea015e](https://github.com/dmokariya/GoldenGateTwo/commit/fea015e9f5462e52eea5c2935f8d132b6332dec4) — feat(GG-AS-01): P6.5 — read-only promotion evidence gate (real capital STAYS blocked)

Date: 2026-09-04T06:47:31+05:30. Navigation: GGMD-21.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/utils/strategies/stranglePromotionGate.ts`, `test/stranglePromotionGate.ts`.

### [bcec0b2](https://github.com/dmokariya/GoldenGateTwo/commit/bcec0b254ca513abd84693e4afb260723dcb8dc9) — feat(GG-AS-01): non-blocking live-executor fill contract (ZerodhaExecutionResult)

Date: 2026-09-04T07:07:20+05:30. Navigation: GGMD-06.

Paths: `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`, `src/screens/QuantResearchScreen.tsx`, `src/utils/strategies/strangleReconciliation.ts`, `src/utils/zerodhaOrderNormalization.ts`, `test/strangleReconciliation.ts`.

### [449ad0e](https://github.com/dmokariya/GoldenGateTwo/commit/449ad0e276c62c15d604aeb7265e8b94a60aa654) — fix(GG-AS-01): audit-driven corrections — tests, underlying identity, single-day gate

Date: 2026-09-04T07:26:45+05:30. Navigation: GGMD-21.

Paths: `PROJECT_LEDGER.md`, `package.json`, `scripts/run-tests.mjs`, `src/config/riskPolicy.ts`, `src/utils/strategies/strangleLiveDeploy.ts`, `src/utils/strategies/stranglePromotionGate.ts`, `test/rollingStrangleGuard.ts`, `test/strangleLiveDeploy.ts`, `test/stranglePromotionGate.ts`.

### [ec4e38b](https://github.com/dmokariya/GoldenGateTwo/commit/ec4e38b4064250786b624aeee8a646769f2b8d34) — docs(ledger): add AGREED-FIX WORKLIST (Dinesh 2026-09-04)

Date: 2026-09-04T07:31:46+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`.

### [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861) — fix(GG-AS-01): G1–G8 AGREED-FIX WORKLIST complete — hardening, evidence, OOS, learning, UI

Date: 2026-09-04T13:37:59+05:30. Navigation: GGMD-06, GGMD-08, GGMD-24, GGMD-30, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `server/telemetry.ts`, `src/App.tsx`, `src/components/ToastContainer.tsx`, `src/components/signals/DualStrangleStation.tsx`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderOwnership.ts`, `src/hooks/usePositionManager.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/autoTraderOwnership.ts`, `src/utils/crossTabCoordinator.ts`, `src/utils/effectiveSampleSize.ts`, `src/utils/evidenceSummary.ts`, `src/utils/learningPipelineOrchestrator.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `src/utils/strategies/rollingStrangleEvidence.ts`, `src/utils/strategies/rollingStrangleGuard.ts`, `src/utils/strategies/strangleBasketState.ts`, `src/utils/strategies/strangleLiveDeploy.ts`, `src/utils/strategies/stranglePromotionGate.ts`, `src/utils/strategies/strangleReconciliation.ts`, `src/utils/strategies/strangleRollExit.ts`, `src/utils/toastGrouping.ts`, `test/crossTabLeadership.ts`, `test/effectiveSampleSize.ts`, `test/learningPipelineOrchestrator.ts`, `test/rollingStrangleEngine.ts`, `test/rollingStrangleGuard.ts`, `test/rollingStrangleLifecycleHook.ts`, `test/rollingStrangleStation.tsx`, `test/strangleBasketState.ts`, `test/strangleLiveDeploy.ts`, `test/stranglePromotionGate.ts`, `test/strangleReconciliation.ts`, `test/toastGrouping.ts`, `test/tradeCardActionTrace.tsx`.

### [48ee504](https://github.com/dmokariya/GoldenGateTwo/commit/48ee5045be45c4e8c33fbe35ed6dd49c869666d5) — fix(GG-AS-01): L1-1/L2-1..17 instrument-master, no-fake-Greeks, effectiveN & earned-OOS gates

Date: 2026-09-04T14:43:04+05:30. Navigation: GGMD-20, GGMD-21, GGMD-24.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/config/riskPolicy.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/evidenceSummary.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `src/utils/strategies/rollingStrangleEvidence.ts`, `src/utils/strategies/strangleBasketState.ts`, `src/utils/strategies/stranglePromotionGate.ts`, `test/learningPipelineOrchestrator.ts`, `test/liveShortStrangleSpreadGate.ts`, `test/rollingStrangleLifecycleHook.ts`, `test/rollingStrangleStation.tsx`, `test/strangleBrokerStateScenarios.ts`, `test/stranglePromotionGate.ts`.

### [41857e6](https://github.com/dmokariya/GoldenGateTwo/commit/41857e6b7bfea6ea8ddb335524317ac4fd79cfb1) — docs(GG-AS-01): archive completed P1-P6.1 phases, prune ledger, GG-070 MTF blocker + L1-10 readiness separation

Date: 2026-09-04T15:00:23+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/COMPLETED_LEDGER.md`, `docs/LIVE_AUTOTRADE_READINESS.txt`, `docs/READINESS_CHECKLIST.md`.

### [982e3cd](https://github.com/dmokariya/GoldenGateTwo/commit/982e3cdc272158d7ab53e8bb363842192a4eba9e) — fix(GG-070/L2-10): thread MTF decision-time context through signal->entryTimeContext->decision_context capture

Date: 2026-09-04T21:07:08+05:30. Navigation: GGMD-10, GGMD-18.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `src/hooks/usePositionManager.ts`, `src/types.ts`, `src/utils/probabilityCalibrator.ts`, `src/utils/quant/contractEvaluator.ts`, `src/utils/quantMemory.ts`, `test/gg070MtfDecisionCapture.ts`.

### [586a842](https://github.com/dmokariya/GoldenGateTwo/commit/586a84215ccd240ca3c24b866f3c92c55d716f8d) — test(stockFno): fix date-boundary flake in Multi-Expiry Ribbon; add L1-6/L2-18 runtime-proof notes

Date: 2026-09-04T22:00:28+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md`, `test/stockFnoAndMultiExpiryCoverage.ts`.

### [438571a](https://github.com/dmokariya/GoldenGateTwo/commit/438571a8f10e2f41793d2407b402db1e2c0b1170) — docs(L1-6/L2-18): record local-evidence finding; L1-6 and L2-18 remain blocked on Dinesh's live/broker/Cloud Run input

Date: 2026-09-04T22:05:14+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md`.

### [10af494](https://github.com/dmokariya/GoldenGateTwo/commit/10af494b65d42a75f64bd5d8dd983c640f28b569) — feat(execution-safety): opening-burst liquidity dampener + multi-leg basket auto-unwind guard

Date: 2026-09-04T23:59:32+05:30. Navigation: GGMD-07, GGMD-17, GGMD-19.

Paths: `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `server/routes/tradeEvidenceRoutes.ts`, `server/tradeEvidenceStore.ts`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/types.ts`, `src/utils/openingBurstDampener.ts`, `src/utils/orphanUnwindAudit.ts`, `src/utils/quant/signalScanner.ts`, `src/utils/strategies/strangleBasketState.ts`, `test/openingBurstDampener.ts`, `test/orphanUnwindAuditPersistence.ts`, `test/strangleOrphanUnwind.ts`.

### [421b25e](https://github.com/dmokariya/GoldenGateTwo/commit/421b25ec8d148190c6b79baf67a6ac2776585eae) — fix(GG-AS-01): G3 #7 placeholder metadata honesty + settle #2/#12 verification

Date: 2026-09-05T13:20:39+05:30. Navigation: GGMD-06, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `src/utils/strategies/strangleLiveDeploy.ts`, `src/utils/strategies/strangleRollExit.ts`, `test/liveShortStrangleSpreadGate.ts`, `test/strangleLiveDeploy.ts`, `test/strangleRollExit.ts`.

### [b88e28b](https://github.com/dmokariya/GoldenGateTwo/commit/b88e28b09ca3bd0281d770b9a16a012608fc6ee6) — test(GG-AS-01): real isolated-dir SQLite round-trip for orphan-unwind audit persistence (13 assertions)

Date: 2026-09-05T13:57:50+05:30. Navigation: GGMD-07.

Paths: `PROJECT_LEDGER.md`, `test/orphanUnwindAuditPersistence.ts`.

### [8aa63b4](https://github.com/dmokariya/GoldenGateTwo/commit/8aa63b499f99b51c35e7ec68ea3584a57adc5608) — feat(observability/query): GG-LR-08 provenance registry, GG-LR-09 learning funnel+champion endpoints, Data-F bucketed evidence API

Date: 2026-09-06T00:37:47+05:30. Navigation: GGMD-25.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server.ts`, `server/routes/evidenceBucketedRoutes.ts`, `server/routes/learningObservabilityRoutes.ts`, `server/routes/observabilityRoutes.ts`, `src/utils/learningProvenance.ts`, `test/learningObservabilityRoutes.ts`, `test/learningProvenanceRegistry.ts`.

### [a3fbfe7](https://github.com/dmokariya/GoldenGateTwo/commit/a3fbfe7c76131793a03280d0597c644f662992ea) — feat(research-ui/tests): GG-FB-06 learning dashboard + champion/challenger tab, GG-FB-03 research-to-selection integration tests

Date: 2026-09-06T00:55:01+05:30. Navigation: GGMD-25.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/components/ChampionChallengerPanel.tsx`, `src/components/LearningDashboard.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/screens/QuantResearchScreen.tsx`, `test/researchToSelectionIntegration.ts`.

### [ff3cc07](https://github.com/dmokariya/GoldenGateTwo/commit/ff3cc0704c3453c6a9071483cd4d4b1d210a3a12) — feat(execution-safety): GG-AS-01 Phase A — cancel-before-flatten protocol, dynamic orphan timeout, sequential roll, reconcile-to-flat

Date: 2026-09-06T01:40:08+05:30. Navigation: GGMD-06.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/utils/strategies/strangleOrphanRecovery.ts`, `src/utils/strategies/strangleRollExit.ts`, `test/sequentialStrangleRoll.ts`, `test/strangleOrphanRecovery.ts`.

### [2f5d76f](https://github.com/dmokariya/GoldenGateTwo/commit/2f5d76fc94052451b20d7b61604b2068f68ae705) — feat(in-flight-journal): GG-AS-01 Phase B1 — durable basket journal + startup reconciliation gate

Date: 2026-09-06T01:53:41+05:30. Navigation: GGMD-07.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server.ts`, `server/inFlightBasketStore.ts`, `server/routes/tradeEvidenceRoutes.ts`, `src/components/signals/RollingStrangleStation.tsx`, `src/utils/inFlightBasketJournal.ts`, `test/inFlightBasketJournal.ts`.

### [fc9274f](https://github.com/dmokariya/GoldenGateTwo/commit/fc9274f50e9a7f0ceddedb6fe6d74a1c095d05a9) — feat(risk-journal): GG-AS-01 Phase B2 — pure risk-divergence classifier + bounded retention constants

Date: 2026-09-06T02:05:44+05:30. Navigation: GGMD-21.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `server/riskJournal.ts`.

### [098c637](https://github.com/dmokariya/GoldenGateTwo/commit/098c63710368b3443810b0e33e72073aec042eb7) — GG-AS-01 Phase C2: spread gate helper + regression tests - computeSpreadPct, maxSpreadLimitPct, gatePasses - LIVE 1.5% / SHADOW 5.0 / LIVE strangle 3.0% ceilings - negative spreads fail closed - registered in run-tests.mjs

Date: 2026-09-06T02:44:34+05:30. Navigation: GGMD-14.

Paths: `scripts/run-tests.mjs`, `src/utils/quant/spreadGate.ts`, `test/spreadGate.ts`.

### [cf8cbf3](https://github.com/dmokariya/GoldenGateTwo/commit/cf8cbf30ddf318eb05b2ac2a18f7ce4485d1db12) — GG-AS-01 Phase D: exit-state machine + regression tests - four-state lifecycle: EXIT_SUBMITTED → PARTIAL_EXIT → EXIT_RECOVERY → CLOSED - canSubmitPartialExit, canCompletePartialExit, canVerifyExitRecovery, isExitClosed, rankByResidualRisk - fail-closed gates, research-only (ROLL_LIVE_ARMED=false) - ExitState type + constants exported for test access

Date: 2026-09-06T02:44:41+05:30. Navigation: Merge/history or REVIEW_ONLY.

Paths: `src/utils/quant/exitStateMachine.ts`, `test/exitStateMachine.ts`.

### [6dd1d0c](https://github.com/dmokariya/GoldenGateTwo/commit/6dd1d0ce19e4b2ba24a31ebb3f8b871ce15f6b4f) — GG-AS-01 Phase F: learning evidence audit trail + provenance - ResearchAdjustmentAuditEntry / ResearchAdjustmentAuditTrail for tracking priority adjustments - TradeOrigin type (MANUAL/AUTO/SHADOW/HISTORICAL/BACKTEST) with origin labeling - shouldIncludeInAutonomousCalibration gate (AUTO-only for learning, never mix MANUAL) - recordResearchAdjustment / generateAuditTrail helpers - Reinforces that mixed-origin learning is not presented as autonomous-only performance

Date: 2026-09-06T02:57:41+05:30. Navigation: GGMD-24.

Paths: `src/utils/researchAudit.ts`.

### [51cf6a7](https://github.com/dmokariya/GoldenGateTwo/commit/51cf6a78776605be5bf57688a3602c6a359a293d) — GG-AS-01 Phase G: operator UX readiness panel - Shadow/Live Supervised/Live Unattended/Strangle mode badges, FULL_RISK_OFF vs ENTRY_KILL + post-kill reconcile, emergency-stop prominence - TradingMode extended: 'SHADOW_SUPERVISED' | 'SHADOW_UNATTENDED' | 'LIVE_SUPERVISED' | 'LIVE_UNATTENDED' | 'STRANGLE_MODE' - RiskState type: 'FULL_RISK' | 'FULL_RISK_OFF' | 'ENTRY_KILL' | 'RECOVERY_AFTER_KILL' - OperatorReadinessPanel component with mode/risk badges, toggles, emergency stop status - killSwitchExecutionDrill.ts mode type widened from 'SHADOW' | 'LIVE' to TradingMode - types.ts TradingMode + RiskState type definitions

Date: 2026-09-06T03:11:41+05:30. Navigation: GGMD-31.

Paths: `src/components/readiness/OperatorReadinessPanel.tsx`.

### [6bd5f60](https://github.com/dmokariya/GoldenGateTwo/commit/6bd5f6060d636bbf03f8b52f273ff0cb65c462f8) — GG-AS-01: fix items 2-10 from runtime proofs checklist - Spread calculation: executionEligibility.ts now uses ask-denominator basis matching spreadGate.ts (Phase C2 canonical) - Regime diversity: evidenceSummary.ts added regimeSessionBreakdown (regime|session type breakdown) for regime-aware learning - Stable code version: added predictionVersion/strategyVersion to LiveTradeSignal and ActivePosition.entryTimeContext - Runtime durability: tradeEvidenceExport.ts exportEodTradeEvidence endpoint confirmed; evidenceSummary reconciliation pipeline intact - Manual vs Auto separation: shouldIncludeInAutonomousCalibration gate (AUTO-only) enforced; origin field tracked in probabilityCalibrator and LiveTradeSignal - Live broker behavior drill: microstructureExecutionEngine.ts orderStatus tracking (COMPLETE/PARTIAL/REJECTED/CANCELLED) confirmed - Risk and kill-switch proof: kill-switch with operator auth in App.tsx; daily loss limit; readinessTree kill-switch status display

Date: 2026-09-06T03:35:39+05:30. Navigation: GGMD-14, GGMD-17, GGMD-24.

Paths: `.gitignore`, `src/types.ts`, `src/utils/evidenceSummary.ts`, `src/utils/executionEligibility.ts`, `src/utils/killSwitchExecutionDrill.ts`, `src/utils/livePositionConstructor.ts`, `test/learningPipelineOrchestrator.ts`.

### [5c09ded](https://github.com/dmokariya/GoldenGateTwo/commit/5c09dedf9041a743361faea7b686aeab67346596) — refactor: simplify trading modes in readiness panel

Date: 2026-09-06T03:38:25+05:30. Navigation: GGMD-31.

Paths: `src/components/readiness/OperatorReadinessPanel.tsx`.

### [7e4db19](https://github.com/dmokariya/GoldenGateTwo/commit/7e4db190f02491bdd4cfcb526a2f289ed4522b32) — refactor: streamline auth flow and fix rendering

Date: 2026-09-07T08:46:07+05:30. Navigation: GGMD-29.

Paths: `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `src/App.tsx`, `src/components/WorkspaceNavBar.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/components/readiness/OperatorReadinessPanel.tsx`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/main.tsx`, `src/screens/QuantResearchScreen.tsx`, `src/utils/kiteTickerManager.ts`, `src/utils/opportunityReplay.ts`, `src/utils/regressionLogger.ts`, `vite.config.ts`.

### [2b9d64e](https://github.com/dmokariya/GoldenGateTwo/commit/2b9d64e79dd6ed5d9e75fea40fd01efa925ea245) — chore: stabilize development environment and UI

Date: 2026-09-07T09:05:46+05:30. Navigation: GGMD-35.

Paths: `index.html`, `server.ts`, `src/components/AutoTraderCapacityPanel.tsx`, `src/components/WorkspaceNavBar.tsx`, `vite.config.ts`.

### [77faa2d](https://github.com/dmokariya/GoldenGateTwo/commit/77faa2dd7e89e21093e8dd7d1420994c91655015) — feat: ntfy.sh alerts + persist autotrader enabled state

Date: 2026-09-07T09:27:45+05:30. Navigation: GGMD-30, GGMD-31.

Paths: `server/alertAdapter.ts`, `src/App.tsx`.

### [a334368](https://github.com/dmokariya/GoldenGateTwo/commit/a334368ce0e35199d0cea63729549f781e5a7119) — fix: persist positions/orders correctly across refresh

Date: 2026-09-07T09:35:29+05:30. Navigation: GGMD-11.

Paths: `src/App.tsx`, `src/hooks/useZerodhaKiteSync.ts`.

### [a6b3209](https://github.com/dmokariya/GoldenGateTwo/commit/a6b3209c0a8d4e5a786c83f909536607889e56f5) — feat: add auto-trader entry toast setting

Date: 2026-09-07T09:53:50+05:30. Navigation: GGMD-30, GGMD-31, GGMD-35.

Paths: `src/App.tsx`, `src/config/terminalSettings.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/utils/terminalSettingsStore.ts`.

### [41bbe17](https://github.com/dmokariya/GoldenGateTwo/commit/41bbe17fb3add5b019bf9dd37513aac1b62904df) — feat: fix Option Chain - honest market data pipeline

Date: 2026-09-07T10:34:56+05:30. Navigation: GGMD-27, GGMD-32.

Paths: `server/instrumentMaster.ts`, `server/optionEngine.ts`, `server/routes/zerodhaRoutes.ts`, `src/components/OptionChainView.tsx`, `src/types.ts`.

### [720f3cd](https://github.com/dmokariya/GoldenGateTwo/commit/720f3cd1ab5fef7ba9fb5ee5a74d582a3d132bc8) — Record research-only profit giveback on closed trades

Date: 2026-09-07T10:44:30+05:30. Navigation: GGMD-10, GGMD-23.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `server/quantMemorySnapshot.ts`, `server/tradeEvidenceStore.ts`, `src/utils/probabilityCalibrator.ts`, `src/utils/profitGivebackLearning.ts`, `src/utils/quantMemory.ts`, `test/profitGivebackLearning.ts`.

### [ce62aaa](https://github.com/dmokariya/GoldenGateTwo/commit/ce62aaa338622f664fda86bf2a74a6a734c44779) — Capture original target plans and observational reachability

Date: 2026-09-07T10:55:14+05:30. Navigation: GGMD-23.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `src/hooks/usePositionManager.ts`, `src/types.ts`, `src/utils/exitLearningResearch.ts`, `src/utils/livePositionConstructor.ts`, `src/utils/profitGivebackLearning.ts`, `src/utils/quant/contractEvaluator.ts`, `src/utils/quant/signalScanner.ts`, `src/utils/quantMemory.ts`, `src/utils/targetReachability.ts`, `test/profitGivebackLearning.ts`.

### [dda0e7a](https://github.com/dmokariya/GoldenGateTwo/commit/dda0e7af06e7a7d84d6754d446b032762a8c5017) — fix: regime discovery logic - honest market regime classification

Date: 2026-09-07T10:55:35+05:30. Navigation: GGMD-26.

Paths: `src/components/SetupRegimeDiscoveryMatrix.tsx`, `src/screens/QuantResearchScreen.tsx`, `src/types.ts`, `src/utils/regimeRouter.ts`.

### [fdeeef2](https://github.com/dmokariya/GoldenGateTwo/commit/fdeeef288c53f6d5b080f734d49692ed5a900a4b) — Fix entry capacity accounting and add sampled exit policy research

Date: 2026-09-07T11:11:15+05:30. Navigation: GGMD-15, GGMD-23.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/components/OpportunityReplayView.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`, `src/utils/autoTraderCapacity.ts`, `src/utils/autoTraderCapacityReport.ts`, `src/utils/entryExitReplay.ts`, `src/utils/exitLearningResearch.ts`, `src/utils/opportunityReplay.ts`, `test/automationTickReliability.ts`, `test/entryExitReplay.ts`.

### [afafef6](https://github.com/dmokariya/GoldenGateTwo/commit/afafef648c040aeb0eda6a1ce7b3059f7d027c6a) — Merge branch 'main' of https://github.com/dmokariya/GoldenGateTwo

Date: 2026-09-07T11:11:40+05:30. Navigation: Merge/history or REVIEW_ONLY.

No ordinary per-commit paths (merge metadata); see final net-tree inventory.

### [fa6905b](https://github.com/dmokariya/GoldenGateTwo/commit/fa6905b89228d06bdd321b1ecc00458f9dca833c) — refactor: clean up microstructure execution engine - remove fake defaults, add MicrostructureSnapshot type, honest depth/spread/imbal

Date: 2026-09-07T11:13:46+05:30. Navigation: GGMD-16.

Paths: `src/components/MicrostructureExecutionLab.tsx`, `src/types.ts`, `src/utils/microstructureExecutionEngine.ts`, `test/optionsAndSizingMath.ts`.

### [77e51aa](https://github.com/dmokariya/GoldenGateTwo/commit/77e51aa1af83218e70e0e688a136d140775bc8e4) — fix: resolve 3 test failures - update audit snapshot, expect null expectancy at entry, use realistic NIFTY IV

Date: 2026-09-07T11:19:18+05:30. Navigation: Merge/history or REVIEW_ONLY.

Paths: `test/auditPhaseReliability.ts`, `test/optionsAndSizingMath.ts`.

### [90eb7b4](https://github.com/dmokariya/GoldenGateTwo/commit/90eb7b4760c1db19fc2d0dfe6bfb9d6af9f152bd) — fix: harden microstructure depth calculations - guard against division-by-zero, type checks, null safety

Date: 2026-09-07T11:31:31+05:30. Navigation: GGMD-16.

Paths: `src/types.ts`, `src/utils/microstructureExecutionEngine.ts`, `src/utils/quant/orderFlowDepth.ts`.

### [89d1a5a](https://github.com/dmokariya/GoldenGateTwo/commit/89d1a5aeeb575b8a7e9bceede0380feb042f10d8) — fix: execution quality records keep actuals null until real exit, never backfill from expected; orderFlowDepth handles null imbalance

Date: 2026-09-07T11:32:00+05:30. Navigation: GGMD-16.

Paths: `src/utils/executionModel.ts`, `src/utils/quant/orderFlowDepth.ts`.

### [c8be5b6](https://github.com/dmokariya/GoldenGateTwo/commit/c8be5b60dda3be711e7333bb272850af6c9c90ff) — chore: microstructure lab improvements, execution model refinements, new truthfulness test, test runner update

Date: 2026-09-07T11:34:21+05:30. Navigation: GGMD-16.

Paths: `scripts/run-tests.mjs`, `src/components/MicrostructureExecutionLab.tsx`, `src/utils/executionModel.ts`, `test/microstructureTruthfulness.ts`.

### [503ec3d](https://github.com/dmokariya/GoldenGateTwo/commit/503ec3d707fa351eff7aa0337bae7dcff7e14905) — feat: learning dashboard computation module with summary metrics and tests

Date: 2026-09-07T11:47:20+05:30. Navigation: GGMD-25.

Paths: `scripts/run-tests.mjs`, `server/routes/learningObservabilityRoutes.ts`, `src/components/ChampionChallengerPanel.tsx`, `src/components/LearningDashboard.tsx`, `src/components/LearningHealthFunnelCard.tsx`, `src/utils/learningDashboardComputation.ts`, `test/learningDashboardComputation.ts`.

### [2c4d5ca](https://github.com/dmokariya/GoldenGateTwo/commit/2c4d5ca17732707d0326d63d1f240b97e6184ef1) — Autosave: pre-existing modifications before investigation session

Date: 2026-09-07T13:02:30+05:30. Navigation: GGMD-25, GGMD-26, GGMD-34.

### [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696) — feat(persistence): durable trade/learning/EOD/order-history hardening (P1-P7)

Date: 2026-09-07T14:00:22+05:30. Navigation: GGMD-03, GGMD-09, GGMD-11, GGMD-12, GGMD-34.

### [e7d18ed](https://github.com/dmokariya/GoldenGateTwo/commit/e7d18ed66db80cb18baf38270055f97c4511c060) — fix(option-chain): guard undefined delta/theta/ltp/iv/pcr before toFixed to stop render crash

Date: 2026-09-07T14:07:21+05:30. Navigation: GGMD-27.

Paths: `src/components/OptionChainView.tsx`.

### [b0c1592](https://github.com/dmokariya/GoldenGateTwo/commit/b0c1592b3eaca856976b7a2c2ba21fa724ea4147) — feat(persistence): provenance, regression guards, health check (P8-P10)

Date: 2026-09-07T14:12:23+05:30. Navigation: GGMD-09, GGMD-10, GGMD-12.

Paths: `state.json`, `PROJECT_LEDGER.md`, `scripts/run-tests.mjs`, `server/persistenceHealth.ts`, `server/routes/observabilityRoutes.ts`, `server/tradeEvidenceStore.ts`, `test/gg070ExitBenchmarksPersistence.ts`, `test/historyPersistenceGuard.ts`, `test/outcomeProvenancePersistence.ts`, `test/persistenceHealth.ts`.

### [7aff9a3](https://github.com/dmokariya/GoldenGateTwo/commit/7aff9a33cd1e749734268e25e957a9231849dbcc) — fix(security+regime+persistence): resolve runtime regime crash and tighten security/persistence

Date: 2026-09-07T15:29:28+05:30. Navigation: GGMD-02, GGMD-09, GGMD-12, GGMD-26.

Paths: `state.json`, `scripts/run-tests.mjs`, `server.ts`, `server/persistenceHealth.ts`, `server/routes/tradeEvidenceRoutes.ts`, `server/terminalAuth.ts`, `src/App.tsx`, `src/components/EdgeEngineDashboard.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/hooks/useAutomaticEodSnapshot.ts`, `src/services/firestoreEodReportStore.ts`, `src/utils/regimeRouter.ts`, `test/historyPersistenceGuard.ts`, `test/persistenceHealth.ts`, `test/regimeRouter.ts`, `test/terminalAuthentication.ts`.

### [19d0bdb](https://github.com/dmokariya/GoldenGateTwo/commit/19d0bdbb9c97fdd991bba7756f527dbc780b2cbe) — fix(security+evidence): no fabricated Shadow exit fills; secure Zerodha session endpoint

Date: 2026-09-07T15:41:36+05:30. Navigation: GGMD-05.

Paths: `state.json`, `scripts/run-tests.mjs`, `server/routes/zerodhaRoutes.ts`, `src/App.tsx`, `src/hooks/usePositionManager.ts`, `src/utils/shadowExecutionPreparation.ts`, `test/shadowExitUnverified.ts`, `test/zerodhaSessionEndpoint.ts`.

### [52c739c](https://github.com/dmokariya/GoldenGateTwo/commit/52c739c790d3f757ace03f2a0749d2ac776967f6) — feat(frozen-shadow): permanent AutoTrader candidate evidence + ledger cleanup

Date: 2026-09-07T16:51:54+05:30. Navigation: GGMD-22.

Paths: `state.json`, `PROJECT_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `scripts/run-tests.mjs`, `src/hooks/useAutoTraderEngine.ts`, `src/services/firestoreDurableStore.ts`, `src/utils/candidateEvidence.ts`, `src/utils/durableBounds.ts`, `src/utils/shadowExplorationBuckets.ts`, `test/candidateEvidence.ts`, `test/durableBounds.ts`.

### [e02e380](https://github.com/dmokariya/GoldenGateTwo/commit/e02e380fd85070c86c4c3b9bfda6c4fe0edf3c38) — feat(evidence): Shadow evidence collection — Futures cohort, strangle B2, opportunity expressions

Date: 2026-09-07T17:35:47+05:30. Navigation: GGMD-21, GGMD-22, GGMD-33.

Paths: `state.json`, `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server/instrumentMaster.ts`, `server/routes/zerodhaRoutes.ts`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/services/firestoreDurableStore.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/candidateEvidence.ts`, `src/utils/opportunityExpressions.ts`, `src/utils/quant/futuresShadow.ts`, `src/utils/shadowEvidence.ts`, `src/utils/strategies/rollingStrangleEvidence.ts`, `test/candidateEvidence.ts`, `test/futuresShadow.ts`, `test/opportunityExpressions.ts`, `test/rollingStrangleEvidence.ts`, `test/stranglePromotionGate.ts`.

### [6de9afc](https://github.com/dmokariya/GoldenGateTwo/commit/6de9afc7a5b7f10cf366ddfa1759df6b6f7c0df0) — fix(evidence): append opportunity-history, complete GG-AS-01 B2, audit futures/strangle, ledger numbers

Date: 2026-09-07T18:19:59+05:30. Navigation: GGMD-21, GGMD-22.

Paths: `state.json`, `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/opportunityExpressions.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `src/utils/strategies/rollingStrangleEvidence.ts`, `test/opportunityExpressions.ts`, `test/rollingStrangleEvidence.ts`, `test/rollingStrangleRiskDivergence.ts`, `test/stranglePromotionGate.ts`.

### [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24) — fix(security+quality): harden broker/quote + evidence + lifecycle; second-audit pass

Date: 2026-09-07T19:04:11+05:30. Navigation: GGMD-03, GGMD-04, GGMD-06, GGMD-13, GGMD-22, GGMD-28, GGMD-32, GGMD-33.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `scripts/run-tests.mjs`, `server/instrumentMaster.ts`, `server/riskStore.ts`, `server/routes/zerodhaRoutes.ts`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/types.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/candidateEvidence.ts`, `src/utils/casStrategy.ts`, `src/utils/opportunityExpressions.ts`, `src/utils/opportunityReplay.ts`, `src/utils/portfolioRiskGovernor.ts`, `src/utils/quant/futuresShadow.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `src/utils/strategies/strangleLiveDeploy.ts`, `src/utils/strategies/strangleRollExit.ts`, `src/utils/strategies/strangleShadowLifecycle.ts`, `test/orphanUnwindAuditPersistence.ts`, `test/persistenceHealth.ts`, `test/sequentialStrangleRoll.ts`, `test/strangleShadowLifecycle.ts`.

### [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf) — feat(evidence+security): pre-freeze correctness/evidence pass; strangle action lock + recovery

Date: 2026-09-07T19:23:45+05:30. Navigation: GGMD-05, GGMD-13, GGMD-15, GGMD-20, GGMD-22.

Paths: `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `server/routes/zerodhaRoutes.ts`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/candidateEvidence.ts`, `src/utils/opportunityExpressions.ts`, `src/utils/strategies/strangleShadowLifecycle.ts`, `test/strangleShadowLifecycle.ts`.

### [94a62f3](https://github.com/dmokariya/GoldenGateTwo/commit/94a62f3f9f41d22d854b5f07ae902de0a15fbc8f) — fix(ui): robust master-password auth login; dev /api proxy

Date: 2026-09-08T09:50:18+05:30. Navigation: GGMD-02, GGMD-29.

Paths: `src/components/TerminalSecurityLock.tsx`, `vite.config.ts`.

### [4b7ee63](https://github.com/dmokariya/GoldenGateTwo/commit/4b7ee63e5511145c02bad51288560795f2db343a) — feat(auth): implement terminal security locking

Date: 2026-09-08T10:23:15+05:30. Navigation: GGMD-02.

Paths: `state.json`, `.env.example`, `PROJECT_LEDGER.md`, `index.html`, `server.ts`, `src/components/TerminalSecurityLock.tsx`, `src/services/firebase.ts`, `src/services/firestoreDurableStore.ts`, `src/services/firestoreEodReportStore.ts`, `src/services/firestoreRegressionStore.ts`, `src/utils/candidateEvidence.ts`, `src/utils/regressionLogger.ts`.

### [66ab3ef](https://github.com/dmokariya/GoldenGateTwo/commit/66ab3ef6b609fb8e18e55b85f9a080f0c7bee196) — feat(autotrader): autonomous Shadow strangle deploy + broad regime futures exploration

Date: 2026-09-08T11:25:51+05:30. Navigation: GGMD-02, GGMD-20, GGMD-33.

Paths: `state.json`, `.env.example`, `.gitignore`, `PROJECT_LEDGER.md`, `docs/CODE_MAP.md`, `docs/COMPLETED_LEDGER.md`, `docs/FOUNDER_JOURNEY.md`, `server.ts`, `server/operatorAuth.ts`, `server/terminalAuth.ts`, `src/App.tsx`, `src/components/TerminalSecurityLock.tsx`, `src/components/signals/DualStrangleStation.tsx`, `src/components/signals/RollingStrangleStation.tsx`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`, `src/hooks/useRollingStrangleLifecycle.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/screens/QuantResearchScreen.tsx`, `src/types.ts`, `src/utils/authSession.ts`, `src/utils/operatorAuth.ts`, `src/utils/quant/futuresShadow.ts`, `src/utils/strategies/strangleActiveState.ts`, `src/utils/strategies/strangleContractSelection.ts`, `src/utils/strategies/strangleDeployFlow.ts`, `src/utils/strategies/strangleShadowLifecycle.ts`, `test/clientAlertRoutes.ts`, `test/futuresShadow.ts`, `test/learningObservabilityRoutes.ts`, `test/operatorAuth.ts`, `test/terminalAuthentication.ts`.

### [f48763e](https://github.com/dmokariya/GoldenGateTwo/commit/f48763e733d47fc43fa9cc67301ca0c1cd66fa42) — fix(ui): null-safe max pain strike read in OptionChainView

Date: 2026-09-08T11:27:08+05:30. Navigation: GGMD-27.

Paths: `src/components/OptionChainView.tsx`.

### [90bb476](https://github.com/dmokariya/GoldenGateTwo/commit/90bb476d5afa44286af953d58710d4a468fc66be) — feat(auth): implement server-side session revocation

Date: 2026-09-08T11:41:43+05:30. Navigation: GGMD-02.

Paths: `state.json`, `data/session_revocation.json`, `server/terminalAuth.ts`, `src/App.tsx`, `src/components/TerminalSecurityLock.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/utils/authSession.ts`, `test/terminalAuthentication.ts`.

### [dc827ae](https://github.com/dmokariya/GoldenGateTwo/commit/dc827ae9690641790b980bf6db5a936010451331) — docs: record fixed-unverified audit and runtime blockers

Date: 2026-09-08T11:57:27+05:30. Navigation: GGMD-34.

Paths: `PROJECT_LEDGER.md`, `docs/verification/2026-09-08-verification-audit.md`.

### [4b5ce3a](https://github.com/dmokariya/GoldenGateTwo/commit/4b5ce3ae538875ac79fe9ef8823cafa8ddedfbd7) — 12.06pm

Date: 2026-09-08T12:06:29+05:30. Navigation: Merge/history or REVIEW_ONLY.

Paths: `state.json`, `data/session_revocation.json`.

### [efc3ea6](https://github.com/dmokariya/GoldenGateTwo/commit/efc3ea68dada75c7119c14ea411f0d8cd7470391) — chore: release GoldenGate Terminal v4.0 Pro

Date: 2026-09-08T12:12:37+05:30. Navigation: GGMD-02, GGMD-04, GGMD-11, GGMD-29, GGMD-31, GGMD-34.

Paths: `PROJECT_LEDGER.md`, `data/session_revocation.json`, `docs/FOUNDER_JOURNEY.md`, `index.html`, `metadata.json`, `package.json`, `src/App.tsx`, `src/components/TerminalSecurityLock.tsx`, `src/components/ZerodhaConnectionHeader.tsx`.

### [56eb5ab](https://github.com/dmokariya/GoldenGateTwo/commit/56eb5ab032ac2f84d4e56abfdbede280a77e06a5) — fix: resolve startup crashes and build packaging

Date: 2026-09-08T12:33:47+05:30. Navigation: GGMD-29.

Paths: `state.json`, `.gcloudignore`, `PROJECT_LEDGER.md`, `data/session_revocation.json`, `index.html`, `package.json`, `src/components/TerminalHeader.tsx`, `src/main.tsx`, `vite.config.ts`.

### [b3c7f2b](https://github.com/dmokariya/GoldenGateTwo/commit/b3c7f2b7ee003b87ccf90799b22f6888c445fff2) — chore: harden security and diagnostic observability

Date: 2026-09-08T13:06:32+05:30. Navigation: GGMD-29.

Paths: `PROJECT_LEDGER.md`, `data/runtime_crashes.jsonl`, `data/session_revocation.json`, `index.html`, `server.ts`, `server/routes/diagnosticRoutes.ts`, `server/terminalAuth.ts`, `src/components/TerminalSecurityLock.tsx`, `src/utils/authSession.ts`, `test/terminalAuthentication.ts`.

### [eb033f9](https://github.com/dmokariya/GoldenGateTwo/commit/eb033f986681a3e0fa48ad52863a32afa010c74f) — feat(reliability): v4.0 bootstrap crash armor, crash recorder, Google-only auth hardening

Date: 2026-09-08T13:07:13+05:30. Navigation: GGMD-02, GGMD-29, GGMD-34.

Paths: `.env.example`, `.gitignore`, `PROJECT_LEDGER.md`, `index.html`, `package.json`, `scripts/mirrorDistToBuild.mjs`, `scripts/run-tests.mjs`, `server.ts`, `server/routes/diagnosticRoutes.ts`, `server/terminalAuth.ts`, `src/App.tsx`, `src/components/ErrorBoundary.tsx`, `src/components/TerminalHeader.tsx`, `src/components/TerminalSecurityLock.tsx`, `src/components/ZerodhaConnectionHeader.tsx`, `src/main.tsx`, `test/diagnosticRoutes.ts`, `test/terminalAuthentication.ts`.

### [c1513c2](https://github.com/dmokariya/GoldenGateTwo/commit/c1513c2c700af3ebf4bb1dc43861dbb464c0e33e) — Merge remote-tracking branch 'origin/main'

Date: 2026-09-08T13:23:49+05:30. Navigation: Merge/history or REVIEW_ONLY.

No ordinary per-commit paths (merge metadata); see final net-tree inventory.

### [ee7aecf](https://github.com/dmokariya/GoldenGateTwo/commit/ee7aecf880107233ced10730120abb6c236a2beb) — feat: enhance terminal bootstrap crash armor

Date: 2026-09-08T13:55:58+05:30. Navigation: GGMD-29.

Paths: `PROJECT_LEDGER.md`, `index.html`, `package-lock.json`, `src/main.tsx`, `test/uiSafety.ts`.

### [bac72f5](https://github.com/dmokariya/GoldenGateTwo/commit/bac72f51cc3e65bc8a32498ba709fd8c258b0299) — fix: bootstrap watchdog false-alarm + loopback detection hardening

Date: 2026-09-08T14:16:05+05:30. Navigation: GGMD-02, GGMD-29.

Paths: `PROJECT_LEDGER.md`, `index.html`, `server/terminalAuth.ts`, `src/main.tsx`, `test/uiSafety.ts`.

Date: 2026-09-08T14:22:57+05:30. Navigation: GGMD-29.

Paths: `PROJECT_LEDGER.md`, `src/main.tsx`.

### [dbcbfd1](https://github.com/dmokariya/GoldenGateTwo/commit/dbcbfd123ee0bb9e803f4e101fa4f386439debe7) — build: enforce production runtime mode

Date: 2026-09-08T14:31:30+05:30. Navigation: GGMD-29.

Paths: `.env.example`, `PROJECT_LEDGER.md`, `package.json`, `server.ts`.

### [8537316](https://github.com/dmokariya/GoldenGateTwo/commit/8537316e331bf738efd4fc06aedc29b12cadf526) — feat(auth): integrate Firebase and Google ID tokens

Date: 2026-09-08T14:50:24+05:30. Navigation: GGMD-01, GGMD-02.

Paths: `PROJECT_LEDGER.md`, `server.ts`, `server/operatorAuth.ts`, `src/components/TerminalSecurityLock.tsx`, `test/operatorAuth.ts`.

### [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72) — chore: mark GoldenGate v4.1 Pro baseline

Date: 2026-09-08T16:19:17+05:30. Navigation: GGMD-16, GGMD-27, GGMD-29, GGMD-34, GGMD-35.

Paths: `state.json`, `PROJECT_LEDGER.md`, `bun.lock`, `docs/FOUNDER_JOURNEY.md`, `docs/verification/2026-09-08-verification-audit.md`, `docs/verification/GG-026-session-export.md`, `docs/verification/GG-049-strategy-mandates.md`, `docs/verification/GG-050-exceptional-foundation.md`, `docs/verification/GG-052-portfolio-risk-governor.md`, `docs/verification/GG-054-exit-learning.md`, `index.html`, `metadata.json`, `package.json`, `scripts/mirrorDistToBuild.mjs`, `server.ts`, `server/utils/rateLimiter.ts`, `src/App.tsx`, `src/components/ContractCatalog.tsx`, `src/components/MicrostructureExecutionLab.tsx`, `src/components/OpportunityReplayView.tsx`, `src/components/OptionChainView.tsx`, `src/data/contracts.ts`, `src/hooks/usePositionManager.ts`, `src/main.tsx`, `src/screens/QuantResearchScreen.tsx`, `src/types.ts`, `src/utils/executionModel.ts`, `test/rollingStrangleStation.tsx`, `test/uiSafety.ts`, `vite.config.ts`.

## Complete net changed-path inventory

280 paths changed from the inferred baseline to GoldenGate HEAD, including additions/removals. Same-path identity is only a mechanical check. Some MD implementations moved, and some expected differences are US adaptations. A changed file can contain multiple tasks.

| GoldenGate path | Current MD relationship | Owner / disposition |
|---|---|---|
| `state.json` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `.env.example` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `.gcloudignore` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-29 |
| `.gitignore` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `ENGINEERING.md` | Diverged; requires hunk/behavior comparison | GGMD-34 |
| `PROJECT_LEDGER.md` | Diverged; requires hunk/behavior comparison | GGMD-34 |
| `bun.lock` | Removed upstream; removal is not automatically applicable to MD | GGMD-34 — TEST/CONFIG REVIEW |
| `data/seed_empirical_memory.json` | Diverged; requires hunk/behavior comparison | GGMD-32, GGMD-33 — CONTENT EXCLUDED |
| `data/seed_orders_archive.json` | Diverged; requires hunk/behavior comparison | GGMD-32, GGMD-33 — CONTENT EXCLUDED |
| `data/seed_trade_journal.json` | Diverged; requires hunk/behavior comparison | GGMD-32, GGMD-33 — CONTENT EXCLUDED |
| `docs/CODE_MAP.md` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/COMPLETED_LEDGER.md` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/FOUNDER_JOURNEY.md` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/LIVE_AUTOTRADE_READINESS.txt` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/READINESS_CHECKLIST.md` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/RUNTIME_SHADOW_PROOF_CHECKLIST.md` | Diverged; requires hunk/behavior comparison | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/verification/2026-09-08-verification-audit.md` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 |
| `docs/verification/GG-026-session-export.md` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/verification/GG-049-strategy-mandates.md` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/verification/GG-050-exceptional-foundation.md` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/verification/GG-052-portfolio-risk-governor.md` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `docs/verification/GG-054-exit-learning.md` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — RECONCILE, DO NOT COPY STATUS |
| `index.html` | Diverged; requires hunk/behavior comparison | GGMD-29 |
| `metadata.json` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `package-lock.json` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `package.json` | Diverged; requires hunk/behavior comparison | GGMD-29, GGMD-34 |
| `scripts/run-tests.mjs` | Diverged; requires hunk/behavior comparison | GGMD-34 |
| `scripts/update-state.mjs` | Diverged; requires hunk/behavior comparison | GGMD-34 |
| `server.ts` | Diverged; requires hunk/behavior comparison | GGMD-29 |
| `server/alertAdapter.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-30 |
| `server/dataFileLogger.ts` | Diverged; requires hunk/behavior comparison | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `server/eodEvidenceReport.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-12 |
| `server/inFlightBasketStore.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-07 |
| `server/instrumentExecutability.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `server/instrumentMaster.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-27, GGMD-32 |
| `server/operatorAuth.ts` | Diverged; requires hunk/behavior comparison | GGMD-01 |
| `server/optionEngine.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-27 |
| `server/persistenceHealth.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-12 |
| `server/quantMemorySnapshot.ts` | Diverged; requires hunk/behavior comparison | GGMD-10 |
| `server/riskEnforcement.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-03 |
| `server/riskJournal.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-21 |
| `server/riskStore.ts` | Diverged; requires hunk/behavior comparison | GGMD-03, GGMD-04, GGMD-09 |
| `server/routes/alertRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-30 |
| `server/routes/diagnosticRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-29 |
| `server/routes/evidenceBucketedRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `server/routes/learningObservabilityRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `server/routes/observabilityRoutes.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `server/routes/riskRoutes.ts` | Diverged; requires hunk/behavior comparison | GGMD-01 |
| `server/routes/tradeEvidenceRoutes.ts` | Diverged; requires hunk/behavior comparison | GGMD-07 |
| `server/routes/zerodhaRoutes.ts` | Diverged; requires hunk/behavior comparison | GGMD-03, GGMD-32 |
| `server/telemetry.ts` | Diverged; requires hunk/behavior comparison | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `server/terminalAuth.ts` | Diverged; requires hunk/behavior comparison | GGMD-02 |
| `server/tradeEvidenceStore.ts` | Diverged; requires hunk/behavior comparison | GGMD-09, GGMD-10 |
| `server/utils/rateLimiter.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `src/App.tsx` | Diverged; requires hunk/behavior comparison | GGMD-04, GGMD-11, GGMD-31 |
| `src/buildIdentity.ts` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/AutoTraderCapacityPanel.tsx` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/BacktestView.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/ChampionChallengerPanel.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `src/components/ContractCatalog.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/DataFilesLogbook.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/EdgeEngineDashboard.tsx` | Diverged; requires hunk/behavior comparison | GGMD-26 |
| `src/components/EodStatusBadge.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/ErrorBoundary.tsx` | Diverged; requires hunk/behavior comparison | GGMD-29 |
| `src/components/InactivityWatchdog.tsx` | Diverged; requires hunk/behavior comparison | GGMD-31 |
| `src/components/LearningDashboard.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `src/components/LearningHealthFunnelCard.tsx` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/LiveSignalsView.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/LiveTradingCautionBanner.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/LiveTradingCornerIndicator.tsx` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/MicrostructureExecutionLab.tsx` | Diverged; requires hunk/behavior comparison | GGMD-16 |
| `src/components/OpportunityReplayView.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/OptionChainView.tsx` | Diverged; requires hunk/behavior comparison | GGMD-27 |
| `src/components/PnLChart.tsx` | Diverged; requires hunk/behavior comparison | GGMD-28 |
| `src/components/PositionDetailModal.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/PositionsTracker.tsx` | Diverged; requires hunk/behavior comparison | GGMD-28 |
| `src/components/SettingsModal.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/SetupRegimeDiscoveryMatrix.tsx` | Diverged; requires hunk/behavior comparison | GGMD-26 |
| `src/components/ShadowSampleProgressCard.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `src/components/TerminalHeader.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/TerminalModalHost.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/TerminalSecurityLock.tsx` | Diverged; requires hunk/behavior comparison | GGMD-02 |
| `src/components/ToastContainer.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/TradeDetailsModal.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/TradeTraceabilityAuditModal.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/TradingPerformanceSummary.tsx` | Diverged; requires hunk/behavior comparison | GGMD-28 |
| `src/components/WorkspaceNavBar.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/ZerodhaApiBridgeModal.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/ZerodhaConnectionHeader.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/edge/HistoricalMatcherTab.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/lazyLegalComplianceModal.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/positions/ClosedTradesTable.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/positions/OrderHistoryTable.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/positions/PositionsTable.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 |
| `src/components/readiness/OperatorReadinessPanel.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-31 |
| `src/components/signals/DualStrangleStation.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/components/signals/RollingStrangleStation.tsx` | Diverged; requires hunk/behavior comparison | GGMD-20 |
| `src/components/signals/SignalCardItem.tsx` | Diverged; requires hunk/behavior comparison | GGMD-31 |
| `src/config/riskPolicy.ts` | Diverged; requires hunk/behavior comparison | GGMD-33 |
| `src/config/terminalSettings.ts` | Diverged; requires hunk/behavior comparison | GGMD-30 |
| `src/data/contracts.ts` | Diverged; requires hunk/behavior comparison | GGMD-27, GGMD-32 — US CATALOG PRESERVATION |
| `src/hooks/useAutoTraderEngine.ts` | Diverged; requires hunk/behavior comparison | GGMD-13, GGMD-15, GGMD-19, GGMD-22 |
| `src/hooks/useAutoTraderOwnership.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-08 |
| `src/hooks/useAutomaticEodSnapshot.ts` | Diverged; requires hunk/behavior comparison | GGMD-12, GGMD-17 |
| `src/hooks/useKiteTickerSync.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `src/hooks/usePositionManager.ts` | Diverged; requires hunk/behavior comparison | GGMD-05, GGMD-15, GGMD-18 |
| `src/hooks/useRollingStrangleLifecycle.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-20 |
| `src/hooks/useZerodhaKiteSync.ts` | Diverged; requires hunk/behavior comparison | GGMD-32 — ADAPTER/INTEGRATION REVIEW |
| `src/main.tsx` | Diverged; requires hunk/behavior comparison | GGMD-29 |
| `src/screens/PositionsDeskScreen.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/screens/QuantResearchScreen.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/screens/SniperHubScreen.tsx` | Diverged; requires hunk/behavior comparison | GGMD-35 — REVIEW-ONLY UI/IDENTITY HUNKS |
| `src/services/firebase.ts` | Diverged; requires hunk/behavior comparison | GGMD-02, GGMD-08, GGMD-09 |
| `src/services/firestoreDurableStore.ts` | Diverged; requires hunk/behavior comparison | GGMD-09, GGMD-11, GGMD-22 |
| `src/services/firestoreEodReportStore.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-12 |
| `src/services/firestoreRegressionStore.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-09, GGMD-29 |
| `src/services/zerodhaCredentialCloudStore.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-32 — INDIA CREDENTIAL FEATURE; DO NOT PORT |
| `src/types.ts` | Diverged; requires hunk/behavior comparison | GGMD-10, GGMD-18, GGMD-26 |
| `src/types/rollingStrangleTypes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-20 |
| `src/utils/authSession.ts` | Diverged; requires hunk/behavior comparison | GGMD-02 |
| `src/utils/autoTraderCapacity.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-15 |
| `src/utils/autoTraderCapacityReport.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-15 |
| `src/utils/autoTraderDiagnostics.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-13 |
| `src/utils/autoTraderOwnership.ts` | Diverged; requires hunk/behavior comparison | GGMD-08 |
| `src/utils/autoTraderShadowRotation.ts` | Diverged; requires hunk/behavior comparison | GGMD-13, GGMD-15, GGMD-24 |
| `src/utils/benchmarkKeepalive.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-31 |
| `src/utils/candidateEvidence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-22 |
| `src/utils/casStrategy.ts` | Diverged; requires hunk/behavior comparison | GGMD-33 |
| `src/utils/championEvaluation.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-24, GGMD-25 |
| `src/utils/clientAlertBridge.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-30 |
| `src/utils/counterfactualExitBenchmarks.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-23 |
| `src/utils/crossTabCoordinator.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-08 |
| `src/utils/durableBounds.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-09 |
| `src/utils/effectiveSampleSize.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-21, GGMD-24 |
| `src/utils/emergencyLatch.ts` | Diverged; requires hunk/behavior comparison | GGMD-04 |
| `src/utils/entryExitReplay.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-23 |
| `src/utils/evidenceSummary.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-17, GGMD-24 |
| `src/utils/executionEligibility.ts` | Diverged; requires hunk/behavior comparison | GGMD-14 |
| `src/utils/executionModel.ts` | Diverged; requires hunk/behavior comparison | GGMD-14, GGMD-16 |
| `src/utils/exitLearningResearch.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-23 |
| `src/utils/exitRoutinePolicy.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-23 |
| `src/utils/inFlightBasketJournal.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-07 |
| `src/utils/killSwitchExecutionDrill.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-04, GGMD-31 |
| `src/utils/kiteTickerManager.ts` | Diverged; requires hunk/behavior comparison | GGMD-32 — ADAPT LESSONS TO ALPACA TRANSPORT |
| `src/utils/learningDashboardComputation.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `src/utils/learningPipelineOrchestrator.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-24 |
| `src/utils/learningProvenance.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-25 |
| `src/utils/livePositionConstructor.ts` | Diverged; requires hunk/behavior comparison | GGMD-18, GGMD-33 |
| `src/utils/microstructureExecutionEngine.ts` | Diverged; requires hunk/behavior comparison | GGMD-16 |
| `src/utils/openingBurstDampener.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-17, GGMD-19 |
| `src/utils/operatorAuth.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-01, GGMD-02, GGMD-04 |
| `src/utils/opportunityExpressions.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-22 |
| `src/utils/opportunityReplay.ts` | Diverged; requires hunk/behavior comparison | GGMD-22, GGMD-24 |
| `src/utils/orderLifecycleEvents.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-11 |
| `src/utils/orphanUnwindAudit.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-07 |
| `src/utils/pendingSquareOffManifest.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-04 |
| `src/utils/portfolioRiskGovernor.ts` | Diverged; requires hunk/behavior comparison | GGMD-33 |
| `src/utils/probabilityCalibrator.ts` | Diverged; requires hunk/behavior comparison | GGMD-09, GGMD-10, GGMD-18 |
| `src/utils/profitGivebackLearning.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-23 |
| `src/utils/quant/contractEvaluator.ts` | Diverged; requires hunk/behavior comparison | GGMD-18 |
| `src/utils/quant/exitStateMachine.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-18, GGMD-33 |
| `src/utils/quant/futuresShadow.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-33 |
| `src/utils/quant/orderFlowDepth.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-16 |
| `src/utils/quant/signalScanner.ts` | Diverged; requires hunk/behavior comparison | GGMD-13, GGMD-19 |
| `src/utils/quant/spreadGate.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-14 |
| `src/utils/quantMemory.ts` | Diverged; requires hunk/behavior comparison | GGMD-10, GGMD-18 |
| `src/utils/quoteLookup.ts` | Diverged; requires hunk/behavior comparison | GGMD-14, GGMD-28 |
| `src/utils/regimeRouter.ts` | Diverged; requires hunk/behavior comparison | GGMD-26 |
| `src/utils/regressionLogger.ts` | Diverged; requires hunk/behavior comparison | GGMD-29 |
| `src/utils/researchAudit.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-24 |
| `src/utils/safeStorage.ts` | Diverged; requires hunk/behavior comparison | GGMD-08, GGMD-29 |
| `src/utils/shadowEvidence.ts` | Diverged; requires hunk/behavior comparison | GGMD-33 |
| `src/utils/shadowExecutionPreparation.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-05, GGMD-13 |
| `src/utils/shadowExplorationBuckets.ts` | Diverged; requires hunk/behavior comparison | GGMD-22, GGMD-24 |
| `src/utils/strategies/rollingStrangleEngine.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-20 |
| `src/utils/strategies/rollingStrangleEvidence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-21 |
| `src/utils/strategies/rollingStrangleGuard.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/rollingStrangleProjection.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/skewAwareBalance.ts` | Different-path MD counterpart: src/utils/strangle/strangleSkewEngine.ts | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/strangleActiveState.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/strangleBasketState.ts` | Different-path MD counterpart: src/utils/strangle/strangleBasketState.ts | GGMD-06 |
| `src/utils/strategies/strangleContractSelection.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/strangleDeployFlow.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/strangleLiveDeploy.ts` | Different-path MD counterpart: src/utils/strangle/strangleLiveDeploy.ts | GGMD-06, GGMD-20, GGMD-21 |
| `src/utils/strategies/strangleOrphanRecovery.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-06 |
| `src/utils/strategies/stranglePromotionGate.ts` | Different-path MD counterpart: src/utils/strangle/stranglePromotionGate.ts | GGMD-21 |
| `src/utils/strategies/strangleReconciliation.ts` | Different-path MD counterpart: src/utils/strangle/strangleReconciliation.ts | GGMD-06 |
| `src/utils/strategies/strangleRollExit.ts` | Different-path MD counterpart: src/utils/strangle/strangleRollExit.ts | GGMD-06 |
| `src/utils/strategies/strangleShadowLifecycle.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-20 |
| `src/utils/targetReachability.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-23 |
| `src/utils/terminalSettingsStore.ts` | Diverged; requires hunk/behavior comparison | GGMD-30, GGMD-31 |
| `src/utils/toastGrouping.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-30 |
| `src/utils/tradeEvidenceExport.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-12 |
| `src/utils/userScopedStorage.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-08 |
| `src/utils/zerodhaOrderNormalization.ts` | Diverged; requires hunk/behavior comparison | GGMD-06, GGMD-32 — ADAPT FILL RESULT CONTRACT TO ALPACA |
| `test/alertAdapter.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/auditPhaseReliability.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/autoTraderDiagnostics.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `test/autoTraderShadowRotation.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/automationTickReliability.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/brokerReconciliationAndSafety.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `test/candidateEvidence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/clientAlertBridge.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/clientAlertRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/constitutionalShadowUncoupling.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/counterfactualExitBenchmarks.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/crossTabLeadership.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/diagnosticRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/durableBounds.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `test/effectiveSampleSize.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/emergencyLatch.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/entryExitReplay.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/eodEvidenceReport.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/evidenceIntegrity.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/exitRoutinePolicy.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/exitStateMachine.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/futuresShadow.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/gg070ExitBenchmarksPersistence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/gg070MtfDecisionCapture.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/helpers/jsdomSetup.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/historyPersistenceGuard.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/inFlightBasketJournal.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/instrumentMasterEdgeCases.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/learningDashboardComputation.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/learningObservabilityRoutes.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/learningPipelineOrchestrator.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `test/learningProvenanceRegistry.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/liveQuoteTyping.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/liveShortStrangleSpreadGate.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/microstructureTruthfulness.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/morningLoginWorkflow.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/multiUserClientStorage.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/openingBurstDampener.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/operatorAuth.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/opportunityExpressions.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/optionsAndSizingMath.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/orderLifecycleEvents.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/orphanUnwindAuditPersistence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/outcomeProvenancePersistence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/outcomeSyncPersistence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/pendingSquareOffManifest.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/persistenceHealth.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/preLiveHardening.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/profitGivebackLearning.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/regimeRouter.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/researchToSelectionIntegration.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleEngine.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleEvidence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleGuard.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleLifecycleHook.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleProjection.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleRiskDivergence.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleSkewBalance.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/rollingStrangleStation.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/sequentialStrangleRoll.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/serverRiskEnforcement.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/shadowExitUnverified.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/shadowLifecycleClosure.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/shadowSampleFunnelCard.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/spreadGate.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/stockFnoAndMultiExpiryCoverage.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleBasketState.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleBrokerStateScenarios.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleLiveDeploy.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleLiveHardStops.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleOrphanRecovery.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleOrphanUnwind.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/stranglePromotionGate.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleReconciliation.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleRollExit.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/strangleShadowLifecycle.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/terminalAuthentication.ts` | Diverged; requires hunk/behavior comparison | GGMD-34 — TEST/CONFIG REVIEW |
| `test/toastGrouping.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/tradeCardActionTrace.tsx` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/tradeEvidenceExport.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/uiSafety.ts` | MD byte-identical to inferred GG baseline; latest GG differs | GGMD-34 — TEST/CONFIG REVIEW |
| `test/zerodhaCredentialCloudStore.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `test/zerodhaSessionEndpoint.ts` | Absent at same path in MD (not proof feature absent elsewhere) | GGMD-34 — TEST/CONFIG REVIEW |
| `vite.config.ts` | Diverged; requires hunk/behavior comparison | GGMD-29 |

## MarineDrive-only paths to preserve or trace

36 paths exist only in MarineDrive at the same-path comparison level. The strangle helpers are alternate implementations, not proof of upstream equivalence. Seed paths are metadata only; their content was excluded.

- `bun.lock`
- `data/legacy_marinedrive/seed_empirical_memory.json`
- `data/legacy_marinedrive/seed_orders_archive.json`
- `data/legacy_marinedrive/seed_trade_journal.json`
- `firebase-applet-config.json`
- `server/adapters/alpacaAdapter.ts`
- `server/pendingSquareOffManifest.ts`
- `server/routes/alpacaRoutes.ts`
- `server/utils/alpacaStream.ts`
- `server/utils/alpacaStreamProtocol.ts`
- `server/utils/occOptionParser.ts`
- `services/firestoreDurableStore.ts`
- `src/adapters/alpacaAdapter.ts`
- `src/components/AlpacaConnectionHeader.tsx`
- `src/config/marketProfile.ts`
- `src/hooks/useAlpacaStreamSync.ts`
- `src/types/alpaca.ts`
- `src/utils/alpacaStreamManager.ts`
- `src/utils/etClock.ts`
- `src/utils/marketDataTransport.ts`
- `src/utils/pendingSquareOffDispatch.ts`
- `src/utils/strangle/index.ts`
- `src/utils/strangle/strangleBasketState.ts`
- `src/utils/strangle/strangleLiveDeploy.ts`
- `src/utils/strangle/stranglePromotionGate.ts`
- `src/utils/strangle/strangleReconciliation.ts`
- `src/utils/strangle/strangleRollExit.ts`
- `src/utils/strangle/strangleSkewEngine.ts`
- `src/utils/usTransactionCosts.ts`
- `test/alpacaApiContract.ts`
- `test/alpacaEvidenceMarkerMigration.ts`
- `test/alpacaOrderIdempotency.ts`
- `test/alpacaQuoteFreshness.ts`
- `test/alpacaStream.ts`
- `test/occOptionParser.ts`
- `test/safeStorageAndErrorBoundary.ts`

## Source changes deliberately not copied

- India seeds/empirical outcomes, broker credentials, operator identities and Firebase configuration.
- Zerodha OAuth, India instrument master/calendar/fees, India futures and the India Live-strangle spread exception.
- GoldenGate release branding, cached pass counts, stale task status or verification claims.
- Superseded dynamic App imports and earlier auth/build approaches; use final code with the limitations in the main backlog.
- Whole-file UI replacements that would undo MarineDrive USD formatting, US contracts or Alpaca feed integration.
