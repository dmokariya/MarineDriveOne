# Dead-Code Quarantine Registry

> Owner: this file. Origin: MD-EDGE-AUDIT-2026-10-08. Scope: cleanup only — nothing
> here changes trading, evidence, learning, or risk. Do NOT delete or wire these
> without an explicit decision; several look like intended-but-unwired US features.

Quarantine policy (chosen 2026-10-08): mark with `@deprecated` and list here rather
than delete. New orphaned exports must be added here (or wired) before release.

## A. Truly unused whole modules (zero importers; `@deprecated` tagged)

| Module | Notes |
|---|---|
| `src/utils/thesisEngine.ts` | Thesis→instrument-expression bridge; never wired. |
| `src/utils/strangle/strangleBasketState.ts` | Multi-leg strangle state machine; never wired. |
| `src/utils/strangle/strangleSkewEngine.ts` | Strangle skew/roll engine; never wired. |
| `src/utils/strangle/strangleReconciliation.ts` | Strangle fill reconciliation; never wired. |
| `src/utils/strangle/stranglePromotionGate.ts` | Strangle promotion gate; never wired. |
| `src/utils/strangle/strangleLiveDeploy.ts` | Strangle LIVE preflight; never wired. |

## B. Unused exports inside otherwise-live modules (per-symbol)

`server/liveMarketData.ts` (`getLiveSpot`, `parseOptionSymbol`,
`computeOptionTheoreticalGreeks`), `src/utils/regimeRouter.ts`
(`calculateVolatilityScaledPosition`, `calculateDynamicExitPlan`,
`calculateRelativeStrength`, `evaluateDestructiveSetups`,
`rankUniverseOpportunities`, `getSetupCombinationMatrix`),
`src/utils/executionModel.ts` (`recordRealizedExecution` — slippage audit never
records), `server/telemetryStore.ts` (`isDuplicateSignal`,
`isReEntryCooldownActive`, `recordStopLossHit`), `src/utils/strategyObservations.ts`
(`partitionStrategyObservations` — file comment already says no-op),
`src/utils/strategyDeteriorationDetector.ts` (`computeDeteriorationReport`),
`src/utils/strategyRegimePerformance.ts` (`computeStrategyRegimeReport`,
`regimeLabel6Way`, `ALL_MARKET_REGIMES_6WAY`),
`src/utils/championEvaluation.ts` (`rankChallengersBesideChampion`),
`src/utils/historicalMatcher.ts` (`saveRealizedEvidenceLog`),
`src/utils/marketRegimeClassifier.ts` (`classifySignalRegime`,
`getRegimeHysteresisState`), `server/riskStore.ts` (`recordOrderPlaced`),
`server/verification/engine.ts` (`listVerificationSummaries`),
`server/operatorAuth.ts` (`requireTerminalAndOperatorAuth`),
`src/utils/occOptionParser.ts` (`getOptionContractMultiplier`),
`server/historicalBarsProvider.ts` (`fetchHistoricalBarsBatch`),
`src/utils/marketDataTransport.ts` (`transportLabel`),
`server/optionEngine.ts` (four validators), `server/marineDriveBrainStore.ts`
(`getCachedBrainStatuses`, `appendBrainEvents`),
`server/marineDriveSelectionStore.ts` (`getCachedSelectionLedger`),
`src/config/marineDriveStrategyStatus.ts`, `src/config/marketProfile.ts`,
`src/buildIdentity.ts` (`getMinimalIdentity`), and the `src/swingLab/*` internal
helpers.

## C. Keep — NOT dead

- Test seams (`*ForTests`, `reset*ForTests`) — intentional.
- Internal-only exports (used within their own file) — style, not dead.
- Legacy India modules (`server/instrumentMaster.ts`, `src/utils/marketCalendar.ts`)
  are referenced by tests/legacy paths; treat as a separate India-removal phase.

## D. Backend surfaces superseded by other owners (2026-10-12)

| Surface | Why | Disposition |
|---|---|---|
| `data/trade_journal.json` (`recordJournalEntryToFile`/`getStoredJournal`) | The canonical closed-trade journal is the client journal + the SQLite evidence store; the server file is read only into the quant snapshot and never written. | Superseded — do not duplicate. Leave as compat. |
| `server/routes/guardianRoutes.ts` (`/api/guardian/cycle\|heartbeat\|status`) | The browser `usePositionManager` risk guardian is authoritative; the server routes are never called by the frontend. | Superseded — inert compat routes. |

Wired/resolved (not orphaned): **signal-performance telemetry** (`signal_performance_telemetry.json` + `/api/server/telemetry*`) now populated on server entry/close (deferred writes) and shown in **Data Logbook → Audit & Telemetry**; **audit logs** (`system_audit_logs.json` + `/api/data-files/audit-logs`) now written on START/STOP/kill-switch/LIVE-arm and shown in the same tab.

## Follow-up options

1. Wire a module that is a genuine product gap (e.g. strangle deployment) in its own phase.
2. Delete sections A/B in a dedicated removal PR with the full suite as the gate.
3. Add a CI dead-export check that fails on NEW orphans while grandfathering this list.
