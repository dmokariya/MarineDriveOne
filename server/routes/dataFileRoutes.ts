import express from "express";
import path from "path";
import fs from "node:fs";
import {
  recordOrderToFile,
  updateOrderStatusInFile,
  getStoredOrders,
  recordJournalEntryToFile,
  getStoredJournal,
  recordRejectedTradeToFile,
  getStoredRejectedTrades,
  recordPriceFeedErrorToFile,
  getStoredPriceFeedErrors,
  recordFreeTierQuotaErrorToFile,
  getStoredFreeTierQuotaErrors,
  recordAuditLogToFile,
  getStoredAuditLogs,
  getDataFilesSummary,
  getFileContentRaw,
  generateAiMarkdownReport,
  saveAiMarkdownReportToDisk
} from "../dataFileLogger.js";
import { mapAlpacaExchange } from "../../src/utils/alpacaReconciliation.js";

// SRV-005: these list endpoints returned every retained record with no bound.
// Apply a default cap plus explicit `limit`/`offset` so a large log can never be
// dumped in a single response. Aggregate stats are still computed over the full
// retained set (only the returned rows are paginated).
const DEFAULT_LIST_LIMIT = 500;
const MAX_LIST_LIMIT = 2000;

function readPaging(req: express.Request): { limit: number; offset: number } {
  const query = req.query as Record<string, unknown>;
  const rawLimit = Number(query.limit);
  const rawOffset = Number(query.offset);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.floor(rawLimit), MAX_LIST_LIMIT)
    : DEFAULT_LIST_LIMIT;
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}

