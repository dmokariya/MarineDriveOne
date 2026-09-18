// server/routes/guardianRoutes.ts
// Session Guardian routes (US/Alpaca-adapted). Read-only / observational. Never place
// orders or change trading rules. `/api/guardian/cycle` is safe to call from a free
// Cloud Scheduler job so the guardian can run without a browser.
// Delivery goes through the shared bounded alert pipeline (Telegram + email).

import type { Express, RequestHandler } from 'express';
import { sessionGuardian, type GuardianDeps } from '../sessionGuardian.js';
import { getActiveIncidents, publishAlert } from '../alertPipeline.js';
import { getPersistenceHealthSnapshot } from '../persistenceHealth.js';
import { getOutcomesFromDb } from '../tradeEvidenceStore.js';
import { getRiskState } from '../riskStore.js';
import { getMarketSessionET } from '../utils/usMarketSession.js';
import { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';

const alpacaAdapter = new AlpacaServerAdapter();

/** Latest client-reported signals (from the operator-UI heartbeat). */
interface ClientSignals {
  socketConnected: boolean;
  lastTickAtMs: number | null;
  reconciliationTradingAllowed: boolean | null;
  livePositionCount: number;
}
const clientSignals: ClientSignals = {
  socketConnected: false,
  lastTickAtMs: null,
  reconciliationTradingAllowed: null,
  livePositionCount: 0
};

function buildDeps(isTerminalAuthConfigured: () => boolean): GuardianDeps {
  let riskStateAvailable = false;
  try { getRiskState(); riskStateAvailable = true; } catch { riskStateAvailable = false; }

  let evidencePipelineOk = false;
  try { getOutcomesFromDb({ limit: 1 }); evidencePipelineOk = true; } catch { evidencePipelineOk = false; }

  const persistence = (() => {
    try {
      const h = getPersistenceHealthSnapshot();
      return { serverStorageMode: h.serverStorageMode, durabilityAtRisk: h.durabilityAtRisk };
    } catch {
      return { serverStorageMode: 'UNKNOWN', durabilityAtRisk: true };
    }
  })();

  const alpacaSessionPresent = alpacaAdapter.hasCredentials();

  let marketOpen = false;
  try { marketOpen = getMarketSessionET().status === 'OPEN'; } catch { /* best effort */ }

  return {
    nowMs: () => Date.now(),
    marketOpen,
    backendHealthy: true, // we are serving this request
    terminalAuthConfigured: isTerminalAuthConfigured(),
    alpacaSessionPresent,
    alpacaProbe: 'NOT_RUN', // no probe to avoid spamming Alpaca; client reports reconciliation
    alpacaStream: { connected: clientSignals.socketConnected, lastTickAtMs: clientSignals.lastTickAtMs },
    reconciliation: {
      lastAttemptAtMs: null,
      lastSuccessAtMs: clientSignals.reconciliationTradingAllowed === true ? Date.now() : null,
      tradingAllowed: clientSignals.reconciliationTradingAllowed,
      discrepancies: 0
    },
    livePositionCount: clientSignals.livePositionCount,
    riskStateAvailable,
    killSwitchActive: null,
    persistence,
    evidencePipelineOk,
    learningPipelineOk: true,
    emitEvent: (event) => {
      // Dedup + delivery live in the shared pipeline; the log line is retained for
      // local observability only.
      const outcome = publishAlert(event);
      if (outcome !== 'SUPPRESSED') {
        console.log(`[SessionGuardian] ${outcome} ${event.component}:${event.eventCode} (${event.severity}) — ${event.whatHappened}`);
      }
    }
  };
}

export function registerGuardianRoutes(
  app: Express,
  requireTerminalAuth: RequestHandler,
  isTerminalAuthConfigured: () => boolean
): void {
  const run = () => sessionGuardian.runCycle(buildDeps(isTerminalAuthConfigured));

  app.get('/api/guardian/status', requireTerminalAuth, (_req, res) => {
    try {
      const report = run();
      res.json({
        success: true,
        guardian: report,
        alerts: { activeIncidents: getActiveIncidents() }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'guardian status failed' });
    }
  });

  app.post('/api/guardian/cycle', requireTerminalAuth, (_req, res) => {
    try { res.json({ success: true, guardian: run() }); }
    catch (err: any) { res.status(500).json({ success: false, message: err?.message || 'guardian cycle failed' }); }
  });

  app.post('/api/guardian/heartbeat', requireTerminalAuth, (req, res) => {
    try {
      const body = req.body || {};
      const identity = String((req as any).terminalOperator?.email || body.identity || 'operator');
      sessionGuardian.recordOperatorHeartbeat(identity, Date.now());
      if (typeof body.socketConnected === 'boolean') clientSignals.socketConnected = body.socketConnected;
      if (typeof body.lastTickAtMs === 'number') clientSignals.lastTickAtMs = body.lastTickAtMs;
      if (typeof body.reconciliationTradingAllowed === 'boolean') clientSignals.reconciliationTradingAllowed = body.reconciliationTradingAllowed;
      if (typeof body.livePositionCount === 'number') clientSignals.livePositionCount = body.livePositionCount;
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'heartbeat failed' });
    }
  });
}
