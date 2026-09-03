// server/routes/alpacaRoutes.ts
// MarineDrive Alpaca broker routes. PAPER-ONLY by construction.
//
// Security model:
//   - All broker/runtime routes require terminal auth (`requireTerminalAuth`).
//   - Credentials are read ONLY from server env; the browser never sends keys.
//   - Live is structurally DISABLED unless `ALPACA_ENV === 'LIVE'` is explicitly set.
//   - Quotes are emitted with `source: 'ALPACA_LIVE'` so they satisfy the trusted-evidence gate.

import express from 'express';
import { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';

interface AlpacaQuoteOut {
  symbol: string;
  tradingsymbol: string;
  exchange: string;
  lastPrice: number;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePercent: number;
  volume: number;
  timestamp: string;
  bid?: number;
  ask?: number;
  bidSize?: number;
  askSize?: number;
  conditions?: string[];
  source: 'ALPACA_LIVE' | 'UNAVAILABLE';
}

function mapSnapshot(symbol: string, data: any): AlpacaQuoteOut {
  const latestTrade = data.latestTrade || {};
  const latestQuote = data.latestQuote || {};
  const dailyBar = data.dailyBar || {};
  const prevDailyBar = data.prevDailyBar || {};

  const lastPrice = Number(latestTrade.p ?? latestQuote.ap ?? dailyBar.c ?? 0);
  const prevClose = Number(prevDailyBar.c ?? dailyBar.o ?? lastPrice);
  const change = prevClose > 0 ? +(lastPrice - prevClose).toFixed(4) : 0;
  const changePercent = prevClose > 0 ? +((change / prevClose) * 100).toFixed(4) : 0;
  const ok = lastPrice > 0;

  return {
    symbol,
    tradingsymbol: symbol,
    exchange: String(latestTrade.x ?? latestQuote.ax ?? 'NASDAQ'),
    lastPrice,
    open: Number(dailyBar.o ?? lastPrice),
    high: Number(dailyBar.h ?? lastPrice),
    low: Number(dailyBar.l ?? lastPrice),
    close: prevClose,
    change,
    changePercent,
    volume: Number(dailyBar.v ?? 0),
    timestamp: latestTrade.t ? new Date(latestTrade.t).toISOString() : new Date().toISOString(),
    bid: Number(latestQuote.bp ?? 0),
    ask: Number(latestQuote.ap ?? 0),
    bidSize: Number(latestQuote.bs ?? 0),
    askSize: Number(latestQuote.as ?? 0),
    conditions: Array.isArray(latestQuote.c) ? latestQuote.c : undefined,
    source: ok ? 'ALPACA_LIVE' : 'UNAVAILABLE'
  };
}

export function registerAlpacaRoutes(
  app: express.Express,
  requireTerminalAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => void
) {
  const adapter = new AlpacaServerAdapter();

  // No-secret / config surface: redacted, never returns key values.
  app.get('/api/alpaca/config', requireTerminalAuth, (_req, res) => {
    res.json({
      configured: adapter.hasCredentials(),
      paper: adapter.isPaper,
      live: !adapter.isPaper,
      baseUrl: adapter.baseUrl,
      wsUrl: adapter.wsUrl,
      note: 'Alpaca credentials are server-side only; never transmitted to the browser.'
    });
  });

  app.get('/api/alpaca/account', requireTerminalAuth, async (_req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const acct = await adapter.getAccount();
      const gate = adapter.accountGate(acct);
      res.json({
        ok: true,
        raw: acct,
        gate: { allowed: gate.allowed, reasons: gate.reasons },
        environment: adapter.isPaper ? 'PAPER' : 'LIVE'
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca account fetch failed' });
    }
  });

  app.get('/api/alpaca/positions', requireTerminalAuth, async (_req, res) => {
    try {
      const positions = await adapter.getPositions();
      res.json({ ok: true, positions });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca positions fetch failed' });
    }
  });

  app.get('/api/alpaca/orders', requireTerminalAuth, async (req, res) => {
    try {
      const status = String(req.query.status || 'all');
      const limit = Math.min(500, Number(req.query.limit || 50) || 50);
      const orders = await adapter.getOrders(status, limit);
      res.json({ ok: true, orders });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca orders fetch failed' });
    }
  });

  app.get('/api/alpaca/quote/:symbol', requireTerminalAuth, async (req, res) => {
    try {
      const symbol = String(req.params.symbol || '').trim().toUpperCase();
      if (!symbol) return res.status(400).json({ ok: false, error: 'symbol required' });
      const snap = await adapter.getStockSnapshot(symbol);
      res.json({ ok: true, quote: mapSnapshot(symbol, snap) });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca quote fetch failed' });
    }
  });

  app.post('/api/alpaca/quotes', requireTerminalAuth, async (req, res) => {
    try {
      const raw: unknown = (req.body as any)?.symbols;
      const symbols = Array.isArray(raw) ? raw.map((s: any) => String(s)) : [];
      if (symbols.length === 0) return res.status(400).json({ ok: false, error: 'symbols[] required' });
      const snapshotMap = await adapter.getStockSnapshots(symbols);
      const quotes: AlpacaQuoteOut[] = symbols.map((s) => mapSnapshot(s.toUpperCase(), snapshotMap[s.toUpperCase()] || {}));
      res.json({ ok: true, quotes });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca snapshots fetch failed' });
    }
  });

  // PAPER-ONLY order placement (Live structurally disabled).
  app.post('/api/alpaca/order', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.isPaper) {
        return res.status(403).json({ ok: false, error: 'LIVE order placement is not enabled for MarineDrive.' });
      }
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const acct = await adapter.getAccount();
      const gate = adapter.accountGate(acct);
      if (!gate.allowed) {
        return res.status(403).json({ ok: false, error: 'Account gate blocked order', reasons: gate.reasons });
      }
      const body = (req.body || {}) as any;
      const order = await adapter.placeOrder({
        symbol: String(body.symbol),
        qty: body.qty,
        side: body.side,
        type: body.type || 'market',
        time_in_force: body.time_in_force,
        limit_price: body.limit_price,
        stop_price: body.stop_price,
        client_order_id: body.client_order_id
      });
      res.json({ ok: true, order });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca order failed' });
    }
  });

  app.post('/api/alpaca/cancel', requireTerminalAuth, async (req, res) => {
    try {
      const orderId = String((req.body as any)?.orderId || '');
      if (!orderId) return res.status(400).json({ ok: false, error: 'orderId required' });
      const cancelled = await adapter.cancelOrder(orderId);
      res.json({ ok: true, cancelled });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Alpaca cancel failed' });
    }
  });
}