export function registerDataFileRoutes(
  app: express.Express,
  requireTerminalAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => void
) {
  // Summary of all files stored on disk
  app.get("/api/data-files/summary", requireTerminalAuth, (req, res) => {
    try {
      const summary = getDataFilesSummary();
      res.json({ success: true, ...summary });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Orders: Separated by LIVE vs SHADOW
  app.get("/api/data-files/orders", requireTerminalAuth, (req, res) => {
    try {
      const mode = (req.query.mode as 'SHADOW' | 'LIVE' | 'ALL') || 'ALL';
      const data = getStoredOrders(mode);
      const { limit, offset } = readPaging(req);
      res.json({
        success: true,
        liveOrders: data.liveOrders.slice(offset, offset + limit),
        shadowOrders: data.shadowOrders.slice(offset, offset + limit),
        allOrders: data.allOrders.slice(offset, offset + limit),
        total: data.allOrders.length,
        limit,
        offset
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  const recordOrderHandler = (req: express.Request, res: express.Response) => {
    try {
      const payload = req.body || {};
      const order = payload.order || payload;
      if (!order || (!order.id && !order.orderId && !order.symbol)) {
        return res.status(400).json({ success: false, message: "Invalid order payload." });
      }
      const tradingMode = payload.mode || order.mode || order.tradingMode || 'SHADOW';
      const orderId = order.id || order.orderId || `ord-${Date.now()}`;
      // US/Alpaca defaults (no India-era NIFTY/NFO/25 labels). `zerodhaOrderId` is a
      // legacy field name kept for schema compatibility; its value is a broker id.
      const orderSymbol = String(order.symbol || order.tradingsymbol || 'UNKNOWN');
      const saved = recordOrderToFile({
        id: orderId,
        tradingMode: tradingMode === 'LIVE' ? 'LIVE' : 'SHADOW',
        symbol: orderSymbol,
        tradingsymbol: order.tradingsymbol || order.symbol || orderSymbol,
        exchange: order.exchange || mapAlpacaExchange(orderSymbol),
        direction: order.direction || order.side || 'BUY',
        orderType: order.orderType || order.type || 'LIMIT',
        entryPrice: Number(order.entryPrice ?? order.price ?? order.fillPrice ?? order.currentLtp ?? 0),
        quantity: Number(order.quantity ?? 1),
        lotSize: Number(order.lotSize ?? 1),
        status: order.status || 'FILLED',
        realizedPnL: Number(order.realizedPnL ?? 0),
        realizedPnLPct: Number(order.realizedPnLPct ?? 0),
        createdAtMs: order.createdAtMs || Date.now(),
        timestamp: order.timestamp || new Date().toISOString(),
        zerodhaOrderId: order.zerodhaOrderId || order.brokerOrderId || undefined
      });
      res.json({ success: true, order: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  };

  app.post("/api/data-files/record-order", requireTerminalAuth, recordOrderHandler);
  app.post("/api/data-files/log-order", requireTerminalAuth, recordOrderHandler);

  app.post("/api/data-files/update-order-status", requireTerminalAuth, (req, res) => {
    try {
      const payload = req.body || {};
      const result = updateOrderStatusInFile({
        orderId: payload.orderId || payload.id,
        symbol: payload.symbol,
        tradingMode: payload.tradingMode || payload.mode,
        status: payload.status || 'EXITED',
        exitPrice: payload.exitPrice !== undefined ? Number(payload.exitPrice) : undefined,
        realizedPnL: payload.realizedPnL !== undefined ? Number(payload.realizedPnL) : undefined,
        realizedPnLPct: payload.realizedPnLPct !== undefined ? Number(payload.realizedPnLPct) : undefined,
        exitReason: payload.exitReason,
        closedAtMs: payload.closedAtMs || Date.now()
      });
      res.json({ success: result.success, updatedCount: result.updatedCount });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Trade Journal: Separated by LIVE vs SHADOW P&L
  app.get("/api/data-files/journal", requireTerminalAuth, (req, res) => {
    try {
      const mode = (req.query.mode as 'SHADOW' | 'LIVE' | 'ALL') || 'ALL';
      const data = getStoredJournal(mode);
      const { limit, offset } = readPaging(req);
      res.json({
        success: true,
        entries: data.entries.slice(offset, offset + limit),
        liveStats: data.liveStats,
        shadowStats: data.shadowStats,
        total: data.entries.length,
        limit,
        offset
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post("/api/data-files/record-journal", requireTerminalAuth, (req, res) => {
    try {
      const entry = req.body;
      if (!entry || !entry.id || !entry.symbol) {
        return res.status(400).json({ success: false, message: "Invalid journal payload." });
      }
      const saved = recordJournalEntryToFile({
        ...entry,
        createdAtMs: entry.createdAtMs || Date.now()
      });
      res.json({ success: true, entry: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Rejected Trades
  app.get("/api/data-files/rejected-trades", requireTerminalAuth, (req, res) => {
    try {
      const list = getStoredRejectedTrades();
      res.json({ success: true, count: list.length, rejectedTrades: list });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post("/api/data-files/record-rejected-trade", requireTerminalAuth, (req, res) => {
    try {
      const rejected = req.body;
      if (!rejected || !rejected.symbol || !rejected.rejectionReason) {
        return res.status(400).json({ success: false, message: "Invalid rejected trade payload." });
      }
      const saved = recordRejectedTradeToFile({
        id: rejected.id || `rej-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        createdAtMs: Date.now(),
        timestamp: new Date().toLocaleTimeString(),
        // SRV-006: default to TRACKING so the quote-driven outcome updater has a
        // record to advance (the client overrides with its own value when sent).
        simulatedOutcomeStatus: 'TRACKING',
        ...rejected
      });
      res.json({ success: true, rejectedTrade: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Price Feed Errors & API Health Logbook
  app.get("/api/data-files/price-errors", requireTerminalAuth, (req, res) => {
    try {
      const list = getStoredPriceFeedErrors();
      res.json({ success: true, count: list.length, priceErrors: list });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post("/api/data-files/record-price-error", requireTerminalAuth, (req, res) => {
    try {
      const errPayload = req.body;
      const saved = recordPriceFeedErrorToFile({
        timestamp: new Date().toLocaleTimeString(),
        source: errPayload.source || 'INTERNAL_ENGINE',
        errorMessage: errPayload.errorMessage || 'Price pulling timeout or invalid format',
        recoveryAction: errPayload.recoveryAction || 'Switched to calibrated Black-Scholes synthetic pricing',
        impactLevel: errPayload.impactLevel || 'LOW',
        symbol: errPayload.symbol,
        errorCode: errPayload.errorCode
      });
      res.json({ success: true, priceError: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Free Tier Quota / Offline Errors
  app.get("/api/data-files/free-tier-quota-errors", requireTerminalAuth, (req, res) => {
    try {
      const quotaErrors = getStoredFreeTierQuotaErrors();
      res.json({ success: true, count: quotaErrors.length, quotaErrors });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post("/api/data-files/record-free-tier-quota-error", requireTerminalAuth, (req, res) => {
    try {
      const errPayload = req.body;
      const saved = recordFreeTierQuotaErrorToFile({
        timestamp: errPayload.timestamp || new Date().toLocaleTimeString(),
        service: errPayload.service || 'FIRESTORE_WRITE',
        actionAttempted: errPayload.actionAttempted || 'State Synchronization',
        errorType: errPayload.errorType || 'QUOTA_EXCEEDED',
        errorMessage: errPayload.errorMessage || 'Free tier quota or offline rejection',
        recoveryAction: errPayload.recoveryAction || 'Buffered in local storage & outbox',
        bufferedLocally: errPayload.bufferedLocally !== false,
        impactLevel: errPayload.impactLevel || 'MEDIUM',
        details: errPayload.details
      });
      res.json({ success: true, quotaError: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Audit Logs
  app.get("/api/data-files/audit-logs", requireTerminalAuth, (req, res) => {
    try {
      const logs = getStoredAuditLogs();
      const { limit, offset } = readPaging(req);
      const page = logs.slice(offset, offset + limit);
      res.json({ success: true, count: page.length, total: logs.length, limit, offset, auditLogs: page });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post("/api/data-files/record-audit-log", requireTerminalAuth, (req, res) => {
    try {
      const log = req.body;
      const saved = recordAuditLogToFile({
        timestamp: new Date().toLocaleTimeString(),
        type: log.type || 'INFO',
        message: log.message || '',
        symbol: log.symbol,
        tradingMode: log.tradingMode
      });
      res.json({ success: true, auditLog: saved });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Direct File Download (JSON or CSV) - Protected
  app.get("/api/data-files/download/:fileKey", requireTerminalAuth, (req, res) => {
    try {
      const { fileKey } = req.params;
      const sanitizedKey = (fileKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const format = (req.query.format as string) || 'json';
      const rawContent = getFileContentRaw(sanitizedKey);

      if (!rawContent) {
        return res.status(404).json({ success: false, message: `File ${sanitizedKey} not found.` });
      }

      if (format.toLowerCase() === 'csv') {
        const parsed = JSON.parse(rawContent);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          return res.send('No data available');
        }
        const keys = Object.keys(parsed[0]);
        const csvHeader = keys.join(',');
        const csvRows = parsed.map(row =>
          keys.map(k => {
            const val = (row as any)[k];
            if (typeof val === 'object') return `"${JSON.stringify(val).replace(/"/g, '""')}"`;
            return `"${String(val ?? '').replace(/"/g, '""')}"`;
          }).join(',')
        );
        const csvOutput = [csvHeader, ...csvRows].join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="${sanitizedKey.toLowerCase()}_export.csv"`);
        return res.send(csvOutput);
      }

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizedKey.toLowerCase()}_export.json"`);
      return res.send(rawContent);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Export Audit Report in Plain Text / Markdown format
  app.get("/api/data-files/export-markdown", requireTerminalAuth, (req, res) => {
    try {
      const md = generateAiMarkdownReport();
      const asDownload = req.query.download === 'true';
      if (asDownload) {
        res.setHeader('Content-Type', 'text/markdown');
        res.setHeader('Content-Disposition', 'attachment; filename="TRADE_JOURNAL_AUDIT.md"');
        return res.send(md);
      }
      res.json({ success: true, markdown: md });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Force Save Analysis Report to disk
  app.post("/api/data-files/save-markdown-disk", requireTerminalAuth, (req, res) => {
    try {
      const result = saveAiMarkdownReportToDisk();
      res.json({
        success: true,
        message: 'Saved TRADE_JOURNAL_AUDIT.md & ENGINE_TELEMETRY.txt to disk repository folder.',
        ...result
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Download All Logs as a Comprehensive Bundle
  app.get("/api/data-files/download-all-bundle", requireTerminalAuth, (req, res) => {
    try {
      const dataDir = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
      const bundle: Record<string, any> = {};
      // SRV-005: bound the bundle — cap the number of files included and the rows
      // taken from each array, so this cannot serialize the entire data directory.
      const MAX_BUNDLE_FILES = 25;
      let includedFiles = 0;

      // SECURITY: a support bundle is a file that leaves the machine (email,
      // issue report, analysis upload). It must never carry broker credentials or any
      // other secret, so credential/secret-bearing files are EXCLUDED by name and
      // any remaining JSON is redacted by key before serialization.
      const SENSITIVE_FILE = /(credential|secret|token|password|passwd|api[_-]?key|private[_-]?key|\.pem$|\.key$|\.p12$|service[_-]?account)/i;
      const SENSITIVE_KEY = /(secret|token|password|passwd|api[_-]?key|apikey|signature|private[_-]?key|authorization|credential|session[_-]?key|terminal[_-]?key)/i;
      const excludedSensitive: string[] = [];
      const redact = (value: unknown, key = '', depth = 0): unknown => {
        if (depth > 12) return '[TRUNCATED]';
        if (SENSITIVE_KEY.test(key)) return '[REDACTED]';
        if (Array.isArray(value)) return value.slice(-MAX_LIST_LIMIT).map((v) => redact(v, key, depth + 1));
        if (value && typeof value === 'object') {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redact(v, k, depth + 1);
          return out;
        }
        return value;
      };

      if (fs.existsSync(dataDir)) {
        const files = fs.readdirSync(dataDir);
        for (const file of files) {
          if (includedFiles >= MAX_BUNDLE_FILES) break;
          if (SENSITIVE_FILE.test(file)) { excludedSensitive.push(file); continue; }
          if (file.endsWith('.json') && !file.includes('..') && !file.startsWith('.')) {
            const resolvedPath = path.resolve(dataDir, file);
            if (resolvedPath.startsWith(dataDir)) {
              try {
                const content = fs.readFileSync(resolvedPath, 'utf-8');
                const parsed = JSON.parse(content);
                bundle[file] = redact(Array.isArray(parsed) ? parsed.slice(-MAX_LIST_LIMIT) : parsed) as any;
              } catch {
                // Unparseable file: include it only if no secret-looking key text
                // appears in it, so a malformed credential file cannot slip
                // through the JSON redaction above.
                const content = fs.readFileSync(resolvedPath, 'utf-8');
                bundle[file] = SENSITIVE_KEY.test(content) ? '[REDACTED_UNPARSEABLE_SENSITIVE_FILE]' : content;
              }
              includedFiles++;
            }
          }
        }
      }

      if (excludedSensitive.length > 0) {
        bundle['__excluded_sensitive_files__'] = {
          count: excludedSensitive.length,
          note: 'Credential/secret-bearing files are never included in a support bundle.'
        };
      }
      
      bundle['TRADE_JOURNAL_AUDIT.md'] = generateAiMarkdownReport();

      const asDownload = req.query.download === 'true';
      if (asDownload) {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="marinedrive_complete_logs_bundle_${Date.now()}.json"`);
        return res.send(JSON.stringify(bundle, null, 2));
      }

      res.json({ success: true, timestamp: Date.now(), filesCount: Object.keys(bundle).length, bundle });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
