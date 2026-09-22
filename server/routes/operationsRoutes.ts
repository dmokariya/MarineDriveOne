// server/routes/operationsRoutes.ts
// ONE authoritative operational read-out for the operator console. Read-only,
// secret-free, and honest: every non-green state carries a reason and whether
// recovery is automatic or needs the operator.

import type { Express, RequestHandler } from 'express';
import { AlpacaServerAdapter, getAlpacaServerAdapter } from '../adapters/alpacaAdapter.js';
import { getAutoTraderStatus, AUTOTRADER_STALL_THRESHOLD_MS } from '../autoTraderState.js';
import { getAlertPipelineStatus } from '../alertPipeline.js';
import { getPersistenceHealthSnapshot } from '../persistenceHealth.js';
import { getLiveArm } from '../liveArmStore.js';
import { getMarketSessionET } from '../utils/usMarketSession.js';
import { getServerBuildIdentity } from '../../src/buildIdentity.js';
import { AlpacaStreamHub } from '../utils/alpacaStream.js';
import { getShadowOrderRejectionCount } from '../orderPlacementGuard.js';
import { getLiveExitMonitorStatus } from '../liveExitMonitor.js';
import { getLearningSchedulerStatus } from '../learningScheduler.js';
import { sessionGuardian, summarizeReport } from '../sessionGuardian.js';
import { getTelemetryHealth } from '../telemetry.js';

export type OpsLevel = 'OK' | 'WARN' | 'FAIL' | 'UNKNOWN';

export interface OpsLine {
  key: string;
  label: string;
  value: string;
  level: OpsLevel;
  reason?: string;
  recovery?: 'AUTOMATIC' | 'OPERATOR' | 'NONE';
}

const getAdapter = (): AlpacaServerAdapter => getAlpacaServerAdapter();

/** Honest learning-liveness derivation. Never claims ACTIVE without evidence. */
function deriveLearning(): OpsLine {
  let outcomesCount = 0;
  let lastOutcomeAtMs: number | null = null;
  let durabilityAtRisk = true;
  try {
    const h = getPersistenceHealthSnapshot();
    outcomesCount = h.outcomesCount;
    lastOutcomeAtMs = h.lastOutcomeAtMs;
    durabilityAtRisk = h.durabilityAtRisk;
  } catch {
    return { key: 'learning', label: 'LEARNING', value: 'DEGRADED', level: 'WARN', reason: 'Learning/persistence store unreadable.', recovery: 'OPERATOR' };
  }
  if (!getAdapter().hasCredentials()) {
    return { key: 'learning', label: 'LEARNING', value: 'WAITING', level: 'WARN', reason: 'Alpaca credentials not configured — no trusted outcomes can be produced.', recovery: 'OPERATOR' };
  }
  if (outcomesCount === 0) {
    return { key: 'learning', label: 'LEARNING', value: 'WAITING', level: 'UNKNOWN', reason: 'No verified outcomes recorded yet.', recovery: 'NONE' };
  }
  if (durabilityAtRisk) {
    return { key: 'learning', label: 'LEARNING', value: 'DEGRADED', level: 'WARN', reason: 'Evidence store is on ephemeral storage; learning will not survive a restart.', recovery: 'OPERATOR' };
  }
  const ageHours = lastOutcomeAtMs ? (Date.now() - lastOutcomeAtMs) / 3_600_000 : null;
  if (ageHours !== null && ageHours > 48) {
    return { key: 'learning', label: 'LEARNING', value: 'WAITING', level: 'WARN', reason: `Last verified outcome was ${Math.round(ageHours)}h ago.`, recovery: 'NONE' };
  }
  return { key: 'learning', label: 'LEARNING', value: 'ACTIVE', level: 'OK', reason: `${outcomesCount} verified outcome(s) retained.`, recovery: 'NONE' };
}

