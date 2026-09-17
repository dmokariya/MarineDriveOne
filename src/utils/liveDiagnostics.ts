// src/utils/liveDiagnostics.ts
// Single read-only live/diagnostic model for the VERIFY LIVE SESSION surface
// (US/Alpaca-adapted). Pure: given already-gathered inputs it produces sections + one
// final result. It NEVER mutates evidence or places orders.

import type { TradeOrder } from '../types.js';
import type { QuantTradeRecord } from './quantMemory.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { etDateKey } from './etClock.js';
import { checkEvidenceIntegrity, verifyExitClosures } from './evidenceIntegrityCheck.js';
import { countStrategyAndExecutionObservations } from './strategyObservations.js';

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN';
export type LiveReadinessResult = 'READY' | 'DEGRADED' | 'NOT_READY' | 'ALPACA_LOGIN_REQUIRED';

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DiagnosticSection {
  id: string;
  title: string;
  status: CheckStatus;
  checks: DiagnosticCheck[];
}

export interface LiveDiagnosticsReport {
  result: LiveReadinessResult;
  sections: DiagnosticSection[];
  generatedAtMs: number;
}

export interface LiveDiagnosticsInput {
  journal: readonly QuantTradeRecord[];
  outcomes: readonly EmpiricalTradeOutcome[];
  orders: readonly TradeOrder[];
  openPositions: readonly { orderId?: string; symbol?: string; status?: string }[];
  server: {
    serverStorageMode?: string;
    durabilityAtRisk?: boolean;
    workingStoreOk?: boolean;
    permanentStoreStatus?: string;
  } | null;
  firestore: { status: string; pendingWrites: number; lastSyncMs: number; lastError: string | null };
  alpaca: { connected: boolean; quoteSource: string; quoteCount: number };
  risk: { killSwitchActive: boolean | null; riskStateAvailable: boolean };
  reconciliation: { tradingAllowed: boolean | null; reportPresent: boolean };
  nowMs?: number;
}

const worst = (statuses: CheckStatus[]): CheckStatus => {
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('WARN')) return 'WARN';
  if (statuses.includes('UNKNOWN')) return 'UNKNOWN';
  return 'PASS';
};

