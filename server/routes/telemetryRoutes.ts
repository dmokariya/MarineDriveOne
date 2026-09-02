import type { Express, RequestHandler } from 'express';
import {
  getSignalTelemetryRecords,
  recordSignalTelemetry,
  updateSignalOutcome
} from '../telemetryStore.js';
import { getRegressionErrors, recordRegressionError } from '../regressionErrorStore.js';

export function registerTelemetryRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/server/regression-errors', requireTerminalAuth, (req, res) => {
    const limit = Number(req.query.limit) || 100;
    res.json({ success: true, errors: getRegressionErrors(limit) });
  });

  app.post('/api/server/regression-errors', requireTerminalAuth, (req, res) => {
    try {
      const saved = recordRegressionError({
        ...req.body,
        source: req.body?.source === 'API' ? 'API' : 'BROWSER',
        userAgent: req.headers['user-agent']
      });
      res.json({ success: true, error: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/server/telemetry', requireTerminalAuth, (req, res) => {
    const underlying = req.query.underlying as string;
    const preTradeStatus = req.query.preTradeStatus as 'APPROVED' | 'REJECTED' | undefined;
    const limit = parseInt(req.query.limit as string, 10) || 100;
    const data = getSignalTelemetryRecords({ underlying, preTradeStatus, limit });

    res.json({ success: true, data });
  });

  app.post('/api/server/telemetry/record-signal', requireTerminalAuth, (req, res) => {
    try {
      const record = req.body;
      if (!record || !record.id) {
        return res.status(400).json({ success: false, message: 'Signal ID is required.' });
      }

      const saved = recordSignalTelemetry(record);
      res.json({ success: true, record: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/server/telemetry/update-outcome', requireTerminalAuth, (req, res) => {
    try {
      const { signalId, ...update } = req.body;
      if (!signalId) {
        return res.status(400).json({ success: false, message: 'Signal ID is required.' });
      }

      const updated = updateSignalOutcome(signalId, update);
      if (!updated) {
        return res.status(404).json({ success: false, message: 'Signal not found.' });
      }

      res.json({ success: true, record: updated });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