export function buildOperationsStatus(streamHub?: AlpacaStreamHub): { generatedAtMs: number; buildSha: string; overall: OpsLevel; lines: OpsLine[] } {
  const lines: OpsLine[] = [];
  const auto = getAutoTraderStatus();
  const alerts = getAlertPipelineStatus();
  const arm = getLiveArm();
  let session: { status: string; reason: string } = { status: 'UNKNOWN', reason: 'clock unavailable' };
  try {
    const s = getMarketSessionET();
    session = { status: s.status, reason: s.reason };
  } catch {
    /* keep UNKNOWN */
  }

  // AutoTrader (authoritative server view, not the browser's local opinion).
  if (!auto.desiredRunning) {
    lines.push({ key: 'autotrader', label: 'AUTOTRADER', value: 'STOPPED', level: 'UNKNOWN', reason: 'Desired state is STOPPED.', recovery: 'NONE' });
  } else if (auto.actual === 'RUNNING') {
    const ageS = auto.heartbeatAgeMs === null ? null : Math.round(auto.heartbeatAgeMs / 1000);
    lines.push({ key: 'autotrader', label: 'AUTOTRADER', value: 'RUNNING', level: 'OK', reason: ageS === null ? 'Cycles reporting.' : `Last cycle ${ageS}s ago.`, recovery: 'NONE' });
  } else if (auto.actual === 'STALLED') {
    lines.push({
      key: 'autotrader',
      label: 'AUTOTRADER',
      value: 'STALLED',
      level: 'FAIL',
      reason: auto.stallReason || `No cycle within ${Math.round(AUTOTRADER_STALL_THRESHOLD_MS / 1000)}s.`,
      recovery: 'OPERATOR'
    });
  } else {
    lines.push({
      key: 'autotrader',
      label: 'AUTOTRADER',
      value: auto.actual,
      level: 'WARN',
      reason: auto.stallReason || 'Waiting for an executor to report cycles.',
      recovery: auto.recoveryState === 'AWAITING_EXECUTOR' ? 'AUTOMATIC' : 'OPERATOR'
    });
  }

  // Alpaca connection.
  if (!getAdapter().hasCredentials()) {
    lines.push({ key: 'alpaca', label: 'ALPACA CONNECTED', value: 'NOT CONFIGURED', level: 'FAIL', reason: 'Server-side API key/secret missing.', recovery: 'OPERATOR' });
  } else {
    const mode = arm.armed && !getAdapter().isPaper ? 'LIVE ARMED' : getAdapter().isPaper ? 'PAPER' : 'LIVE (disarmed)';
    lines.push({
      key: 'alpaca',
      label: 'ALPACA CONNECTED',
      value: mode,
      level: arm.armed && !getAdapter().isPaper ? 'WARN' : 'OK',
      reason: `Bound to ${getAdapter().baseUrl}.`,
      recovery: 'NONE'
    });
  }

  // Feed age from executor heartbeat (fallback to stream hub if available)
  const feedAgeMs = auto.feedAgeMs ?? (streamHub?.getStatusSnapshot().lastDataAgeMs ?? null);
  lines.push({
    key: 'feed',
    label: 'FEED AGE',
    value: feedAgeMs === null ? 'UNKNOWN' : `${Math.round(feedAgeMs / 1000)}s`,
    level: feedAgeMs === null ? 'UNKNOWN' : feedAgeMs < 5000 ? 'OK' : 'WARN',
    reason: feedAgeMs === null ? 'No feed age reported by executor or stream hub.' : 'Reported by AutoTrader executor heartbeat or stream hub.',
    recovery: 'NONE'
  });

  lines.push({
    key: 'market',
    label: 'MARKET',
    value: session.status,
    level: session.status === 'OPEN' ? 'OK' : 'UNKNOWN',
    reason: session.reason,
    recovery: 'NONE'
  });

  const entitlements = (() => {
    try {
      return getAdapter().feedTier;
    } catch {
      return 'UNKNOWN';
    }
  })();
  lines.push({
    key: 'entitlement',
    label: 'DATA ENTITLEMENT',
    value: entitlements,
    level: 'OK',
    reason: `Feed ${getAdapter().dataFeed}; OPRA entitlement probed on the diagnostics endpoint.`,
    recovery: 'NONE'
  });

  lines.push(deriveLearning());

  lines.push({
    key: 'positions',
    label: 'POSITIONS',
    value: auto.positions === null ? 'UNKNOWN' : String(auto.positions),
    level: 'UNKNOWN',
    reason: 'Reported by the executor heartbeat.',
    recovery: 'NONE'
  });
  lines.push({
    key: 'pendingOrders',
    label: 'PENDING ORDERS',
    value: auto.pendingOrders === null ? 'UNKNOWN' : String(auto.pendingOrders),
    level: auto.pendingOrders && auto.pendingOrders > 0 ? 'WARN' : 'OK',
    reason: 'Reported by the executor heartbeat.',
    recovery: 'NONE'
  });

  lines.push(
    auto.reconciliationClean === null
      ? { key: 'reconciliation', label: 'RECONCILIATION', value: 'UNKNOWN', level: 'UNKNOWN', reason: 'Executor has not reported reconciliation yet.', recovery: 'NONE' }
      : auto.reconciliationClean
        ? { key: 'reconciliation', label: 'RECONCILIATION', value: 'HEALTHY', level: 'OK', reason: 'Executor reported a clean reconciliation.', recovery: 'NONE' }
        : { key: 'reconciliation', label: 'RECONCILIATION', value: 'MISMATCH', level: 'FAIL', reason: 'Broker/local mismatch reported; LIVE entries are paused.', recovery: 'OPERATOR' }
  );

  // GG-MD-EXEC-06: SHADOW must never reach the broker. Any order attempt that
  // lacked a LIVE intent tag is counted here; non-zero is a violation.
  const shadowRejections = getShadowOrderRejectionCount();
  lines.push({
    key: 'shadowOrders',
    label: 'SHADOW→BROKER BLOCKS',
    value: String(shadowRejections),
    level: shadowRejections === 0 ? 'OK' : 'FAIL',
    reason: shadowRejections === 0
      ? 'No broker order was attempted without an explicit LIVE intent tag.'
      : `${shadowRejections} order attempt(s) were rejected because SHADOW must simulate in-app.`,
    recovery: shadowRejections === 0 ? 'NONE' : 'OPERATOR'
  });

  // Persistence.
  try {
    const h = getPersistenceHealthSnapshot();
    lines.push(
      h.durabilityAtRisk
        ? {
            key: 'persistence',
            label: 'PERSISTENCE',
            value: 'EPHEMERAL',
            level: 'WARN',
            reason: Array.isArray(h.notes) ? h.notes.join(' ') || 'Storage is ephemeral; state will not survive a restart.' : String(h.notes || 'Storage is ephemeral; state will not survive a restart.'),
            recovery: 'OPERATOR'
          }
        : { key: 'persistence', label: 'PERSISTENCE', value: 'OK', level: 'OK', reason: 'Durable storage configured.', recovery: 'NONE' }
    );
  } catch {
    lines.push({ key: 'persistence', label: 'PERSISTENCE', value: 'UNKNOWN', level: 'WARN', reason: 'Persistence health unreadable.', recovery: 'OPERATOR' });
  }

  // Alert channels.
  const tg = alerts.channels.find((c) => c.channel === 'telegram');
  const em = alerts.channels.find((c) => c.channel === 'email');
  lines.push(
    tg?.configured
      ? { key: 'telegram', label: 'TELEGRAM', value: 'OK', level: 'OK', reason: 'Channel configured.', recovery: 'NONE' }
      : { key: 'telegram', label: 'TELEGRAM', value: 'NOT CONFIGURED', level: 'WARN', reason: tg?.detail || 'Set TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID.', recovery: 'OPERATOR' }
  );
  lines.push(
    em?.configured
      ? { key: 'email', label: 'EMAIL', value: 'OK', level: 'OK', reason: 'Channel configured.', recovery: 'NONE' }
      : { key: 'email', label: 'EMAIL', value: 'NOT CONFIGURED', level: 'WARN', reason: em?.detail || 'Set RESEND_API_KEY or ALERT_EMAIL_WEBHOOK_URL.', recovery: 'OPERATOR' }
  );

  const failed = lines.filter((l) => l.level === 'FAIL').length;
  const warned = lines.filter((l) => l.level === 'WARN').length;
  const overall: OpsLevel = failed > 0 ? 'FAIL' : warned > 0 ? 'WARN' : 'OK';

  let buildSha = 'unknown';
  try {
    buildSha = getServerBuildIdentity().gitShortSha;
  } catch {
    /* keep unknown */
  }

  return { generatedAtMs: Date.now(), buildSha, overall, lines };
}

export function registerOperationsRoutes(app: Express, requireTerminalAuth: RequestHandler, streamHub?: AlpacaStreamHub): void {
  app.get('/api/operations/status', requireTerminalAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json({ ok: true, ...buildOperationsStatus(streamHub) });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'operations status failed' });
    }
  });

  // Read-only aggregate of the server's BACKGROUND loops that previously had no
  // UI surface: LIVE exit monitor, learning scheduler, session guardian, and
  // observability/telemetry. Secret-free and observational only.
  app.get('/api/operations/runtime', requireTerminalAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      let guardian = null;
      let guardianError: string | null = null;
      try {
        const report = sessionGuardian.getReport();
        guardian = { overall: report.overall, components: report.components, lastCycleAtMs: report.lastCycleAtMs, summary: summarizeReport(report), operatorUi: report.operatorUi };
      } catch (err: unknown) {
        guardianError = err instanceof Error ? err.message : 'guardian status failed';
      }
      res.json({
        ok: true,
        generatedAtMs: Date.now(),
        liveExitMonitor: getLiveExitMonitorStatus(),
        learningScheduler: getLearningSchedulerStatus(),
        guardian,
        guardianError,
        observability: getTelemetryHealth()
      });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'runtime status failed' });
    }
  });
}
