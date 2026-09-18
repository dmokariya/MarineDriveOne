// server/routes/alertRoutes.ts
// Alert channel status, delivery tests, and a client-incident intake — all behind
// terminal auth. No secret value is ever returned; only configured/not booleans.

import type { Express, RequestHandler } from 'express';
import {
  getActiveIncidents,
  getAlertPipelineStatus,
  publishAlert,
  sendTestAlert,
  type AlertChannel
} from '../alertPipeline.js';
import type { AlertSeverity } from '../alertIncidentTracker.js';

export function registerAlertRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/alerts/status', requireTerminalAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...getAlertPipelineStatus(), activeIncidents: getActiveIncidents() });
  });

  const testHandler = (channel: AlertChannel): RequestHandler => async (_req, res) => {
    const result = await sendTestAlert(channel);
    res.status(result.ok ? 200 : 502).json({ success: result.ok, channel, error: result.error });
  };
  app.post('/api/alerts/test-telegram', requireTerminalAuth, testHandler('telegram'));
  app.post('/api/alerts/test-email', requireTerminalAuth, testHandler('email'));

  // Client-originated incidents (reconciliation failure, position exit, realized
  // P&L, auth-required…). They enter the SAME deduped pipeline as server events,
  // so the operator gets one alert, not two.
  app.post('/api/alerts/emit', requireTerminalAuth, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const title = String(body.title || '').slice(0, 160);
    if (!title) return res.status(400).json({ success: false, message: 'title required' });
    const severityRaw = String(body.severity || 'WARNING').toUpperCase();
    const severity: AlertSeverity = severityRaw === 'CRITICAL' || severityRaw === 'RECOVERY' ? severityRaw : 'WARNING';
    const outcome = publishAlert({
      severity,
      component: String(body.component || 'CLIENT').slice(0, 40).toUpperCase(),
      eventCode: String(body.eventCode || 'CLIENT_EVENT').slice(0, 60).toUpperCase(),
      title,
      whatHappened: String(body.whatHappened || title).slice(0, 400),
      impact: String(body.impact || 'Operational visibility.').slice(0, 300),
      automaticActionTaken: String(body.automaticActionTaken || 'None.').slice(0, 300),
      humanActionRequired: String(body.humanActionRequired || 'Informational.').slice(0, 300),
      suggestedFix: String(body.suggestedFix || 'No action required.').slice(0, 300),
      occurredAtMs: Date.now()
    });
    res.json({ success: true, outcome });
  });
}
