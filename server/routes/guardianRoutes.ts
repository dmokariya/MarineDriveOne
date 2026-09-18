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
import { AlpacaStreamHub } from '../utils/alpacaStream.js';
import { alpacaHeartbeat } from '../alpacaHeartbeat.js';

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

export function registerGuardianRoutes(
  app: Express,
  requireTerminalAuth: RequestHandler,
  isTerminalAuthConfigured: () => boolean,
  streamHub?: AlpacaStreamHub
): void {
  async function buildDeps(): Promise<GuardianDeps> {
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

    // Real authenticated REST probe (cached, bounded). This is what lets the
    // guardian report ALPACA_REST truthfully instead of a hardcoded NOT_RUN, and
    // it keeps proving connectivity off-hours when no ticks are flowing.
    let alpacaProbe: GuardianDeps['alpacaProbe'] = 'NOT_RUN';
    try {
      const hb = await alpacaHeartbeat.probe();
      alpacaProbe = hb.probe;
    } catch {
      alpacaProbe = 'TRANSPORT_ERROR';
    }

    let marketOpen = false;
    try { marketOpen = getMarketSessionET().status === 'OPEN'; } catch { /* best effort */ }

    let alpacaStreamStatus: { connected: boolean; lastDataAgeMs: number | null; phase: string } = { connected: false, lastDataAgeMs: null, phase: 'CLOSED' };
    if (streamHub) {
      const snap = streamHub.getStatusSnapshot();
      alpacaStreamStatus = {
        connected: snap.status === 'WS_CONNECTED',
        lastDataAgeMs: snap.lastDataAgeMs,
        phase: snap.phase
      };
    }
    // A quiet socket off-hours is not a fault: the transport is authenticated and
    // subscribed (AUTH_OK/STREAMING) but no ticks are expected while closed.
    const alpacaTransportUp = alpacaStreamStatus.phase === 'AUTH_OK' || alpacaStreamStatus.phase === 'STREAMING';

    return {
      nowMs: () => Date.now(),
      marketOpen,
      backendHealthy: true,
      terminalAuthConfigured: isTerminalAuthConfigured(),
      alpacaSessionPresent,
      alpacaProbe,
      alpacaStream: {
        connected: alpacaStreamStatus.connected,
        transportUp: alpacaTransportUp,
        lastTickAtMs: alpacaStreamStatus.lastDataAgeMs !== null ? Date.now() - alpacaStreamStatus.lastDataAgeMs : null
      },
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
        const outcome = publishAlert(event);
        if (outcome !== 'SUPPRESSED') {
          console.log(`[SessionGuardian] ${outcome} ${event.component}:${event.eventCode} (${event.severity}) — ${event.whatHappened}`);
        }
      }
    };
  }

  const run = async () => sessionGuardian.runCycle(await buildDeps());

  app.get('/api/guardian/status', requireTerminalAuth, async (_req, res) => {
    try {
      const report = await run();
      res.json({
        success: true,
        guardian: report,
        alerts: { activeIncidents: getActiveIncidents() }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'guardian status failed' });
    }
  });

  app.post('/api/guardian/cycle', requireTerminalAuth, async (_req, res) => {
    try { res.json({ success: true, guardian: await run() }); }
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