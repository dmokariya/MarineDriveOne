import type { EmpiricalTradeOutcome } from './probabilityCalibrator';
import { isTrustedLearningOutcome } from './shadowEvidence';
import { shadowLifecycleTracker } from './shadowLifecycleTracker';
import type { ReconciliationReport } from './brokerReconciliation';

export type ReadinessStatus = 'VERIFIED' | 'PARTIAL' | 'BLOCKED' | 'UNCHECKED';
export type ReadinessOwner = 'ENGINEERING' | 'PREVIEW' | 'USER' | 'SHARED';

export interface ReadinessNode {
  id: string;
  title: string;
  status: ReadinessStatus;
  owner: ReadinessOwner;
  evidence: string;
  action: string;
  verification: string;
  blocksLive?: boolean;
  children?: ReadinessNode[];
}

export interface ReadinessRuntimeEvidence {
  serverHealthy: boolean | null;
  instrumentCount: number | null;
  riskStateAvailable: boolean;
  killSwitchActive: boolean | null;
  regressionErrorCount: number | null;
  isZerodhaConnected: boolean;
  quoteSource: string;
  lastQuoteSyncTime: string;
  quotesCount: number;
  priceErrorCount: number;
  quotaErrorCount: number;
  shadowOrderCount: number;
  rejectedTradeCount: number;
  exportFileCount: number;
  firestoreDurability: string;
  firestoreContinuity: string;
  reconciliationReport: ReconciliationReport | null;
  empiricalOutcomes: EmpiricalTradeOutcome[];
}

const leaf = (
  id: string,
  title: string,
  status: ReadinessStatus,
  owner: ReadinessOwner,
  evidence: string,
  action: string,
  verification: string,
  blocksLive = false
): ReadinessNode => ({ id, title, status, owner, evidence, action, verification, blocksLive });

export function rollupReadinessStatus(children: ReadinessNode[]): ReadinessStatus {
  if (children.some((item) => item.status === 'BLOCKED' && item.blocksLive)) return 'BLOCKED';
  if (children.some((item) => item.status === 'BLOCKED' || item.status === 'PARTIAL')) return 'PARTIAL';
  if (children.some((item) => item.status === 'UNCHECKED')) return 'UNCHECKED';
  return 'VERIFIED';
}

const branch = (id: string, title: string, owner: ReadinessOwner, children: ReadinessNode[]): ReadinessNode => ({
  id,
  title,
  owner,
  status: rollupReadinessStatus(children),
  evidence: `${children.filter((item) => item.status === 'VERIFIED').length}/${children.length} checks verified`,
  action: 'Open this branch and resolve red items before amber items.',
  verification: 'Each child contains its own evidence requirement.',
  children
});

