// server/routes/autoTraderRoutes.ts
// Server-authoritative AutoTrader desired state + heartbeat. The server owns the
// INTENT; the browser executor reports cycles. Status is the truth the UI shows,
// so a stale tab cannot claim RUNNING on its own.

import type { Express, RequestHandler } from 'express';
import { auditEvent } from '../auditLog.js';
import {
  getAutoTraderStatus,
  recordHeartbeat,
  setDesiredState,
  type AutoTraderMode
} from '../autoTraderState.js';
import {
  forceSquareOffShadowBook,
  getServerExecutorStatus,
  runServerExecutionCycle,
  setServerExecutorConfig
} from '../autoTraderExecutor.js';
import { notify } from '../alertPipeline.js';
import { assembleAlpacaConnectionState } from '../alpacaConnectionState.js';
import { getProtectionRecords } from '../alpacaProviderProtection.js';
import { getKillLatchState } from '../entryAdmissionGate.js';
import { getLiveControl } from '../liveControlState.js';
import { getSelectionLedgerSnapshot } from '../marineDriveSelectionStore.js';
import { resolveVerifiedOperator } from '../verifiedIdentity.js';
import { isOperatorAllowed } from '../operatorAuth.js';

export function registerAutoTraderRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/autotrader/status', requireTerminalAuth, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    // AutoTrader readiness must consume the SAME canonical Alpaca connection
    // state as the Connections screen, so they can never disagree.
    let connection: unknown = null;
    let connectionError: string | null = null;
    try {
      connection = await assembleAlpacaConnectionState();
    } catch (err: unknown) {
      connectionError = err instanceof Error ? err.message : 'connection-state unavailable';
    }
    const providerProtection = await getProtectionRecords().catch(() => []);
    const killLatch = getKillLatchState();
    // Server-side decision trail (what the server considered / accepted / rejected).
    const selectionLedger = await getSelectionLedgerSnapshot(100).catch(() => null);
    res.json({
      success: true,
      status: getAutoTraderStatus(),
      serverExecutor: getServerExecutorStatus(),
      connection,
      connectionError,
      providerProtection,
      killSwitchActive: killLatch.latched,
      killSwitchReason: killLatch.latched ? killLatch.reason : null,
      selectionLedger
    });
  });

  // Manual trigger for one server-side execution cycle. Terminal-authenticated
  // and safe to call from a Cloud Scheduler job; it never loosens a gate.
  app.post('/api/autotrader/cycle', requireTerminalAuth, async (_req, res) => {
    try {
      const summary = await runServerExecutionCycle();
      res.json({ success: true, summary });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'cycle failed' });
    }
  });

  app.post('/api/autotrader/state', requireTerminalAuth, async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.running !== 'boolean') {
      return res.status(400).json({ success: false, message: 'running (boolean) is required' });
    }
    const mode = body.mode === 'LIVE' ? 'LIVE' : body.mode === 'SHADOW' ? 'SHADOW' : undefined;
    // PART 1: STARTING the AutoTrader is NEW autonomous entry authority and must be
    // backed by a server-verified Google/Firebase operator (never `x-user-id`).
    // STOPPING (running:false) is risk-reducing management and stays on the
    // terminal session so an expired/missing Google session can never strand a halt.
    let verifiedOperator: string | undefined;
    if (body.running === true) {
      const identity = await resolveVerifiedOperator(req);
      if (!identity || !isOperatorAllowed(identity.email)) {
        return res.status(403).json({
          success: false,
          errorType: 'OPERATOR_IDENTITY_REQUIRED',
          message: 'Starting AutoTrader requires a verified Google/Firebase operator (x-google-id-token).'
        });
      }
      verifiedOperator = identity.email;
    }
    const operator = verifiedOperator || String((req.headers['x-user-id'] as string) || '').trim() || undefined;
    // A latched emergency kill switch blocks starting AutoTrader. It must be
    // explicitly reset first — the latch survives refresh/restart and cannot be
    // cleared as a side effect of START.
    if (body.running === true) {
      const latch = getKillLatchState(operator);
      if (latch.latched) {
        return res.status(409).json({
          success: false,
          killSwitchActive: true,
          message: `EMERGENCY KILL SWITCH ACTIVE — AUTO ENTRY BLOCKED. ${latch.reason} Reset the kill switch before starting AutoTrader.`
        });
      }
    }
    const before = getAutoTraderStatus();
    const config = body.config as { maxConcurrentTrades?: number; targetSessionTrades?: number | null; strategyFilter?: string } | undefined;
    if (config) setServerExecutorConfig(config);
    // The DISTRIBUTED control record is the authority for new exposure. Publish
    // the intent there first: a STOP that cannot reach the shared store must not
    // report success while another instance keeps trading.
    const control = getLiveControl();
    const published = await control.setDesiredRunning(body.running === true, { actor: operator }).catch(() => false);
    if (!published) {
      return res.status(503).json({
        success: false,
        message: 'CONTROL_STATE_UNAVAILABLE: the distributed control state could not be updated. Refusing to report a START/STOP that other instances cannot see.'
      });
    }
    const status = setDesiredState({
      running: body.running,
      mode: mode as AutoTraderMode | undefined,
      config: body.config as Record<string, never> | undefined,
      updatedBy: operator
    });
    if (!before.desiredRunning && status.desiredRunning) {
      auditEvent('AUTOTRADER_START', `AutoTrader START (${status.effectiveMode}) by ${operator || 'operator'}`, { tradingMode: status.effectiveMode });
      notify({
        severity: 'WARNING',
        component: 'AUTOTRADER',
        eventCode: 'AUTOTRADER_STARTED',
        title: `AutoTrader START requested (${status.desiredMode})`,
        whatHappened: `Server-side desired state set to RUNNING by ${operator || 'operator'}; effective mode ${status.effectiveMode}.`,
        impact: 'Cycles are expected to resume until STOP.',
        automaticActionTaken: 'Desired state persisted; watchdog armed.',
        humanActionRequired: 'Confirm cycles are reporting heartbeats.',
        suggestedFix: 'Press STOP to halt intended operation.'
      });
    } else if (before.desiredRunning && !status.desiredRunning) {
      auditEvent('AUTOTRADER_STOP', `AutoTrader STOP by ${operator || 'operator'}`, { tradingMode: status.effectiveMode });
      notify({
        severity: 'RECOVERY',
        component: 'AUTOTRADER',
        eventCode: 'CYCLE_STALLED',
        title: 'AutoTrader STOP requested',
        whatHappened: `Server-side desired state set to STOPPED by ${operator || 'operator'}.`,
        impact: 'No further cycles are expected.',
        automaticActionTaken: 'Stall watchdog resolved.',
        humanActionRequired: 'None.',
        suggestedFix: 'No action required.'
      });
      notify({
        severity: 'RECOVERY',
        component: 'AUTOTRADER',
        eventCode: 'AUTOTRADER_STARTED',
        title: 'AutoTrader STOPPED',
        whatHappened: 'Operator stopped AutoTrader.',
        impact: 'Scanning and exits handled by the executor are halted.',
        automaticActionTaken: 'None.',
        humanActionRequired: 'None.',
        suggestedFix: 'No action required.'
      });
    }
    res.json({ success: true, status });
  });

  // MD-XSECT-EXIT-01: operator-gated force square-off of the FULL SHADOW book.
  // Closes open SHADOW positions at verified executable quotes (fresh trade or
  // fresh two-sided OPRA NBBO); never fabricates a price and never touches LIVE.
  // Requires a verified Google/Firebase operator because it changes many positions.
  app.post('/api/autotrader/flatten-shadow', requireTerminalAuth, async (req, res) => {
    const identity = await resolveVerifiedOperator(req).catch(() => null);
    if (!identity || !isOperatorAllowed(identity.email)) {
      return res.status(403).json({
        success: false,
        errorType: 'OPERATOR_IDENTITY_REQUIRED',
        message: 'Force square-off requires a verified Google/Firebase operator (x-google-id-token).'
      });
    }
    try {
      const result = await forceSquareOffShadowBook();
      res.json({ success: true, operator: identity.email, ...result });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'force square-off failed' });
    }
  });

  app.post('/api/autotrader/heartbeat', requireTerminalAuth, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const status = recordHeartbeat({
      cycleAtMs: Number(body.cycleAtMs) || Date.now(),
      positions: Number(body.positions),
      pendingOrders: Number(body.pendingOrders),
      reconciliationClean: typeof body.reconciliationClean === 'boolean' ? body.reconciliationClean : null,
      feedAgeMs: Number(body.feedAgeMs),
      note: typeof body.note === 'string' ? body.note : undefined,
      // Preserve executor provenance so a server-tagged heartbeat is not
      // misclassified as a browser heartbeat (which would mask server liveness).
      executor: body.executor === 'server' ? 'server' : 'browser'
    });
    res.json({ success: true, status });
  });
}
