import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const suites = [
  "test/auditPhaseReliability.ts",
  "test/automationTickReliability.ts",
  "test/preLiveHardening.ts",
  "test/optionsAndSizingMath.ts",
  "test/brokerReconciliationAndSafety.ts",
  "test/executionReliability.ts",
  "test/evidenceIntegrity.ts",
  "test/capitalProductivityLearning.ts",
  "test/tradingPhilosophyGovernance.ts",
  "test/learningEligibilityCanonical.ts",
  "test/mandateAwareLearning.ts",
  "test/championEvaluation.ts",
  "test/championLifecycleIntegration.ts",
  "test/instrumentExpressionResearch.ts",
  "test/exitLearningResearch.ts",
  "test/shadowExplorationBuckets.ts",
  "test/coverageFunnelMetrics.ts",
  "test/sessionExport.ts",
  "test/exceptionalOpportunity.ts",
  "test/portfolioRiskGovernor.ts",
  "test/optionMultiplierRisk.ts",
  "test/durableBounds.ts",
  "test/openTelemetryObservability.ts",
  "test/telemetryAuth.ts",
  "test/quantConfluenceAndRisk.ts",
  "test/uiSafety.ts",
  "test/reactComponentInfrastructure.ts",
  "test/dataFileLoggerStore.ts",
  "test/eodAutomation.ts",
  "test/collectionRetention.ts",
  "test/keyMarketLevels.ts",
  "test/autoTraderCandidatePolicy.ts",
  "test/autoTraderShadowRotation.ts",
  "test/shadowExpiryBreadth.ts",
  "test/autoTraderQuota.ts",
  "test/brokerOrderTimeoutRecovery.ts",
  "test/brokerRestartRecovery.ts",
  "test/killSwitchDrill.ts",
  "test/marketSessionReplay.ts",
  "test/marketSessionCache.ts",
  "test/readinessTree.ts",
  "test/shadowLifecycle.ts",
  "test/shadowLifecycleClosure.ts",
  "test/candidateUniverseAndExpiry.ts",
  "test/shadowMarketLevelsContext.ts",
  "test/dailyTradeReportExport.ts",
  "test/evidenceResetGuard.ts",
  "test/evidenceProvenanceGuard.ts",
  "test/closureLifecycle.ts",
  "test/openPositionEvidenceCheckpoint.ts",
  "test/exitRetentionStudy.ts",
  "test/reliabilityLeaves.ts",
  "test/ggTodayReliability.ts",
  "test/sessionGuardian.ts",
  "test/alpacaHeartbeat.ts",
  "test/alpacaCredentialsPersistence.ts",
  "test/alpacaDurableCredentials.ts",
  "test/alpacaCredentialVault.ts",
  "test/alpacaFeedSelection.ts",
  "test/tradeSelectionFlexibility.ts",
  "test/operatorAuthHeaders.ts",
  "test/alpacaReconciliationReport.ts",
  "test/runtimeIntegrityExtras.ts",
  "test/alpacaConnectionState.ts",
  "test/alpacaConnectionModal.ts",
  "test/liveDiagnosticsAndEod.ts",
  "test/terminalAuthentication.ts",
  "test/operatorAuthSignature.ts",
  "test/googleIdToken.ts",
  "test/autoTraderOwnership.ts",
  "test/expiryBoundary.ts",
  "test/brokerCredentialStorage.ts",
  "test/outboxOwnership.ts",
  "test/multiUserIsolation.ts",
  "test/durableRiskStore.ts",
  "test/eodLearningDigestTest.ts",
  "test/evidenceSummary.ts",
  "test/dualLegComboExitTest.ts",
  "test/e2eCriticalFlowSmokeTest.ts",
  "test/stockFnoAndMultiExpiryCoverage.ts",
  "test/orderFlowDepthAndMtfConfluence.ts",
  "test/learningPipelineOrchestrator.ts",
  "test/shadowSampleProgress.ts",
  "test/verifiedVsTotalCounting.ts",
  "test/learningProvenance.ts",
  "test/learningProvenanceRegistry.ts",
  "test/effectiveSampleSize.ts",
  "test/counterfactualExitBenchmarks.ts",
  "test/profitGivebackLearning.ts",
  "test/exitRoutinePolicy.ts",
  "test/shadowEntryVerification.ts",
  "test/rawDepthEvidenceArchive.ts",
  "test/rateLimiter.ts",
  "test/autoTraderDiagnostics.ts",
  "test/quoteCoverage.ts",
  "test/signalExpiryRefreshLoop.ts",
  "test/shadowPolicyBroadness.ts",
  "test/shadowCapacityReport.ts",
  "test/executionBoundary.ts",
  "test/terminalSettings.ts",
  "test/shadowLifecycleIntegration.ts",
  "test/learningRuntimeSeparation.ts",
  "test/casClosingFlow.ts",
  "test/pushQualityHardening.ts",
  "test/safeStorageAndErrorBoundary.ts",
  "test/alpacaQuoteFreshness.ts",
  "test/alpacaEvidenceMarkerMigration.ts",
  "test/alpacaOrderIdempotency.ts",
  "test/alpacaApiContract.ts",
  "test/liveArmAndDiagnostics.ts",
  "test/alertPipeline.ts",
  "test/autoTraderServerState.ts",
  "test/serverAutoTraderExecutor.ts",
  "test/serverCandleProvider.ts",
  "test/serverAssetProvider.ts",
  "test/alpacaStream.ts",
  "test/occOptionParser.ts",
  "test/alpacaOrderApi.ts",
  "test/alpacaEntryResolution.ts",
  "test/alpacaReconciliation.ts",
  "test/alpacaChainMatrix.ts",
  "test/alpacaEquityShadowLearning.ts",
  "test/alpacaOptionOpenInterest.ts",
  "test/marketSessionDisplay.ts",
  "test/marketCalendar.ts",
  "test/microstructureTruthfulness.ts",
  "test/combinedStrangleNetPnl.ts",
  "test/regimeInsufficientData.ts",
  "test/marketRegimeClassifier.ts",
  "test/regimeHysteresis.ts",
  "test/regimeSnapshot.ts",
  "test/inFlightGate.ts",
  "test/evidenceConfigFreeze.ts",
  "test/diagnosticRoutes.ts",
  "test/orderLifecycleEvents.ts",
  "test/candidateEvidence.ts",
  "test/decisionTimeSnapshot.ts",
  "test/coverageFunnelSource.ts",
  "test/opportunityExpressions.ts",
  "test/forwardEvidence.ts",
  "test/evidenceChainEndToEnd.ts",
  "test/marketBreadthHonesty.ts",
  "test/spreadGate.ts",
  "test/entryExitReplay.ts",
  "test/entryEdgeAndExitResearch.ts",
  "test/swingLab.ts",
  "test/swingLabExpansion.ts",
  "test/firestoreUndefinedSanitization.ts",
  "test/clientAlertBridge.ts",
  "test/shadowExitUnverified.ts",
  "test/strangleBrokerStateScenarios.ts",
  "test/strangleActionLockAndSequentialRoll.ts",
  "test/strangleRecoveryCompletion.ts",
  "test/inFlightBasketJournal.ts",
  "test/serverRiskEnforcement.ts",
  "test/entryAdmissionGate.ts",
  "test/netEdgeAfterCost.ts",
  "test/entryIntentLedger.ts",
  "test/entryAttemptStore.ts",
  "test/churnDiagnostic.ts",
  "test/closedTradeMfeMae.ts",
  "test/strategyAttribution.ts",
  "test/strategyAttributionDiagnostics.ts",
  "test/strategyQualificationBugs.ts",
  "test/verificationFramework.ts",
  "test/learningDashboardComputation.ts",
  "test/fetchWithTimeout.ts",
  "test/orderPlacementGuard.ts",
  "test/strategyRegistry.ts",
  "test/technicalIndicatorsExpanded.ts",
  "test/strategyCoverage.ts",
  "test/tradeBadges.ts",
  "test/shadowQuoteSourcePropagation.ts",
  "test/sessionWindowAndFrictionGuard.ts",
  "test/contractEvaluatorDeltaTargets.ts",
  "test/strategyTimeStopDynamic.ts",
  "test/orbSessionAndOccScanner.ts",
  "test/midPriceSpreadCapture.ts",
  "test/marineDriveBrain.ts",
  "test/marineDriveBrainDiagnostics.ts",
  "test/marineDriveBrainRoutes.ts",
  "test/marineDriveBrainAllocation.ts",
  "test/brainScreen.tsx",
  "test/evidenceLegacySchemaMigration.ts",
  "test/marineDriveLitePolicy.ts",
  "test/marineDriveLiteComparison.ts",
  "test/marineDriveLiteBook.ts",
  "test/marineDriveLiteStore.ts",
  "test/marineDriveSelectionLedger.ts",
  "test/marineDriveSelectionStore.ts",
  "test/shadowBookPanel.tsx"
];
const root = mkdtempSync(path.join(tmpdir(), 'marinedrive-tests-'));
const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
let passed = 0;
const failedSuites = [];
try {
  for (const suite of suites) {
    const dataDir = path.join(root, path.basename(suite, '.ts'));
    mkdirSync(dataDir, { recursive: true });
    const result = spawnSync(tsxBin, [suite], {
      stdio: 'inherit',
      env: { ...process.env, GOLDENGATE_DATA_DIR: dataDir, MARINEDRIVE_DATA_DIR: dataDir }
    });
    if (result.status !== 0) {
      // TEST-002: a single failure used to `break`, silently skipping every
      // remaining suite (so one broken file hid the rest of the run). Record it
      // and keep going so the summary reflects the whole suite.
      console.error(`FAILED: ${suite}`, result.error?.message || '');
      failedSuites.push(suite);
      process.exitCode = 1;
      continue;
    }
    passed++;
  }
  const notRun = suites.length - passed - failedSuites.length;
  console.log(`Suite summary: ${passed}/${suites.length} passed; ${failedSuites.length} failed; ${notRun} not run.`);
  if (failedSuites.length > 0) {
    console.error(`Failed suites (${failedSuites.length}):\n  ${failedSuites.join('\n  ')}`);
  }

  // Update build-state snapshot with test pass/fail counts
  const result = spawnSync(tsxBin, ['scripts/update-state.mjs', '--passed=' + passed, '--failed=' + failedSuites.length], {
    stdio: 'pipe',
    env: { ...process.env, GOLDENGATE_DATA_DIR: '', MARINEDRIVE_DATA_DIR: '' }
  });
  if (result.status !== 0) {
    console.error(`build-state update exited: ${result.status}`, result.stderr?.toString() || '');
  }
} finally {
  // root is a fresh test-owned mkdtemp directory, never the repository data directory.
  rmSync(root, { recursive: true, force: true });
}
