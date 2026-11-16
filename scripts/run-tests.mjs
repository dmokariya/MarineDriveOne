import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const suites = [
  "test/executorAdvisory.ts",
  "test/counterfactualRiskBasis.ts",
  "test/casCandidateProducer.ts",
  "test/exitResearchInputs.ts",
  "test/evidenceWindowDiagnostics.ts",
  "test/auditPhaseReliability.ts",
  "test/usScopeLabels.ts",
  "test/championDisplay.ts",
  "test/canonicalEvidence.ts",
  "test/verifiedPnlFilter.ts",
  "test/riskAdmissionMode.ts",
  "test/riskResetTargets.ts",
  "test/regimeInstrumentDiagnostics.ts",
  "test/firestoreQuotaCircuitBreaker.ts",
  "test/automationTickReliability.ts",
  "test/preLiveHardening.ts",
  "test/optionsAndSizingMath.ts",
  "test/brokerReconciliationAndSafety.ts",
  "test/executionReliability.ts",
  "test/optionDepthUnits.ts",
  "test/optionDepthEvidence.ts",
  "test/optionDepthLearningGate.ts",
  "test/exitReasonEvidence.ts",
  "test/evidenceQualitySanitized.ts",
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
  "test/durableMonotonicGuard.ts",
  "test/liveExitExecutablePricing.ts",
  "test/liveExitLifecycle.ts",
  "test/liveExitReplacement.ts",
  "test/serverStartupHardening.ts",
  "test/usPositionLabeling.ts",
  "test/labelingAndCostsCleanup.ts",
  "test/quoteObservationPersistence.ts",
  "test/auditFollowupFixes.ts",
  "test/learningEvidenceWindow.ts",
  "test/evidenceDurableHydration.ts",
  "test/exitPathCaptureBudget.ts",
  "test/exitReasonCoherence.ts",
  "test/shadowEquitySizing.ts",
  "test/tradeResult.ts",
  "test/sessionTradeCeiling.ts",
  "test/orderLogUsDefaults.ts",
  "test/backendWiring.ts",
  "test/evidenceMalformedRowGuard.ts",
  "test/evidenceMirrorLimit.ts",
  "test/fetchWithTimeoutRetry.ts",
  "test/openTelemetryObservability.ts",
  "test/telemetryAuth.ts",
  "test/quantConfluenceAndRisk.ts",
  "test/uiSafety.ts",
  "test/reactComponentInfrastructure.ts",
  "test/automationHealthPanel.ts",
  "test/dataFileLoggerStore.ts",
  "test/eodAutomation.ts",
  "test/collectionRetention.ts",
  "test/keyMarketLevels.ts",
  "test/autoTraderCandidatePolicy.ts",
  "test/autoTraderShadowRotation.ts",
  "test/shadowProbeCohort.ts",
  "test/portfolioPnlSummary.ts",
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
  "test/eodScheduler.ts",
  "test/localRuntime.ts",
  "test/backupRestore.ts",
  "test/eodEvidenceAttribution.ts",
  "test/evidenceSummary.ts",
  "test/dualLegComboExitTest.ts",
  "test/e2eCriticalFlowSmokeTest.ts",
  "test/stockFnoAndMultiExpiryCoverage.ts",
  "test/orderFlowDepthAndMtfConfluence.ts",
  "test/multiTimeframeCandles.ts",
  "test/resultLabelVersion.ts",
  "test/shadowExitPolicyVariant.ts",
  "test/decisionGradeResearch.ts",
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
  "test/autoTraderDisposition.ts",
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
  "test/executorLease.ts",
  "test/executorLeaseFirestore.ts",
  "test/executorOwnershipGate.ts",
  "test/livePositionReconciler.ts",
  "test/liveBookWiring.ts",
  "test/liveAuthorityReconciliation.ts",
  "test/liveManagementAuthority.ts",
  "test/liveManagementBehavior.ts",
  "test/liveEntryIntentStore.ts",
  "test/distributedControlState.ts",
  "test/destructiveMatrix.ts",
  "test/serverLiveExecution.ts",
  "test/serverLiveEntryExecutor.ts",
  "test/pendingSquareOffDispatch.ts",
  "test/leaveSafeEmergency.ts",
  "test/s3BrowserRetirement.ts",
  "test/verifiedIdentity.ts",
  "test/authMigration.ts",
  "test/privilegedRouteAuth.ts",
  "test/dataBundleSecrets.ts",
  "test/standardNavigation.ts",
  "test/firestoreIsolationRules.ts",
  "test/firestoreIsolationProof.ts",
  "test/serverCandleProvider.ts",
  "test/serverAssetProvider.ts",
  "test/alpacaStream.ts",
  "test/occOptionParser.ts",
  "test/occExpiryEt.ts",
  "test/alpacaOrderApi.ts",
  "test/alpacaEntryResolution.ts",
  "test/alpacaReconciliation.ts",
  "test/alpacaChainMatrix.ts",
  "test/alpacaEquityShadowLearning.ts",
  "test/alpacaOptionOpenInterest.ts",
  "test/marketSessionDisplay.ts",
  "test/connectionSessionHonesty.ts",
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
  "test/smartMoneyStrategies.ts",
  "test/edgeMeasurement.ts",
  "test/exitPathAndCohort.ts",
  "test/alphaBetaAnalysis.ts",
  "test/crossSectionalResearch.ts",
  "test/crossSectionalPersistence.ts",
  "test/crossSectionalExitNbbo.ts",
  "test/historicalResearch.ts",
  "test/strategyAttributionFixes.ts",
  "test/technicalIndicatorsExpanded.ts",
  "test/strategyCoverage.ts",
  "test/tradeBadges.ts",
  "test/shadowQuoteSourcePropagation.ts",
  "test/sessionWindowAndFrictionGuard.ts",
  "test/equityShadowSpreadGate.ts",
  "test/contractEvaluatorDeltaTargets.ts",
  "test/strategyTimeStopDynamic.ts",
  "test/orbSessionAndOccScanner.ts",
  "test/midPriceSpreadCapture.ts",
  "test/marineDriveBrain.ts",
  "test/marineDriveBrainDiagnostics.ts",
  "test/marineDriveBrainResponsibility.ts",
  "test/marineDriveBrainRoutes.ts",
  "test/marineDriveBrainAllocation.ts",
  "test/brainScreen.tsx",
  "test/pnlSubviews.tsx",
  "test/learningStatusSignals.ts",
  "test/learningEpoch.ts",
  "test/evidenceLegacySchemaMigration.ts",
  "test/marineDriveLitePolicy.ts",
  "test/marineDriveLiteComparison.ts",
  "test/marineDriveLiteBook.ts",
  "test/marineDriveLiteStore.ts",
  "test/learningValidationInvariants.ts",
  "test/learningSyncHealth.ts",
  "test/manualTradingIndependence.ts",
  "test/marineDriveSelectionLedger.ts",
  "test/marineDriveSelectionStore.ts",
  "test/shadowBookPanel.tsx"
];
const root = mkdtempSync(path.join(tmpdir(), 'marinedrive-tests-'));
const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
let passed = 0;
const failedSuites = [];