export function buildLiveDiagnostics(input: LiveDiagnosticsInput): LiveDiagnosticsReport {
  const nowMs = input.nowMs ?? Date.now();
  const sessionDate = etDateKey(nowMs);

  // ---- Persistence ----
  const serverMode = input.server?.serverStorageMode ?? 'UNKNOWN';
  const durabilityAtRisk = input.server?.durabilityAtRisk ?? true;
  const persistenceChecks: DiagnosticCheck[] = [
    {
      id: 'server-storage-mode',
      label: 'Server storage mode',
      status: serverMode === 'PERSISTENT_VOLUME_CONFIGURED' ? 'PASS' : serverMode === 'EPHEMERAL_SERVER_STORAGE' ? 'WARN' : 'UNKNOWN',
      detail: serverMode === 'PERSISTENT_VOLUME_CONFIGURED'
        ? 'MARINEDRIVE_DATA_DIR configured (mounted volume assumed)'
        : serverMode === 'EPHEMERAL_SERVER_STORAGE'
          ? 'EPHEMERAL_SERVER_STORAGE — server working copy will not survive instance replacement'
          : 'Server persistence mode unknown'
    },
    {
      id: 'durability-at-risk',
      label: 'Durability at risk',
      status: durabilityAtRisk ? 'WARN' : 'PASS',
      detail: durabilityAtRisk ? 'durabilityAtRisk=true (permanent durability depends on the client Firestore archive)' : 'durabilityAtRisk=false'
    },
    {
      id: 'firestore-status',
      label: 'Firestore status',
      status: input.firestore.status === 'HEALTHY' ? 'PASS' : input.firestore.status === 'DEGRADED' ? 'FAIL' : 'WARN',
      detail: `status=${input.firestore.status} · pending=${input.firestore.pendingWrites} · lastSync=${input.firestore.lastSyncMs ? new Date(input.firestore.lastSyncMs).toLocaleTimeString() : 'never'}${input.firestore.lastError ? ` · error=${input.firestore.lastError}` : ''}`
    },
    {
      id: 'permanent-store',
      label: 'Permanent archive verifiability',
      status: 'WARN',
      detail: `server reports permanentStoreStatus=${input.server?.permanentStoreStatus ?? 'UNKNOWN'} (server has no Firestore admin; permanent durability is client-verified)`
    }
  ];

  // ---- Data integrity ----
  const integrity = checkEvidenceIntegrity({
    journal: input.journal,
    outcomes: input.outcomes,
    orders: input.orders,
    openPositions: input.openPositions
  });
  const integrityChecks: DiagnosticCheck[] = [
    {
      id: 'integrity-overall',
      label: 'Orders ↔ Journal ↔ Evidence',
      status: integrity.ok ? 'PASS' : 'FAIL',
      detail: integrity.ok ? 'no orphan exits, duplicates or closed-but-open positions detected' : `${integrity.issues.length} integrity issue(s)`
    },
    ...integrity.issues.slice(0, 8).map((issue, i) => ({
      id: `integrity-${i}`,
      label: issue.code,
      status: 'FAIL' as CheckStatus,
      detail: issue.detail
    }))
  ];

  // ---- Learning accounting ----
  const counts = countStrategyAndExecutionObservations(input.outcomes);
  const sessionOutcomes = input.outcomes.filter((o) => Number.isFinite(Number(o.timestampMs)) && etDateKey(Number(o.timestampMs)) === sessionDate);
  const learningChecks: DiagnosticCheck[] = [
    {
      id: 'strategy-vs-execution',
      label: 'Strategy vs execution observations',
      status: counts.strategyObservationCount <= counts.executionObservationCount ? 'PASS' : 'FAIL',
      detail: `strategy N=${counts.strategyObservationCount} · execution N=${counts.executionObservationCount}`
    },
    {
      id: 'session-vs-cumulative',
      label: 'Session vs cumulative evidence',
      status: 'PASS',
      detail: `session (${sessionDate}) N=${sessionOutcomes.length} · cumulative N=${input.outcomes.length}`
    }
  ];

  // ---- Post-exit verification (recent exits) ----
  const exitVerifications = verifyExitClosures(
    { journal: input.journal, outcomes: input.outcomes, orders: input.orders },
    { limit: 5, sinceMs: nowMs - 48 * 3600 * 1000 }
  );
  const postExitChecks: DiagnosticCheck[] = exitVerifications.length === 0
    ? [{ id: 'post-exit-none', label: 'Recent exits', status: 'UNKNOWN' as CheckStatus, detail: 'no EXITED order in the last 48h to verify' }]
    : exitVerifications.map((v) => ({
        id: `post-exit-${v.orderId || v.symbol}`,
        label: `${v.symbol || v.orderId}`,
        status: (v.status === 'PASS' ? 'PASS' : 'FAIL') as CheckStatus,
        detail: v.detail
      }));

  const sections: DiagnosticSection[] = [
    { id: 'persistence', title: 'Persistence & Durability', status: worst(persistenceChecks.map((c) => c.status)), checks: persistenceChecks },
    { id: 'integrity', title: 'Data Integrity', status: worst(integrityChecks.map((c) => c.status)), checks: integrityChecks },
    { id: 'learning', title: 'Learning Accounting', status: worst(learningChecks.map((c) => c.status)), checks: learningChecks },
    { id: 'post-exit', title: 'Post-Exit Verification', status: worst(postExitChecks.map((c) => c.status)), checks: postExitChecks }
  ];

  // ---- Final result ----
  const postExitFail = exitVerifications.some((v) => v.status === 'FAIL');
  let result: LiveReadinessResult;
  if (!input.alpaca.connected) {
    result = 'ALPACA_LOGIN_REQUIRED';
  } else if (
    input.risk.killSwitchActive === true ||
    input.reconciliation.tradingAllowed === false ||
    !integrity.ok ||
    postExitFail
  ) {
    result = 'NOT_READY';
  } else if (
    durabilityAtRisk ||
    input.firestore.pendingWrites > 0 ||
    input.firestore.status === 'DEGRADED' ||
    input.reconciliation.tradingAllowed !== true
  ) {
    result = 'DEGRADED';
  } else {
    result = 'READY';
  }

  return { result, sections, generatedAtMs: nowMs };
}