export function buildReadinessTree(input: ReadinessRuntimeEvidence): ReadinessNode[] {
  const trustedAutoOutcomes = input.empiricalOutcomes.filter((outcome) => (
    outcome.origin === 'AUTO' && isTrustedLearningOutcome(outcome)
  ));
  const closedShadowOutcomes = input.empiricalOutcomes.filter((outcome) => outcome.tradingMode === 'SHADOW');
  const lifecycleSummary = shadowLifecycleTracker.evaluateSummary(
    [],
    input.empiricalOutcomes,
    input.rejectedTradeCount,
    input.shadowOrderCount
  );
  const funnel = lifecycleSummary.funnel;
  const sampleStatus: ReadinessStatus = trustedAutoOutcomes.length >= 100
    ? 'VERIFIED'
    : trustedAutoOutcomes.length >= 30
      ? 'PARTIAL'
      : 'BLOCKED';

  const reconciliationStatus: ReadinessStatus = !input.isZerodhaConnected
    ? 'UNCHECKED'
    : input.reconciliationReport?.tradingAllowed
      ? 'VERIFIED'
      : input.reconciliationReport
        ? 'BLOCKED'
        : 'PARTIAL';

  const firestoreDurabilityStatus: ReadinessStatus = input.firestoreDurability === 'PASSED'
    ? 'VERIFIED'
    : input.firestoreDurability === 'FAILED'
      ? 'BLOCKED'
      : 'UNCHECKED';
  const firestoreContinuityStatus: ReadinessStatus = input.firestoreContinuity === 'PREVIOUS_SESSION_VERIFIED'
    ? 'VERIFIED'
    : input.firestoreContinuity === 'FAILED'
      ? 'BLOCKED'
      : input.firestoreContinuity === 'BASELINE_CREATED'
        ? 'PARTIAL'
        : 'UNCHECKED';

  const codeQuality = branch('code', 'Code Quality & Automated Verification', 'ENGINEERING', [
    leaf(
      'ci-config', 'Quality CI workflow configured', 'VERIFIED', 'ENGINEERING',
      'GitHub workflow runs Node 22, typecheck, tests and production build.',
      'Keep all three gates mandatory.', '.github/workflows/quality.yml'
    ),
    leaf(
      'test-exit', 'Complete test command exits cleanly', 'VERIFIED', 'ENGINEERING',
      'Instrument-master maintenance timer is non-blocking; the complete suite can terminate normally.',
      'Keep background maintenance timers unref\'d in test/CLI processes.', 'npm test must finish with exit code 0.'
    ),
    leaf(
      'large-files', 'Files remain within maintainable size', 'PARTIAL', 'ENGINEERING',
      'Four source files exceed 1,000 lines; the largest is src/types.ts.',
      'Split only when touching those subsystems; do not perform a risky rewrite.', 'Re-run the source line-count inventory.'
    ),
    leaf(
      'latest-ci', 'Latest pushed commit quality run', 'UNCHECKED', 'PREVIEW',
      'The browser runtime cannot read private GitHub Actions status.',
      'Confirm the latest main-branch workflow is green.', 'Open GitHub Actions → GoldenGate Quality'
    )
  ]);

  const marketData = branch('market-data', 'Market Data, Instruments & Quote Integrity', 'SHARED', [
    leaf(
      'server-health', 'Full-stack server health',
      input.serverHealthy === true ? 'VERIFIED' : input.serverHealthy === false ? 'BLOCKED' : 'UNCHECKED',
      'PREVIEW',
      input.serverHealthy === true ? '/api/health returned healthy.' : 'No successful runtime health response recorded.',
      'Deploy/restart Cloud Run if the health route is unavailable.', 'GET /api/health returns status=ok.', true
    ),
    leaf(
      'kite-auth', 'Zerodha session connected', input.isZerodhaConnected ? 'VERIFIED' : 'BLOCKED', 'USER',
      input.isZerodhaConnected ? 'The current browser session reports Kite connected.' : 'No authenticated Kite session is active.',
      'Complete the daily Zerodha login and token exchange.', 'Run the Kite connection health check.', true
    ),
    leaf(
      'live-feed', 'Verified live quote source',
      input.quoteSource === 'ZERODHA_KITE_LIVE' ? 'VERIFIED' : 'BLOCKED',
      input.isZerodhaConnected ? 'ENGINEERING' : 'USER',
      `${input.quoteSource || 'UNKNOWN'} · ${input.quotesCount} quote records · last sync ${input.lastQuoteSyncTime || 'never'}.`,
      'Reconnect or diagnose token, instrument mapping, WebSocket and HTTP fallback.',
      'Quote source must equal ZERODHA_KITE_LIVE.', true
    ),
    leaf(
      'instrument-master', 'Official instrument master loaded',
      (input.instrumentCount || 0) > 0 ? 'VERIFIED' : input.instrumentCount === 0 ? 'BLOCKED' : 'UNCHECKED',
      'PREVIEW',
      input.instrumentCount === null ? 'Instrument endpoint has not been checked.' : `${input.instrumentCount} instruments indexed.`,
      'Refresh the Zerodha instrument master in the deployed environment.',
      '/api/zerodha/instruments-status count must be greater than zero.', true
    ),
    leaf(
      'price-errors', 'Price-feed errors controlled', input.priceErrorCount === 0 ? 'VERIFIED' : 'PARTIAL', 'ENGINEERING',
      `${input.priceErrorCount} price-feed errors are currently recorded.`,
      'Resolve recurring token, stale quote or unavailable LTP patterns; retain historical evidence.',
      'Refresh Price Errors and confirm no new recurring high-impact events.'
    )
  ]);

  const funnelStatus: ReadinessStatus = funnel.calibrationEligible > 0
    ? 'VERIFIED'
    : funnel.closed > 0
      ? 'PARTIAL'
      : 'UNCHECKED';

  const nonZeroExclusions = Object.entries(funnel.exclusionBreakdown)
    .filter(([_, count]) => count > 0)
    .map(([reason, count]) => `${count} ${reason}`)
    .join(', ');

  const learning = branch('learning', 'Shadow Execution, Evidence & Learning', 'ENGINEERING', [
    leaf(
      'learning-funnel', '7-Stage Learning Health Funnel', funnelStatus, 'ENGINEERING',
      `${funnel.observed} observed → ${funnel.executed} executed → ${funnel.open} open → ${funnel.closed} closed → ${funnel.verified} verified → ${funnel.calibrationEligible} eligible (${funnel.excluded} excluded${nonZeroExclusions ? `: ${nonZeroExclusions}` : ''}).`,
      'Let Shadow explore freely across market regimes to populate all 7 funnel stages.',
      'Funnel accounting must satisfy: executed <= observed, open + closed <= executed, verified <= closed, eligible <= verified, and excluded + eligible == closed.', true
    ),
    leaf(
      'shadow-execution', 'Shadow orders are being generated', input.shadowOrderCount > 0 ? 'VERIFIED' : 'UNCHECKED', 'USER',
      `${input.shadowOrderCount} Shadow orders are available in the current durable log.`,
      'Run full-auto Shadow during real market hours with verified quotes.', 'Shadow order count increases without Live capital.'
    ),
    leaf(
      'shadow-closure', 'Shadow outcomes close through full lifecycle',
      closedShadowOutcomes.length > 0 ? 'VERIFIED' : 'BLOCKED', 'ENGINEERING',
      `${closedShadowOutcomes.length} closed Shadow outcomes stored (${lifecycleSummary.verifiedClosedCount} verified).`,
      'Ensure entry, monitoring and exit produce one idempotent closed outcome.',
      'A Shadow order must become a closed empirical outcome.', true
    ),
    leaf(
      'trusted-auto', 'Verified AUTO evidence reaches calibration', trustedAutoOutcomes.length > 0 ? 'VERIFIED' : 'BLOCKED', 'ENGINEERING',
      `${trustedAutoOutcomes.length} broker-quote-verified AUTO outcomes are calibration eligible.`,
      'Trace origin, entry/exit proof and evidence filtering for excluded outcomes.',
      'Trusted AUTO outcome count must increase after closed market-hour Shadow trades.', true
    ),
    leaf(
      'sample-maturity', 'Empirical sample is mature', sampleStatus, 'SHARED',
      `${trustedAutoOutcomes.length}/100 trusted AUTO outcomes; 30 is preliminary and 100 is the validation threshold.`,
      'Continue Shadow collection across multiple regimes; do not optimize recent P&L.',
      'Wilson/Bayesian validation must pass with representative evidence.', true
    ),
    leaf(
      'rejected-tracking', 'Rejected opportunities remain observable', input.rejectedTradeCount > 0 ? 'VERIFIED' : 'UNCHECKED', 'ENGINEERING',
      `${input.rejectedTradeCount} rejected opportunities are logged.`,
      'Keep rejection reasons and counterfactual follow-up enabled.', 'Rejected records contain reason, quote evidence and later outcome.'
    )
  ]);

  const executionRisk = branch('risk', 'Execution, Reconciliation & Risk Controls', 'SHARED', [
    leaf(
      'risk-service', 'Server risk state available', input.riskStateAvailable ? 'VERIFIED' : 'BLOCKED', 'PREVIEW',
      input.riskStateAvailable ? 'Risk-state endpoint responded.' : 'Risk-state endpoint unavailable.',
      'Restore the deployed risk-state route before any Live use.', 'GET /api/server/risk-state succeeds.', true
    ),
    leaf(
      'kill-switch', 'Live routing is not emergency-locked',
      input.killSwitchActive === false ? 'VERIFIED' : input.killSwitchActive === true ? 'BLOCKED' : 'UNCHECKED',
      'USER',
      input.killSwitchActive === true
        ? 'Server kill switch is active.'
        : input.killSwitchActive === false
          ? 'Server kill switch is disengaged.'
          : 'Kill-switch state was not returned.',
      'Keep active while intentionally locked; disengage only after readiness checks pass.',
      'Check server and UI kill-switch states before Live activation.', true
    ),
    leaf(
      'reconciliation', 'Broker reconciliation is clean', reconciliationStatus, 'SHARED',
      input.reconciliationReport?.summary || 'No current broker reconciliation report.',
      'Resolve orphan, phantom, quantity or fill discrepancies directly against Kite.',
      'Reconciliation report must set tradingAllowed=true.', true
    ),
    leaf(
      'execution-realism', 'Execution realism and fail-closed gates', 'VERIFIED', 'ENGINEERING',
      'Focused tests cover missing depth/OI/volume, real bid/ask fills, slippage, costs and lot sizing.',
      'Keep these tests mandatory; do not reintroduce synthetic executable fallbacks.',
      'executionReliability and options/sizing tests pass.'
    ),
    leaf(
      'controlled-pilot', 'Controlled Live pilot completed', 'UNCHECKED', 'USER',
      'No human confirmation of a minimum-size supervised Live pilot is stored.',
      'Only after Shadow maturity, execute a minimum-size supervised pilot and reconcile it.',
      'Verify broker fills, costs, exits and evidence against Kite tradebook.', true
    )
  ]);

  const persistence = branch('persistence', 'Persistence, Regression Evidence & Recovery', 'SHARED', [
    leaf(
      'firestore-session', 'Firestore write/read/delete durability', firestoreDurabilityStatus, 'SHARED',
      `Session durability status: ${input.firestoreDurability || 'UNKNOWN'}.`,
      'Sign in with Google or enable Anonymous Auth to verify cloud durability. Local SQLite store remains fully durable.',
      'A browser session records PASSED or uses Google Sign-In.', true
    ),
    leaf(
      'firestore-continuity', 'Cross-session Firestore continuity', firestoreContinuityStatus, 'SHARED',
      `Continuity status: ${input.firestoreContinuity || 'UNKNOWN'}.`,
      'Create a baseline, restart/redeploy, then verify the previous checkpoint with Google Auth or local SQLite.',
      'Status must become PREVIOUS_SESSION_VERIFIED.', true
    ),
    leaf(
      'regression-ledger', 'Central regression ledger reachable',
      input.regressionErrorCount === null ? 'UNCHECKED' : input.regressionErrorCount === 0 ? 'VERIFIED' : 'PARTIAL',
      'ENGINEERING',
      input.regressionErrorCount === null ? 'Regression endpoint unavailable or unchecked.' : `${input.regressionErrorCount} regression records returned.`,
      'Resolve current errors but retain historical records for audit.', 'Refresh the ledger and inspect each unresolved error.'
    ),
    leaf(
      'quota-outbox', 'Free-tier quota and offline recovery', input.quotaErrorCount === 0 ? 'VERIFIED' : 'PARTIAL', 'PREVIEW',
      `${input.quotaErrorCount} quota/offline events are recorded.`,
      'Confirm buffered writes replay successfully after connectivity returns.', 'Outbox drains and durable readback succeeds.'
    ),
    leaf(
      'exportability', 'Evidence export bundle available', input.exportFileCount > 0 ? 'VERIFIED' : 'PARTIAL', 'ENGINEERING',
      `${input.exportFileCount} backend evidence files are reported.`,
      'Ensure every material log remains included in Download All.', 'Export and inspect the bundle after a Shadow session.'
    )
  ]);

  const deployment = branch('deployment', 'Cloud Run, Secrets & External Configuration', 'PREVIEW', [
    leaf(
      'cloud-run', 'Cloud Run serves full-stack production build', input.serverHealthy ? 'VERIFIED' : 'UNCHECKED', 'PREVIEW',
      input.serverHealthy ? 'The deployed health endpoint answered in this session.' : 'Deployment health is not verified.',
      'Deploy the tested commit and check logs/startup health.', 'Health route and application shell both load.'
    ),
    leaf(
      'env-vars', 'Required environment variables configured', 'UNCHECKED', 'PREVIEW',
      'Private environment values cannot be inspected safely from the browser tree.',
      'Verify terminal auth, Firebase, risk secret and broker/static-egress configuration in Cloud Run.',
      'preview environment confirms names exist without exposing values.', true
    ),
    leaf(
      'static-ip', 'Zerodha static egress requirement satisfied', 'UNCHECKED', 'USER',
      'Repository support exists, but the actual registered IPv4 cannot be proven locally.',
      'Confirm the Cloud Run egress IP registered with Zerodha before Live trading.',
      'Compare /api/server/egress-ip with the Zerodha developer console.', true
    ),
    leaf(
      'production-smoke', 'Post-deploy smoke test completed', 'UNCHECKED', 'PREVIEW',
      'No current-environment smoke-test confirmation is stored.',
      'Check login, quotes, Firestore, Shadow order, closure and restart recovery after deployment.',
      'Record a timestamped pass against the deployed revision.', true
    )
  ]);

  const liveReadinessChildren = [
    leaf(
      'live-data-ready', 'Live data path ready', marketData.status === 'VERIFIED' ? 'VERIFIED' : 'BLOCKED', 'SHARED',
      marketData.evidence, 'Resolve every blocking market-data child.', 'Market Data branch is green.', true
    ),
    leaf(
      'live-learning-ready', 'Shadow evidence mature', sampleStatus === 'VERIFIED' ? 'VERIFIED' : 'BLOCKED', 'SHARED',
      `${trustedAutoOutcomes.length} trusted AUTO outcomes.`,
      'Continue verified Shadow learning to the validation threshold.', 'Evidence maturity branch is green.', true
    ),
    leaf(
      'live-risk-ready', 'Risk and reconciliation ready', executionRisk.status === 'VERIFIED' ? 'VERIFIED' : 'BLOCKED', 'SHARED',
      executionRisk.evidence, 'Resolve risk/reconciliation children and complete the pilot.', 'Execution & Risk branch is green.', true
    ),
    leaf(
      'live-deploy-ready', 'Deployment verified', deployment.status === 'VERIFIED' ? 'VERIFIED' : 'BLOCKED', 'PREVIEW',
      deployment.evidence, 'Complete Cloud Run, secrets, static IP and smoke-test actions.', 'Deployment branch is green.', true
    )
  ];
  const liveReadiness = branch('live', 'Full Live Autotrading Decision', 'SHARED', liveReadinessChildren);

  return [codeQuality, marketData, learning, executionRisk, persistence, deployment, liveReadiness];
}

export function flattenReadinessTree(nodes: ReadinessNode[]): ReadinessNode[] {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenReadinessTree(node.children) : [])]);
}