// Bounded-concurrency execution. Every suite already runs in its OWN process with
// an isolated data dir, and the few that start a server bind an EPHEMERAL port
// (listen(0)), so suites are independent. Serial execution (~7 min / 266 suites)
// was dominated by per-suite `tsx` startup, not the tests themselves. Set
// MARINEDRIVE_TEST_CONCURRENCY=1 to restore the previous live, one-at-a-time TAP
// stream (useful when debugging a single suite).
const requested = Number(process.env.MARINEDRIVE_TEST_CONCURRENCY);
const concurrency = Math.max(1, Math.min(
  Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : Math.max(1, Math.min(4, cpus().length - 1)),
  8
));
const capture = concurrency > 1;

function runSuite(suite) {
  return new Promise((resolve) => {
    const dataDir = path.join(root, path.basename(suite, '.ts'));
    mkdirSync(dataDir, { recursive: true });
    const child = spawn(tsxBin, [suite], {
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      env: { ...process.env, GOLDENGATE_DATA_DIR: dataDir, MARINEDRIVE_DATA_DIR: dataDir, MARINEDRIVE_LEARNING_EPOCH_MS: '0' }
    });
    let out = '';
    if (capture) {
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
    }
    child.on('error', (err) => resolve({ suite, code: 1, out: `${out}\nspawn error: ${err.message}` }));
    child.on('close', (code) => resolve({ suite, code: code ?? 1, out }));
  });
}

const runStartedAt = Date.now();
try {
  if (capture) {
    console.log(`Running ${suites.length} suites with concurrency ${concurrency} (${cpus().length} CPUs)…`);
    let next = 0;
    const worker = async () => {
      while (true) {
        const i = next++;
        if (i >= suites.length) return;
        const suite = suites[i];
        const t0 = Date.now();
        const r = await runSuite(suite);
        const secs = ((Date.now() - t0) / 1000).toFixed(1);
        if (r.code === 0) {
          passed++;
          console.log(`ok   ${suite} (${secs}s)`);
        } else {
          // TEST-002: never break on the first failure — record it and keep going
          // so the summary reflects the whole suite.
          failedSuites.push(suite);
          process.exitCode = 1;
          console.error(`FAIL ${suite} (${secs}s)\n${r.out}`);
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } else {
    for (const suite of suites) {
      const r = await runSuite(suite);
      if (r.code !== 0) {
        failedSuites.push(suite);
        process.exitCode = 1;
        console.error(`FAILED: ${suite}`);
      } else {
        passed++;
      }
    }
  }
  const notRun = suites.length - passed - failedSuites.length;
  const totalSecs = ((Date.now() - runStartedAt) / 1000).toFixed(0);
  console.log(`Suite summary: ${passed}/${suites.length} passed; ${failedSuites.length} failed; ${notRun} not run. (${totalSecs}s, concurrency ${concurrency})`);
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
