// server/routes/marineDriveBrainRoutes.ts
// MD-BRAIN-01: read-only Brain snapshot. Never mutates execution, LIVE, or risk.

import type { Express, RequestHandler } from 'express';
import { buildBrainSnapshot } from '../marineDriveBrainStore.js';

export function registerMarineDriveBrainRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/marinedrive/brain', requireTerminalAuth, async (_req, res) => {
    try {
      const snapshot = await buildBrainSnapshot(Date.now());
      res.json({ success: true, snapshot });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        message: err?.message || 'Failed to read Brain state.',
        snapshot: null
      });
    }
  });
}
