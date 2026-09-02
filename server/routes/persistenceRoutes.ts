import type { Express, RequestHandler } from 'express';
import {
  getDurableDocsFromFile,
  getDurableSummaryFromFile,
  saveDurableDocToFile,
  updateDurableSummaryInFile
} from '../dataFileLogger.js';
import {
  createQuantMemorySnapshot,
  getQuantMemoryStatus
} from '../quantMemorySnapshot.js';

export function registerPersistenceRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.post('/api/durable-store/save-doc', requireTerminalAuth, (req, res) => {
    try {
      const { collectionName, docId, data } = req.body || {};
      if (!collectionName || !docId || !data) {
        return res.status(400).json({ success: false, message: 'Missing collectionName, docId, or data.' });
      }
      const sanitizedColl = String(collectionName).replace(/[^a-zA-Z0-9_-]/g, '');
      const sanitizedDocId = String(docId).replace(/[^a-zA-Z0-9_.-]/g, '');
      const result = saveDurableDocToFile(sanitizedColl, sanitizedDocId, data);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/durable-store/collection/:collectionName', requireTerminalAuth, (req, res) => {
    try {
      const { collectionName } = req.params;
      const sanitizedColl = String(collectionName || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const limitCount = req.query.limit ? Math.min(parseInt(req.query.limit as string, 10), 1000) : 1000;
      const items = getDurableDocsFromFile(sanitizedColl, limitCount);
      res.json({ success: true, collection: sanitizedColl, count: items.length, items });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/durable-store/update-summary', requireTerminalAuth, (req, res) => {
    try {
      const { outcome } = req.body || {};
      if (!outcome) {
        return res.status(400).json({ success: false, message: 'Missing outcome payload.' });
      }
      const result = updateDurableSummaryInFile(outcome);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/durable-store/summary', requireTerminalAuth, (_req, res) => {
    try {
      const summary = getDurableSummaryFromFile();
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/quant-memory/status', requireTerminalAuth, async (_req, res) => {
    try {
      const status = await getQuantMemoryStatus();
      res.json({ success: true, ...status });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/quant-memory/sync-snapshot', requireTerminalAuth, async (_req, res) => {
    try {
      const result = await createQuantMemorySnapshot();
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
