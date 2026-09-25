// server/routes/researchRoutes.ts
// Read-only research surfaces. These expose the output of the OFFLINE historical
// research runner (`npm run historical-research`). RESEARCH ONLY — never feeds
// calibration, ranking, or evidence.

import fs from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');

export function registerResearchRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/research/historical', requireTerminalAuth, (_req, res) => {
    try {
      const file = path.join(DATA_DIR, 'historical_research.json');
      if (!fs.existsSync(file)) {
        return res.json({ ok: true, report: null, message: 'No historical research yet. Run: npm run historical-research' });
      }
      const report = JSON.parse(fs.readFileSync(file, 'utf8'));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, report });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'historical research unavailable';
      res.status(502).json({ ok: false, error: msg });
    }
  });
}
