import type { Express, RequestHandler } from 'express';
import { auditEvent } from '../auditLog.js';
import { requestUserId } from '../verifiedIdentity.js';
import { evaluateMarketCalendar } from '../../src/utils/marketCalendar.js';
import { getMarketSessionET } from '../utils/usMarketSession.js';
import {
  getRiskState,
  recordTradeResult,
  setServerKillSwitch,
  updateRiskParameters
} from '../riskStore.js';
import { createRequireTerminalAndOperatorAuth } from '../operatorAuth.js';
import { runEmergencyFlatten } from '../liveEmergencyFlatten.js';
import { notify } from '../alertPipeline.js';
import {
  addPendingSquareOff,
  getPendingSquareOffs,
  clearPendingSquareOff,
  clearAllPendingSquareOffs,
  getPendingSquareOffCount
} from '../pendingSquareOffManifest.js';

function getReqUserId(req: any): string {
  // Job 1: scope derives ONLY from the verified Firebase identity; a
  // client-supplied x-user-id/query/body userId can never select a scope.
  return requestUserId(req as any);
}

export function registerRiskRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  // S4: server-owned emergency flatten. Reduce-only, broker-bounded, idempotent
  // and deliberately INDEPENDENT of the LIVE entry arm: this must work when the
  // arm is expired, the AutoTrader is stopped, or no browser is open. It requires
  // the strongest authority (terminal + allow-listed verified operator).
  app.post('/api/server/emergency-flatten', createRequireTerminalAndOperatorAuth(requireTerminalAuth), (req, res) => {
    const userId = getReqUserId(req);
    const symbols = Array.isArray(req.body?.symbols)
      ? (req.body.symbols as unknown[]).map((s) => String(s)).slice(0, 50)
      : undefined;
    // Default false: a shared Alpaca account must not lose another app's book.
    // A true value is an explicit full-account liquidation by an authorised
    // operator and is recorded in the flatten result/reason.
    const includeExternal = req.body?.includeExternal === true;
    void runEmergencyFlatten({ symbols, includeExternal, reason: `operator:${userId}` })
      .then((result) => {
        console.log(
          `[Emergency Flatten] operator=${userId} includeExternal=${includeExternal} submitted=${result.submitted} alreadyFlat=${result.alreadyFlat} failed=${result.failed}`
        );
        res.json({ success: result.failed === 0, ...result });
      })
      .catch((err: unknown) => {
        res.status(500).json({ success: false, error: err instanceof Error ? err.message : String(err) });
      });
  });

  app.get('/api/server/kill-switch', (req, res) => {
    const userId = getReqUserId(req);
    const state = getRiskState(userId);
    res.json({
      success: true,
      userId: state.userId || userId,
      isActive: state.isServerKillSwitchActive,
      reason: state.killSwitchReason,
      updatedAt: state.killSwitchUpdatedAt
    });
  });

  app.post('/api/server/kill-switch', createRequireTerminalAndOperatorAuth(requireTerminalAuth), (req, res) => {
    const userId = getReqUserId(req);
    const { active, reason, isGlobalMaster } = req.body;
    const updatedState = setServerKillSwitch(!!active, reason, userId, !!isGlobalMaster);
    console.log(`[Server Risk Guard] Kill Switch toggled for ${userId} to ${updatedState.isServerKillSwitchActive}. Reason: ${reason || 'Manual user toggle'}`);
    auditEvent(updatedState.isServerKillSwitchActive ? 'KILL_SWITCH_ENGAGED' : 'KILL_SWITCH_RESET', `Kill switch ${updatedState.isServerKillSwitchActive ? 'engaged' : 'reset'} by ${userId}: ${reason || 'manual operator toggle'}${isGlobalMaster ? ' (global master)' : ''}`);
    // Server-side alert so a kill-switch activation/deactivation is delivered even
    // with no browser open (dedup/cooldown handled by the pipeline).
    notify(updatedState.isServerKillSwitchActive
      ? {
          severity: 'CRITICAL',
          component: 'RISK',
          eventCode: 'KILL_SWITCH',
          title: 'Emergency kill switch ENGAGED (server)',
          whatHappened: `Kill switch activated for ${userId}: ${reason || 'manual operator toggle'}.`,
          impact: 'All new order routing is blocked until disengaged.',
          automaticActionTaken: 'Server risk admission now rejects new exposure; reduce-only closes remain allowed.',
          humanActionRequired: 'Review positions; disengage only after confirming the reason is resolved.',
          suggestedFix: 'Reconcile positions, then disengage the kill switch when safe.'
        }
      : {
          severity: 'RECOVERY',
          component: 'RISK',
          eventCode: 'KILL_SWITCH',
          title: 'Emergency kill switch disengaged (server)',
          whatHappened: `Kill switch deactivated for ${userId}.`,
          impact: 'Order routing is active again (subject to all other gates).',
          automaticActionTaken: 'Server risk admission resumed normal evaluation.',
          humanActionRequired: 'None.',
          suggestedFix: 'No action required.'
        });
    res.json({
      success: true,
      userId: updatedState.userId || userId,
      isActive: updatedState.isServerKillSwitchActive,
      reason: updatedState.killSwitchReason,
      message: updatedState.isServerKillSwitchActive
        ? '⚠️ EMERGENCY SERVER KILL SWITCH ENGAGED. All order routing blocked.'
        : '✓ Server Kill Switch disengaged. Order routing active.',
      updatedAt: updatedState.killSwitchUpdatedAt
    });
  });

  app.get('/api/server/risk-state', (req, res) => {
    const userId = getReqUserId(req);
    res.json({
      success: true,
      riskState: getRiskState(userId),
      marketSession: getMarketSessionET()
    });
  });

  app.post('/api/server/risk-state', requireTerminalAuth, (req, res) => {
    const userId = getReqUserId(req);
    // Only configuration fields belong in persisted state, never transport credentials.
    const params: Record<string, number> = {};
    for (const key of ['accountEquity', 'maxConsecutiveLosses', 'riskPerTradePct', 'slippageTolerancePct', 'staleThresholdMs']) {
      if (req.body[key] === undefined) continue;
      if (typeof req.body[key] !== 'number' || !Number.isFinite(req.body[key]) || req.body[key] <= 0) {
        res.status(400).json({ success: false, error: `Invalid risk parameter: ${key}` });
        return;
      }
      params[key] = req.body[key];
    }
    const updated = updateRiskParameters(params, userId);
    res.json({
      success: true,
      riskState: updated,
      message: '✓ Persistent risk parameters updated successfully.'
    });
  });

  app.post('/api/zerodha/record-trade-result', requireTerminalAuth, (req, res) => {
    const userId = getReqUserId(req);
    const { pnlUSD = 0 } = req.body;
    if (typeof pnlUSD !== 'number' || !Number.isFinite(pnlUSD)) {
      res.status(400).json({ success: false, error: 'pnlUSD must be a finite number' });
      return;
    }
    const updated = recordTradeResult(pnlUSD, userId);
    res.json({
      success: true,
      userId: updated.userId || userId,
      dailyRealizedPnlUSD: updated.dailyRealizedPnlUSD,
      consecutiveLossCount: updated.consecutiveLossCount,
      totalOrdersPlacedToday: updated.totalOrdersPlacedToday,
      updatedAt: updated.updatedAt
    });
  });

  // US/Alpaca endpoint feeding the server risk circuit breakers. The browser
  // LIVE exit path POSTs here so the daily-loss and consecutive-loss gates in
  // riskEnforcement.ts actually track real broker P&L (C1/C2 fix). SHADOW exits
  // must NOT feed this: they are simulated and would falsely trip the breaker.
  app.post('/api/server/record-trade-result', requireTerminalAuth, (req, res) => {
    const userId = getReqUserId(req);
    const { pnlUSD = 0 } = req.body;
    if (typeof pnlUSD !== 'number' || !Number.isFinite(pnlUSD)) {
      res.status(400).json({ success: false, error: 'pnlUSD must be a finite number' });
      return;
    }
    const updated = recordTradeResult(pnlUSD, userId);
    res.json({
      success: true,
      userId: updated.userId || userId,
      dailyRealizedPnlUSD: updated.dailyRealizedPnlUSD,
      consecutiveLossCount: updated.consecutiveLossCount,
      totalOrdersPlacedToday: updated.totalOrdersPlacedToday,
      updatedAt: updated.updatedAt
    });
  });

  app.get('/api/server/market-calendar', (_req, res) => {
    res.json({ success: true, calendar: evaluateMarketCalendar() });
  });

  // Pending Square-Off Manifest (MD-EXEC-01)
  app.get('/api/pending-squareoff', requireTerminalAuth, (_req, res) => {
    const entries = getPendingSquareOffs();
    res.json({ ok: true, entries, count: entries.length });
  });

  app.post('/api/pending-squareoff', requireTerminalAuth, (req, res) => {
    const entry = req.body;
    if (!entry || !entry.symbol || !entry.tradingsymbol || !entry.positionId) {
      return res.status(400).json({ ok: false, error: 'symbol, tradingsymbol, positionId required' });
    }
    addPendingSquareOff({
      ...entry,
      mode: 'LIVE',
      timestampMs: entry.timestampMs || Date.now()
    });
    res.json({ ok: true, count: getPendingSquareOffCount() });
  });

  app.delete('/api/pending-squareoff', requireTerminalAuth, (req, res) => {
    const { positionId } = req.body;
    if (!positionId) {
      return res.status(400).json({ ok: false, error: 'positionId required' });
    }
    clearPendingSquareOff(positionId);
    res.json({ ok: true, count: getPendingSquareOffCount() });
  });

  app.delete('/api/pending-squareoff/all', requireTerminalAuth, (_req, res) => {
    clearAllPendingSquareOffs();
    res.json({ ok: true, count: 0 });
  });
}
