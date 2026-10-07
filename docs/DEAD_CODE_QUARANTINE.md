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

## Follow-up options

1. Wire a module that is a genuine product gap (e.g. strangle deployment) in its own phase.
2. Delete sections A/B in a dedicated removal PR with the full suite as the gate.
3. Add a CI dead-export check that fails on NEW orphans while grandfathering this list.
