import express from "express";
import crypto from "node:crypto";
import {
  fetchAndIndexInstruments,
  resolveZerodhaInstrument,
  resolveExactOptionContract,
  getInstrumentsStatus
} from "../instrumentMaster.js";
import {
  getRiskState,
  recordOrderPlaced
} from "../riskStore.js";
import {
  calculatePortfolioGreeks,
  calculateDynamicAtmStrike,
  buildOptionChainMatrix
} from "../optionEngine.js";
import {
  isDuplicateSignal,
  isReEntryCooldownActive
} from "../telemetryStore.js";
import { getISTMarketSession } from "../marketSession.js";
import {
  recordPriceFeedErrorToFile
} from "../dataFileLogger.js";
import {
  buildComprehensiveQuotes
} from "../liveMarketData.js";
import { recordGoldenGateMetric, withTelemetrySpan } from "../telemetry.js";

export function registerZerodhaRoutes(
  app: express.Express,
  requireTerminalAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => void
) {
  const serverBrokerSession: {
    apiKey?: string;
    accessToken?: string;
    userLoginId?: string;
    connectedAt?: string;
  } = {};

  const postbackLogs: any[] = [];
  const inFlightOrderLocks = new Set<string>();

  /**
   * Resolves broker credentials with precedence: request header > request body >
   * query string > serverBrokerSession > process.env.ZERODHA_API_KEY / accessToken.
   * Returns empty strings when absent; downstream Kite calls then fail closed.
   * Never logs or returns these values.
   */
  function getBrokerCredentials(req: express.Request): { apiKey?: string; accessToken?: string } {
    const headerKey = req.headers['x-kite-api-key'] as string;
    const headerToken = req.headers['x-kite-access-token'] as string;
    const bodyKey = (req.body as any)?.apiKey;
    const bodyToken = (req.body as any)?.accessToken;
    const queryKey = (req.query as any)?.apiKey;
    const queryToken = (req.query as any)?.accessToken;

    return {
      apiKey: (headerKey || bodyKey || queryKey || serverBrokerSession.apiKey || process.env.ZERODHA_API_KEY || '').trim(),
      accessToken: (headerToken || bodyToken || queryToken || serverBrokerSession.accessToken || '').trim()
    };
  }

  // GG-020: Bounded request pacing & jittered exponential 429 backoff for Kite Connect
  let lastKiteRequestTime = 0;
  const MIN_KITE_INTERVAL_MS = 340; // ~3 requests per second limit ceiling

  /**
   * Paced Kite API fetch with jittered exponential backoff.
   * Contract: enforces >=MIN_KITE_INTERVAL_MS between requests; retries up to
   * maxRetries (2) on 429 (500+jitter, capped 2000ms) and on network errors
   * (300+jitter); parses JSON defensively (falls back to a non-JSON error shape,
   * truncated to 160 chars). Never throws — always resolves { ok, status, data }.
   */
  async function safeKiteFetch(
    url: string,
    options: any,
    retryCount: number = 0
  ): Promise<{ ok: boolean; status: number; data: any }> {
    const requestStartedAt = Date.now();
    const maxRetries = 2;
    // Request pacing
    const now = Date.now();
    const elapsed = now - lastKiteRequestTime;
    if (elapsed < MIN_KITE_INTERVAL_MS) {
      await new Promise((r) => setTimeout(r, MIN_KITE_INTERVAL_MS - elapsed));
    }
    lastKiteRequestTime = Date.now();

    try {
      const res = await fetch(url, options);
      recordGoldenGateMetric('broker_response_latency_ms', Date.now() - requestStartedAt, {
        source: 'ZERODHA_KITE',
        status: String(res.status)
      });

      // Handle 429 Too Many Requests with jittered backoff
      if (res.status === 429 && retryCount < maxRetries) {
        const jitter = Math.floor(Math.random() * 200) + 100;
        const backoffMs = Math.min(2000, (retryCount + 1) * 500 + jitter);
        await new Promise((r) => setTimeout(r, backoffMs));
        return safeKiteFetch(url, options, retryCount + 1);
      }

      const text = await res.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        const cleanText = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
        data = {
          status: "error",
          error_type: "NonJsonResponse",
          message: `Kite API returned non-JSON (${res.status} ${res.statusText}): ${cleanText || 'Gateway returned HTML error page'}`
        };
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err: any) {
      if (retryCount < maxRetries) {
        const jitter = Math.floor(Math.random() * 150) + 50;
        await new Promise((r) => setTimeout(r, 300 + jitter));
        return safeKiteFetch(url, options, retryCount + 1);
      }
      return {
        ok: false,
        status: 500,
        data: {
          status: "error",
          error_type: "NetworkError",
          message: `Network error reaching Kite API: ${err.message || 'Connection failed'}`
        }
      };
    } finally {
      if (retryCount === 0) {
        recordGoldenGateMetric('execution_latency_ms', Date.now() - requestStartedAt, { source: 'ZERODHA_KITE' });
      }
    }
  }

  // 1. Instruments Status
  app.get("/api/zerodha/instruments-status", (req, res) => {
    const status = getInstrumentsStatus();
    res.json({
      success: true,
      count: status.count,
      lastFetchedAt: status.lastFetchedAt,
      isReady: status.isReady
    });
  });

  // Diagnostic Endpoint: Check resolution of any instrument
  app.get("/api/zerodha/resolve-instrument", (req, res) => {
    const symbol = (req.query.symbol as string) || "";
    const exchange = (req.query.exchange as string) || "";
    const resolved = resolveZerodhaInstrument(symbol, exchange);
    const status = getInstrumentsStatus();
    res.json({
      query: { symbol, exchange },
      resolved,
      masterStatus: status
    });
  });

  // Outbound Egress IP & Network Config
  app.get("/api/zerodha/ip", async (req, res) => {
    let ipv4 = "";
    let ipv6 = "";
    let detectionError = "";

    try {
      const r4 = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(3000) });
      if (r4.ok) {
        const d4 = await r4.json();
        ipv4 = (d4.ip || "").trim();
      }
    } catch (e: any) {
      if (!ipv4) detectionError = `Primary IPv4 probe failed: ${e?.message || 'unknown'}`;
    }

    if (!ipv4) {
      try {
        const r4Alt = await fetch("https://checkip.amazonaws.com", { signal: AbortSignal.timeout(3000) });
        if (r4Alt.ok) {
          const textIp = (await r4Alt.text()).trim();
          if (/^(\d{1,3}\.){3}\d{1,3}$/.test(textIp)) {
            ipv4 = textIp;
          }
        }
      } catch (e: any) {
        detectionError = `Alternate IPv4 probe failed: ${e?.message || 'unknown'}`;
      }
    }

    try {
      const r6 = await fetch("https://api6.ipify.org?format=json", { signal: AbortSignal.timeout(3000) });
      if (r6.ok) {
        const d6 = await r6.json();
        ipv6 = (d6.ip || "").trim();
      }
    } catch (e: any) {
      if (!ipv6) detectionError = `IPv6 probe failed: ${e?.message || 'unknown'}`;
    }

    if (!ipv4 && !ipv6) {
      detectionError = `Outbound egress IP detection failed: ${detectionError || 'no IP resolved'}. Please verify internet connectivity.`;
    }

    const staticConfiguredIpv4 = process.env.ZERODHA_STATIC_EGRESS_IPV4 || "";
    const isEgressMatchingStatic = !!(staticConfiguredIpv4 && ipv4 && ipv4 === staticConfiguredIpv4);

    const publicIp = ipv4 || ipv6 || "UNAVAILABLE";
    const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').toString().split(',')[0].trim();
    const rawProto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').toString().split(',')[0].trim();
    const isSecureHost = hostHeader.includes('run.app') || hostHeader.includes('appspot.com') || hostHeader.includes('ai.studio') || rawProto === 'https';
    const protoHeader = isSecureHost ? 'https' : rawProto;
    const baseUrl = `${protoHeader}://${hostHeader}`;

    res.json({
      success: !detectionError,
      error: detectionError || undefined,
      publicIp,
      ipv4: ipv4 || "",
      ipv6: ipv6 || "",
      staticConfiguredIpv4,
      isEgressMatchingStatic,
      subnetHint: ipv6 ? `${ipv6.split(':').slice(0, 4).join(':')}::/64` : "",
      clientIp: req.headers['x-forwarded-for'] || req.socket.remoteAddress || publicIp,
      redirectUrl: `${baseUrl}/`,
      postbackUrl: `${baseUrl}/api/zerodha/postback`,
      host: hostHeader,
      environment: process.env.NODE_ENV || 'development'
    });
  });

  // Zerodha Postback Webhook Endpoint
  app.post("/api/zerodha/postback", (req, res) => {
    const postbackItem = {
      id: `pb-${Date.now()}`,
      receivedAt: new Date().toISOString(),
      payload: req.body,
      query: req.query
    };
    postbackLogs.unshift(postbackItem);
    if (postbackLogs.length > 50) postbackLogs.pop();
    console.log("Zerodha Postback Event Received:", JSON.stringify(postbackItem));
    res.json({ status: "success", received: true });
  });

  app.get("/api/zerodha/postback-logs", (req, res) => {
    res.json({ success: true, count: postbackLogs.length, logs: postbackLogs });
  });

  // Check active server-side broker session
  app.get("/api/zerodha/session", (req, res) => {
    const hasSession = Boolean(serverBrokerSession.apiKey && serverBrokerSession.accessToken);
    res.json({
      success: true,
      hasSession,
      apiKey: serverBrokerSession.apiKey || '',
      accessToken: serverBrokerSession.accessToken || '',
      userLoginId: serverBrokerSession.userLoginId || '',
      connectedAt: serverBrokerSession.connectedAt || ''
    });
  });

  // Zerodha Kite API Token Exchange
  app.post("/api/zerodha/connect", requireTerminalAuth, async (req, res) => {
    try {
      const { apiKey: bodyKey, apiSecret: bodySecret, requestToken } = req.body;
      const apiKey = (bodyKey || process.env.ZERODHA_API_KEY || "").trim();
      const apiSecret = (bodySecret || process.env.ZERODHA_API_SECRET || "").trim();

      if (!apiKey || !requestToken) {
        return res.status(400).json({
          success: false,
          message: "API Key and Request Token are required. Please click 'Log In With Zerodha Kite' or provide your API Key."
        });
      }

      if (!apiSecret) {
        return res.status(400).json({
          success: false,
          errorType: "MissingApiSecret",
          message: "API Secret is required to generate the Kite Connect session checksum. Please enter your API Secret in 'API KEYS & IP CONFIG' and try again."
        });
      }

      const checksumInput = apiKey + requestToken + apiSecret;
      const checksum = crypto.createHash("sha256").update(checksumInput).digest("hex");

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/session/token", {
        method: "POST",
        headers: {
          "X-Kite-Version": "3",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          api_key: apiKey,
          request_token: requestToken,
          checksum: checksum
        })
      });

      if (data.status === "success" && data.data) {
        serverBrokerSession.apiKey = apiKey;
        serverBrokerSession.accessToken = data.data.access_token;
        serverBrokerSession.userLoginId = data.data.user_id || "ZERODHA_LIVE_USER";
        serverBrokerSession.connectedAt = new Date().toISOString();

        return res.json({
          success: true,
          accessToken: data.data.access_token,
          userLoginId: data.data.user_id || "ZERODHA_LIVE_USER",
          userName: data.data.user_name || "Zerodha Trader",
          brokerageAccount: "ZERODHA_KITE_LIVE",
          message: "Successfully connected to Zerodha Kite API!"
        });
      } else {
        return res.status(400).json({
          success: false,
          errorType: data.error_type || "ZerodhaApiError",
          message: data.message || "Zerodha session token exchange failed. Check your API Key & Secret on developers.kite.trade."
        });
      }
    } catch (err: any) {
      console.error("Zerodha connection error:", err);
      return res.status(500).json({
        success: false,
        message: `Zerodha API Gateway Error: ${err.message || 'Unable to contact api.kite.trade'}`
      });
    }
  });

  // Zerodha Ping / Health
  app.post("/api/zerodha/ping", async (req, res) => {
    const startTime = Date.now();
    try {
      const { apiKey, accessToken } = getBrokerCredentials(req);

      if (!apiKey || !accessToken) {
        return res.json({
          success: false,
          isValid: false,
          status: 'NOT_CONFIGURED',
          latencyMs: 0,
          message: 'Zerodha API credentials not configured. Please log in with Kite.',
          expiresAtFormatted: '06:00 AM IST (Daily Reset)',
          checkedAt: new Date().toLocaleTimeString()
        });
      }

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/user/profile", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      const latencyMs = Date.now() - startTime;

      if (data.status === "success" && data.data) {
        return res.json({
          success: true,
          isValid: true,
          status: 'ACTIVE',
          latencyMs: Math.max(1, latencyMs),
          userId: data.data.user_id,
          userName: data.data.user_name || data.data.user_shortname || 'Trader',
          userEmail: data.data.email,
          broker: data.data.broker || 'ZERODHA',
          expiresAtFormatted: '06:00 AM IST (Daily Reset)',
          checkedAt: new Date().toLocaleTimeString(),
          message: `Zerodha Kite session verified active. Ping latency: ${latencyMs}ms`
        });
      } else {
        return res.json({
          success: false,
          isValid: false,
          status: 'EXPIRED',
          latencyMs,
          message: data.message || 'Zerodha session has expired or token is invalid. Please re-authenticate with Kite.',
          expiresAtFormatted: 'Expired',
          checkedAt: new Date().toLocaleTimeString()
        });
      }
    } catch (err: any) {
      const latencyMs = Date.now() - startTime;
      return res.json({
        success: false,
        isValid: false,
        status: 'EXPIRED',
        latencyMs,
        message: `Kite Connection Error: ${err.message || 'Unable to contact Kite API'}`,
        expiresAtFormatted: 'Unknown',
        checkedAt: new Date().toLocaleTimeString()
      });
    }
  });

  // Zerodha Account Margins
  const marginsHandler = async (req: express.Request, res: express.Response) => {
    try {
      const apiKey = req.body?.apiKey || (req.query.apiKey as string) || "";
      const accessToken = req.body?.accessToken || (req.query.accessToken as string) || "";

      if (!apiKey || !accessToken) {
        return res.json({
          success: false,
          availableCash: 0,
          availableMargin: 0,
          usedMargin: 0,
          message: "Zerodha API credentials not configured."
        });
      }

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/user/margins", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (data.status === "success" && data.data) {
        const equity = data.data.equity || {};
        const commodity = data.data.commodity || {};
        const availableCash = Number(equity.available?.cash || equity.net || 0);
        const availableMargin = Number(equity.net || equity.available?.live_balance || availableCash);
        const usedMargin = Number(equity.utilised?.debits || 0);
        const span = Number(equity.utilised?.span || 0);
        const exposure = Number(equity.utilised?.exposure || 0);
        const optionPremium = Number(equity.utilised?.option_premium || 0);

        return res.json({
          success: true,
          equity: {
            enabled: equity.enabled !== false,
            net: availableMargin,
            availableCash: +availableCash.toFixed(2),
            availableMargin: +availableMargin.toFixed(2),
            usedMargin: +usedMargin.toFixed(2),
            span: +span.toFixed(2),
            exposure: +exposure.toFixed(2),
            optionPremium: +optionPremium.toFixed(2),
            collateral: Number(equity.available?.collateral || 0)
          },
          commodity: {
            enabled: commodity.enabled !== false,
            net: Number(commodity.net || 0)
          },
          fetchedAt: new Date().toLocaleTimeString()
        });
      } else {
        return res.json({
          success: false,
          availableCash: 0,
          availableMargin: 0,
          usedMargin: 0,
          message: data.message || "Failed to fetch live margins from Zerodha."
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        availableCash: 0,
        availableMargin: 0,
        usedMargin: 0,
        message: err.message || "Error querying Zerodha margins"
      });
    }
  };

  app.get("/api/zerodha/margins", marginsHandler);
  app.post("/api/zerodha/margins", marginsHandler);

  // Validate Pre-Trade
  app.post("/api/zerodha/validate-pre-trade", requireTerminalAuth, async (req, res) => {
    try {
      const {
        tradingsymbol,
        exchange = 'NFO',
        price = 0,
        liveLtp = 0
      } = req.body;

      const riskState = getRiskState();

      if (riskState.isServerKillSwitchActive) {
        return res.json({
          approved: false,
          reason: 'SERVER_KILL_SWITCH_ACTIVE',
          message: 'Server Kill Switch is engaged. All trading is halted.'
        });
      }

      if (price <= 0 && liveLtp <= 0) {
        return res.json({
          approved: false,
          reason: 'INVALID_PRICE',
          message: 'Price must be greater than zero.'
        });
      }

      return res.json({
        approved: true,
        message: 'Pre-trade parameters validated.'
      });
    } catch (err: any) {
      return res.status(500).json({ approved: false, message: err.message });
    }
  });

  // Reconcile Endpoint
  app.post("/api/zerodha/reconcile", requireTerminalAuth, async (req, res) => {
    await withTelemetrySpan('goldengate.broker.reconciliation', {
      stage: 'broker_reconciliation',
      source: 'ZERODHA_KITE'
    }, async () => {
    try {
      const { apiKey, accessToken } = req.body;
      if (!apiKey || !accessToken) {
        recordGoldenGateMetric('reconciliation_failures', 1, { source: 'ZERODHA_KITE', reason: 'MISSING_SESSION' });
        return res.status(401).json({ success: false, message: "Zerodha credentials required." });
      }

      const { ok: posOk, data: posData } = await safeKiteFetch("https://api.kite.trade/portfolio/positions", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      const { ok: ordOk, data: ordData } = await safeKiteFetch("https://api.kite.trade/orders", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (!posOk || !ordOk || posData.status !== 'success' || ordData.status !== 'success' ||
          !Array.isArray(posData.data?.net) || !Array.isArray(ordData.data)) {
        recordGoldenGateMetric('reconciliation_failures', 1, { source: 'ZERODHA_KITE', reason: 'BROKER_UNAVAILABLE' });
        return res.status(502).json({ success: false, message: 'Broker reconciliation unavailable; no empty-book inference permitted.' });
      }
      const netPositions = posData.data.net;
      const orders = ordOk && ordData.status === "success" ? (ordData.data || []) : [];

      let totalRealizedPnl = 0;
      let totalUnrealizedPnl = 0;
      for (const p of netPositions) {
        totalRealizedPnl += Number(p.pnl) || 0;
        totalUnrealizedPnl += Number(p.m2m) || 0;
      }

      const greeks = calculatePortfolioGreeks(netPositions.map((p: any) => ({
        tradingsymbol: p.tradingsymbol,
        quantity: p.quantity,
        currentPrice: p.last_price || p.close_price
      })));

      res.json({
        success: true,
        reconciledAt: new Date().toISOString(),
        positionsCount: netPositions.length,
        openPositionsCount: netPositions.filter((p: any) => p.quantity !== 0).length,
        ordersCount: orders.length,
        totalRealizedPnlINR: +totalRealizedPnl.toFixed(2),
        totalUnrealizedPnlINR: +totalUnrealizedPnl.toFixed(2),
        portfolioGreeks: greeks,
        positions: netPositions,
        orders: orders.slice(-20)
      });
    } catch (err: any) {
      recordGoldenGateMetric('reconciliation_failures', 1, { source: 'ZERODHA_KITE', reason: 'BROKER_EXCEPTION' });
      res.status(500).json({ success: false, message: err.message });
    }
    });
  });

  // Execute Order Endpoint
  app.post("/api/zerodha/execute-order", requireTerminalAuth, async (req, res) => {
    await withTelemetrySpan('goldengate.order.submission', {
      mode: req.body?.is_paper || req.body?.execution_mode === 'PAPER_SHADOW' ? 'SHADOW' : 'LIVE',
      strategyVersion: req.body?.strategyVersion,
      underlying: req.body?.underlying,
      instrument: req.body?.tradingsymbol,
      candidateId: req.body?.candidateId,
      orderId: req.body?.orderId,
      stage: 'order_submission',
      source: 'ZERODHA_KITE'
    }, async () => {
    try {
      const {
        apiKey,
        accessToken,
        tradingsymbol,
        exchange = "NFO",
        transaction_type = "BUY",
        quantity = 50,
        order_type = "LIMIT",
        product = "MIS",
        price = 0,
        stoploss = 0,
        trigger_price = 0,
        slippage_guard = true,
        slippage_buffer_pct = 0.5,
        is_amo = false,
        signal_id,
        execution_mode = "ZERODHA_KITE",
        is_paper = false
      } = req.body;

      const isPaperTrading = is_paper || execution_mode === 'PAPER_SHADOW';

      if (!isPaperTrading && (!apiKey || !accessToken)) {
        recordGoldenGateMetric('trades_rejected', 1, { mode: 'LIVE', reason: 'MISSING_SESSION', source: 'ZERODHA_KITE' });
        return res.status(401).json({
          success: false,
          errorType: "NoZerodhaSession",
          rejectionCode: "UNAUTHORIZED_RISK_COMMAND",
          message: "Zerodha Session Disconnected. Please authenticate with Kite to route live orders."
        });
      }

      if (!tradingsymbol) {
        recordGoldenGateMetric('trades_rejected', 1, { mode: isPaperTrading ? 'SHADOW' : 'LIVE', reason: 'MISSING_TRADING_SYMBOL' });
        return res.status(400).json({
          success: false,
          errorType: "MISSING_TRADING_SYMBOL",
          message: "Trading symbol is required for execution."
        });
      }

      const riskState = getRiskState();
      if (riskState.isServerKillSwitchActive) {
        recordGoldenGateMetric('trades_rejected', 1, { mode: isPaperTrading ? 'SHADOW' : 'LIVE', reason: 'SERVER_KILL_SWITCH_ACTIVE' });
        return res.status(403).json({
          success: false,
          errorType: 'SERVER_KILL_SWITCH_ACTIVE',
          rejectionCode: 'SERVER_KILL_SWITCH_ACTIVE',
          message: `Execution blocked: Emergency Server Kill Switch is active (${riskState.killSwitchReason || 'Manual Engaged'}). All order routing is locked.`
        });
      }

      if (signal_id && isDuplicateSignal(signal_id)) {
        recordGoldenGateMetric('trades_rejected', 1, { mode: isPaperTrading ? 'SHADOW' : 'LIVE', reason: 'DUPLICATE_SIGNAL' });
        return res.status(409).json({
          success: false,
          errorType: 'DUPLICATE_SIGNAL_IDEMPOTENT',
          rejectionCode: 'DUPLICATE_SIGNAL_IDEMPOTENT',
          message: `Duplicate Signal: Order for signal '${signal_id}' was already executed or is in-flight.`
        });
      }

      const cooldownCheck = isReEntryCooldownActive(tradingsymbol, transaction_type);
      if (cooldownCheck.active) {
        recordGoldenGateMetric('trades_rejected', 1, { mode: isPaperTrading ? 'SHADOW' : 'LIVE', reason: 'REENTRY_COOLDOWN' });
        return res.status(429).json({
          success: false,
          errorType: 'REENTRY_COOLDOWN_ACTIVE',
          rejectionCode: 'REENTRY_COOLDOWN_ACTIVE',
          message: `Re-Entry Cooldown Active: Stop-Loss was recently triggered on ${tradingsymbol}. Waiting ${cooldownCheck.remainingMins}m before re-entering.`
        });
      }

      if (getInstrumentsStatus().count === 0) {
        await fetchAndIndexInstruments();
      }

      const resolvedInst = resolveZerodhaInstrument(tradingsymbol, exchange);
      const effectiveExchange = resolvedInst?.exchange || exchange;
      const effectiveTradingsymbol = resolvedInst?.tradingsymbol || tradingsymbol;
      const effectiveProduct = product;
      const effectiveOrderType = order_type;
      const effectivePrice = Number(price) || 0;
      const contractLotSize = resolvedInst?.lot_size || (tradingsymbol.includes('NIFTY') ? 65 : 1);

      recordOrderPlaced();

      if (isPaperTrading) {
        const shadowOrderId = `SHADOW-${Date.now()}`;
        recordGoldenGateMetric('trades_entered', 1, {
          mode: 'SHADOW',
          strategyVersion: req.body?.strategyVersion,
          underlying: req.body?.underlying,
          instrumentClass: effectiveProduct
        });
        return res.json({
          success: true,
          orderId: shadowOrderId,
          status: "COMPLETE",
          tradingsymbol: effectiveTradingsymbol,
          transactionType: transaction_type,
          quantity,
          lotSize: contractLotSize,
          price: effectivePrice,
          message: `Shadow order placed successfully. ID: ${shadowOrderId}`
        });
      }

      // Live Kite Order Placement
      const p = new URLSearchParams({
        tradingsymbol: effectiveTradingsymbol,
        exchange: effectiveExchange,
        transaction_type,
        order_type: effectiveOrderType,
        quantity: String(quantity),
        product: effectiveProduct,
        validity: "DAY"
      });
      if (effectivePrice > 0) {
        p.append("price", effectivePrice.toFixed(2));
      }
      if (trigger_price > 0) {
        p.append("trigger_price", Number(trigger_price).toFixed(2));
      }

      const { ok: kiteOk, data: kiteData } = await safeKiteFetch("https://api.kite.trade/orders/regular", {
        method: "POST",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: p
      });

      if (kiteData.status === "success" && kiteData.data?.order_id) {
        recordGoldenGateMetric('trades_entered', 1, {
          mode: 'LIVE',
          strategyVersion: req.body?.strategyVersion,
          underlying: req.body?.underlying,
          instrumentClass: effectiveProduct
        });
        return res.json({
          success: true,
          orderId: kiteData.data.order_id,
          status: "COMPLETE",
          tradingsymbol: effectiveTradingsymbol,
          transactionType: transaction_type,
          quantity,
          lotSize: contractLotSize,
          price: effectivePrice,
          message: `Order submitted to Zerodha Kite. ID: ${kiteData.data.order_id}`
        });
      } else {
        recordGoldenGateMetric('broker_errors', 1, {
          mode: 'LIVE',
          source: 'ZERODHA_KITE',
          reason: kiteData.error_type || 'ORDER_REJECTED'
        });
        return res.status(400).json({
          success: false,
          errorType: "ZerodhaOrderError",
          message: kiteData.message || "Zerodha order placement failed."
        });
      }
    } catch (err: any) {
      recordGoldenGateMetric('broker_errors', 1, {
        mode: req.body?.is_paper || req.body?.execution_mode === 'PAPER_SHADOW' ? 'SHADOW' : 'LIVE',
        source: 'ZERODHA_KITE',
        reason: 'ORDER_EXCEPTION'
      });
      return res.status(500).json({
        success: false,
        errorType: "InternalServerError",
        message: err.message || "Failed to route order to Zerodha Kite."
      });
    }
    });
  });

  // Fetch Positions
  app.post("/api/zerodha/positions", async (req, res) => {
    try {
      const apiKey = req.body?.apiKey || (req.query.apiKey as string) || "";
      const accessToken = req.body?.accessToken || (req.query.accessToken as string) || "";

      if (!apiKey || !accessToken) {
        return res.status(400).json({
          success: false,
          message: "Zerodha session credentials required."
        });
      }

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/portfolio/positions", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (data.status === "success" && data.data) {
        return res.json({
          success: true,
          net: data.data.net || [],
          day: data.data.day || []
        });
      } else {
        return res.status(400).json({
          success: false,
          message: data.message || "Failed to fetch positions from Zerodha Kite."
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message || "Failed to communicate with Zerodha Kite Portfolio API"
      });
    }
  });

  // Fetch Orders
  app.post("/api/zerodha/orders", async (req, res) => {
    try {
      const apiKey = req.body?.apiKey || (req.query.apiKey as string) || "";
      const accessToken = req.body?.accessToken || (req.query.accessToken as string) || "";

      if (!apiKey || !accessToken) {
        return res.status(400).json({
          success: false,
          message: "Zerodha session credentials required."
        });
      }

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/orders", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (data.status === "success" && Array.isArray(data.data)) {
        return res.json({
          success: true,
          orders: data.data
        });
      } else {
        return res.status(400).json({
          success: false,
          message: data.message || "Failed to fetch order book from Zerodha Kite."
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message || "Failed to communicate with Zerodha Kite Orders API"
      });
    }
  });

  // Order Status Handler
  const orderStatusHandler = async (req: express.Request, res: express.Response) => {
    try {
      const orderId = (req.query.orderId as string) || (req.body?.orderId as string) || "";
      const creds = getBrokerCredentials(req);
      const apiKey = creds.apiKey;
      const accessToken = creds.accessToken;

      if (!orderId) {
        return res.status(400).json({ success: false, message: "orderId is required" });
      }

      if (orderId.startsWith("SHADOW-") || orderId.startsWith("paper-ord-") || orderId.startsWith("ord-shd-")) {
        return res.json({
          success: true,
          orderId,
          status: "COMPLETE",
          filledQuantity: Number(req.query.quantity || req.body?.quantity) || 1,
          averagePrice: Number(req.query.price || req.body?.price) || 100,
          statusMessage: "Shadow order executed"
        });
      }

      if (!apiKey || !accessToken) {
        return res.status(400).json({ success: false, message: "Zerodha credentials required" });
      }

      const { ok, data } = await safeKiteFetch(`https://api.kite.trade/orders/${orderId}`, {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (ok && data?.status === "success" && Array.isArray(data?.data)) {
        const history = data.data;
        const latest = history[history.length - 1] || {};
        return res.json({
          success: true,
          orderId,
          status: latest.status || "OPEN",
          filledQuantity: Number(latest.filled_quantity) || 0,
          pendingQuantity: Number(latest.pending_quantity) || 0,
          averagePrice: Number(latest.average_price) || 0,
          statusMessage: latest.status_message || latest.status,
          tradingsymbol: latest.tradingsymbol,
          exchange: latest.exchange,
          order: latest
        });
      } else {
        return res.status(400).json({
          success: false,
          message: data?.message || `Unable to fetch order ${orderId} status from Kite API.`
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message || "Failed to check order status."
      });
    }
  };

  app.get("/api/zerodha/order-status", orderStatusHandler);
  app.post("/api/zerodha/order-status", orderStatusHandler);

  // Trades
  app.post("/api/zerodha/trades", async (req, res) => {
    try {
      const { apiKey, accessToken } = getBrokerCredentials(req);

      if (!apiKey || !accessToken) {
        return res.status(400).json({
          success: false,
          message: "Zerodha session credentials required to fetch tradebook."
        });
      }

      const { ok, status, data } = await safeKiteFetch("https://api.kite.trade/trades", {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (data.status === "success" && Array.isArray(data.data)) {
        return res.json({
          success: true,
          trades: data.data
        });
      } else {
        return res.status(400).json({
          success: false,
          message: data.message || "Failed to fetch tradebook from Zerodha."
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message || "Failed to communicate with Zerodha Kite Trades API"
      });
    }
  });

  function formatKiteInstrumentKey(sym: string): string {
    const clean = (sym || '').trim();
    if (!clean) return '';
    if (clean.includes(':')) return clean;

    const upper = clean.toUpperCase();
    if (upper === 'NIFTY 50' || upper === 'NIFTY' || upper === 'NIFTY50') return 'NSE:NIFTY 50';
    if (upper === 'NIFTY BANK' || upper === 'BANKNIFTY' || upper === 'BANK NIFTY') return 'NSE:NIFTY BANK';
    if (upper === 'FINNIFTY' || upper === 'NIFTY FIN SERVICE') return 'NSE:FINNIFTY';
    if (upper === 'MIDCPNIFTY' || upper === 'NIFTY MID SELECT') return 'NSE:MIDCPNIFTY';
    if (upper === 'SENSEX' || upper === 'BSE SENSEX') return 'BSE:SENSEX';
    if (upper === 'BANKEX') return 'BSE:BANKEX';
    if (upper === 'INDIA VIX' || upper === 'INDIAVIX' || upper === 'VIX') return 'NSE:INDIA VIX';

    const resolved = resolveZerodhaInstrument(clean);
    if (resolved && resolved.exchange && resolved.tradingsymbol) {
      return `${resolved.exchange}:${resolved.tradingsymbol}`;
    }

    if (/(?:CE|PE|FUT|\d{4,5})/i.test(clean)) {
      const isBse = /SENSEX|BANKEX/i.test(clean);
      return `${isBse ? 'BFO' : 'NFO'}:${clean.replace(/\s+/g, '')}`;
    }

    return `NSE:${clean.replace(/\s+/g, '')}`;
  }

  // Quotes Handler
  const quotesHandler = async (req: express.Request, res: express.Response) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const creds = getBrokerCredentials(req);
      const apiKey = creds.apiKey;
      const accessToken = creds.accessToken;
      const instrumentsParam = req.query.instruments || req.body?.instruments;
      const rawList = Array.isArray(instrumentsParam)
        ? instrumentsParam
        : typeof instrumentsParam === 'string'
        ? instrumentsParam.split(',').map((s) => s.trim())
        : [];

      if (apiKey && accessToken) {
        try {
          const coreIndices = [
            'NSE:NIFTY 50',
            'NSE:NIFTY BANK',
            'NSE:FINNIFTY',
            'BSE:SENSEX',
            'NSE:INDIA VIX'
          ];
          const symbolAliases: Record<string, string[]> = {};
          rawList.forEach((inst: string) => {
            const formatted = formatKiteInstrumentKey(inst);
            if (formatted) {
              if (!symbolAliases[formatted]) symbolAliases[formatted] = [];
              symbolAliases[formatted].push(inst);
            }
          });

          const formattedSymbols = Array.from(new Set([
            ...coreIndices,
            ...rawList.map((inst: string) => formatKiteInstrumentKey(inst))
          ].filter(Boolean))).slice(0, 350);

          const params = new URLSearchParams();
          formattedSymbols.forEach((inst: string) => params.append('i', inst));
          const { ok, data } = await safeKiteFetch(`https://api.kite.trade/quote?${params.toString()}`, {
            method: 'GET',
            headers: {
              'X-Kite-Version': '3',
              'Authorization': `token ${apiKey}:${accessToken}`
            },
            signal: AbortSignal.timeout(8000)
          });

          if (ok && data?.status === 'success' && data.data) {
            const fetchedQuotes: Record<string, any> = {};
            const spotIndices: Record<string, number> = {};
            for (const [key, item] of Object.entries(data.data as Record<string, any>)) {
              const lastPrice = Number(item.last_price || 0);
              const symbolOnly = key.includes(':') ? key.split(':')[1] : key;
              const exchange = key.includes(':') ? key.split(':')[0] : undefined;
              const resolvedInstrument = resolveZerodhaInstrument(symbolOnly, exchange);
              const verifiedLotSize = resolvedInstrument &&
                String(resolvedInstrument.token) === String(item.instrument_token)
                ? resolvedInstrument.lot_size
                : undefined;

              const quotePayload = {
                exchange: verifiedLotSize ? resolvedInstrument?.exchange : exchange,
                tradingsymbol: verifiedLotSize ? resolvedInstrument?.tradingsymbol : undefined,
                underlying: verifiedLotSize ? resolvedInstrument?.name : undefined,
                expiry: verifiedLotSize ? resolvedInstrument?.expiry : undefined,
                strike: verifiedLotSize ? resolvedInstrument?.strike : undefined,
                instrumentType: verifiedLotSize ? resolvedInstrument?.instrument_type : undefined,
                timestampMs: Date.now(),
                instrumentToken: item.instrument_token,
                lotSize: verifiedLotSize,
                lastPrice,
                volume: item.volume || 0,
                oi: item.oi || 0,
                depth: item.depth || null,
                ohlc: item.ohlc || null,
                source: 'ZERODHA_KITE_LIVE',
                isLtpAvailable: lastPrice > 0
              };

              fetchedQuotes[key] = quotePayload;
              fetchedQuotes[symbolOnly] = quotePayload;
              fetchedQuotes[symbolOnly.replace(/\s+/g, '')] = quotePayload;
              if (resolvedInstrument?.tradingsymbol) {
                fetchedQuotes[resolvedInstrument.tradingsymbol] = quotePayload;
              }

              // Also populate any original requested aliases for this key
              const aliases = [
                ...(symbolAliases[key] || []),
                ...(symbolAliases[symbolOnly] || []),
                ...(resolvedInstrument?.tradingsymbol ? (symbolAliases[resolvedInstrument.tradingsymbol] || []) : [])
              ];
              for (const alias of aliases) {
                fetchedQuotes[alias] = quotePayload;
                fetchedQuotes[alias.replace(/\s+/g, '')] = quotePayload;
              }

              if (key === 'NSE:NIFTY 50' || symbolOnly === 'NIFTY 50' || symbolOnly === 'NIFTY') spotIndices['NIFTY 50'] = lastPrice;
              if (key === 'NSE:NIFTY BANK' || symbolOnly === 'NIFTY BANK' || symbolOnly === 'BANKNIFTY') spotIndices['NIFTY BANK'] = lastPrice;
              if (key === 'NSE:FINNIFTY' || symbolOnly === 'FINNIFTY') spotIndices['FINNIFTY'] = lastPrice;
              if (key === 'BSE:SENSEX' || symbolOnly === 'SENSEX') spotIndices['SENSEX'] = lastPrice;
              if (key === 'NSE:INDIA VIX' || symbolOnly === 'INDIA VIX') spotIndices['INDIA VIX'] = lastPrice;
            }

            const comprehensive = buildComprehensiveQuotes(rawList, fetchedQuotes);
            return res.json({
              success: true,
              source: 'ZERODHA_KITE_LIVE',
              quotes: comprehensive.quotes,
              spotIndices: { ...comprehensive.spotIndices, ...spotIndices },
              dataTimestampMs: Date.now(),
              isLtpAvailable: true,
              message: 'Verified real-time quotes retrieved directly from Zerodha Kite API.'
            });
          } else {
            console.warn('Kite quote response not successful:', data?.message || data);
            return res.json({
              success: false,
              source: 'UNAVAILABLE',
              quotes: buildComprehensiveQuotes(rawList, {}).quotes,
              spotIndices: {},
              dataTimestampMs: 0,
              isLtpAvailable: false,
              message: data?.message || 'Zerodha Kite rejected quote request (invalid token or session expired).'
            });
          }
        } catch (kiteErr: any) {
          console.warn('Zerodha Kite Live Quote fetch failed:', kiteErr.message);
          recordPriceFeedErrorToFile({
            timestamp: new Date().toLocaleTimeString(),
            source: 'ZERODHA_KITE',
            errorMessage: kiteErr.message || 'Kite quote request network failure',
            recoveryAction: 'Marked prices as UNAVAILABLE (Fail Closed)',
            impactLevel: 'HIGH'
          });
        }
      }

      const comprehensive = buildComprehensiveQuotes(rawList, {});
      return res.json({
        success: false,
        source: 'UNAVAILABLE',
        quotes: comprehensive.quotes,
        spotIndices: comprehensive.spotIndices,
        dataTimestampMs: 0,
        isLtpAvailable: false,
        message: 'LTP UNAVAILABLE: Active Zerodha Kite session required.'
      });
    } catch (err: any) {
      const comprehensive = buildComprehensiveQuotes([], {});
      return res.status(500).json({
        success: false,
        source: 'UNAVAILABLE',
        quotes: comprehensive.quotes,
        spotIndices: {},
        isLtpAvailable: false,
        message: `Quote Server Error: ${err.message}`
      });
    }
  };

  app.get("/api/zerodha/quotes", quotesHandler);
  app.post("/api/zerodha/quotes", quotesHandler);
  app.get("/api/quotes", quotesHandler);
  app.post("/api/quotes", quotesHandler);

  // Option Chain Handler
  const optionChainHandler = async (req: express.Request, res: express.Response) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const creds = getBrokerCredentials(req);
      const apiKey = creds.apiKey;
      const accessToken = creds.accessToken;
      const underlying = (req.query.underlying as string || req.body?.underlying as string || "NIFTY").toUpperCase();
      const strikesCount = Number(req.query.strikesCount || req.body?.strikesCount) || 7;
      let spotPrice = Number(req.query.spotPrice || req.body?.spotPrice) || 0;

      if (!apiKey || !accessToken) {
        return res.status(400).json({
          success: false,
          source: 'UNAVAILABLE',
          message: 'Active Zerodha Kite session required. Option Chain fails closed when disconnected.'
        });
      }

      let liveQuotes: Record<string, any> = {};
      try {
        const spotSym = underlying === 'NIFTY' ? 'NSE:NIFTY 50' : underlying === 'BANKNIFTY' ? 'NSE:NIFTY BANK' : `NSE:${underlying}`;
        const { ok, data } = await safeKiteFetch(`https://api.kite.trade/quote?i=${encodeURIComponent(spotSym)}`, {
          method: 'GET',
          headers: {
            'X-Kite-Version': '3',
            'Authorization': `token ${apiKey}:${accessToken}`
          },
          signal: AbortSignal.timeout(4000)
        });

        if (ok && data?.status === 'success' && data.data?.[spotSym]) {
          spotPrice = data.data[spotSym].last_price || spotPrice;
        }
      } catch (spotErr: any) {
        console.warn('[Option Chain] Spot quote fetch failed:', spotErr.message);
      }

      if (spotPrice <= 0) {
        return res.status(400).json({
          success: false,
          source: 'UNAVAILABLE',
          message: `Unable to retrieve live spot price for ${underlying}.`
        });
      }

      const matrix = buildOptionChainMatrix(underlying, spotPrice, strikesCount, liveQuotes);
      return res.json({
        success: true,
        source: Object.keys(liveQuotes).length > 0 ? 'ZERODHA_KITE_LIVE' : 'CALCULATED_BLACK_SCHOLES',
        isExecutionVerified: Object.keys(liveQuotes).length > 0,
        data: matrix
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        source: 'UNAVAILABLE',
        message: err.message || 'Option chain generation failed.'
      });
    }
  };

  app.get("/api/zerodha/option-chain", optionChainHandler);
  app.post("/api/zerodha/option-chain", optionChainHandler);

  // Historical Candles Handler
  app.get("/api/zerodha/historical", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const creds = getBrokerCredentials(req);
      const apiKey = creds.apiKey;
      const accessToken = creds.accessToken;
      const symbol = (req.query?.symbol as string) || "NIFTY 50";
      const interval = (req.query?.interval as string) || "5minute";
      const days = Number(req.query?.days) || 2;

      if (!apiKey || !accessToken) {
        return res.status(400).json({
          success: false,
          source: 'UNAVAILABLE',
          message: "Zerodha session required for historical candles."
        });
      }

      let token = "";
      const resolved = resolveZerodhaInstrument(symbol || "NIFTY 50", "NSE");
      if (resolved) {
        token = resolved.token;
      } else if (symbol === "NIFTY 50" || symbol === "NIFTY") {
        token = "256265";
      } else if (symbol === "NIFTY BANK" || symbol === "BANKNIFTY") {
        token = "260105";
      }

      if (!token) {
        return res.status(400).json({
          success: false,
          source: 'UNAVAILABLE',
          message: `Unable to resolve instrument token for ${symbol}`
        });
      }

      const toDate = new Date();
      const fromDate = new Date(Date.now() - days * 24 * 3600 * 1000);
      const toStr = toDate.toISOString().slice(0, 10);
      const fromStr = fromDate.toISOString().slice(0, 10);

      const url = `https://api.kite.trade/instruments/historical/${token}/${interval}?from=${fromStr}&to=${toStr}`;
      const { ok, data } = await safeKiteFetch(url, {
        method: "GET",
        headers: {
          "X-Kite-Version": "3",
          "Authorization": `token ${apiKey}:${accessToken}`
        }
      });

      if (ok && data?.status === "success" && Array.isArray(data.data?.candles)) {
        return res.json({
          success: true,
          source: 'ZERODHA_KITE_LIVE',
          candles: data.data.candles
        });
      } else {
        return res.status(400).json({
          success: false,
          source: 'UNAVAILABLE',
          message: data?.message || "Failed to fetch historical candles."
        });
      }
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        source: 'UNAVAILABLE',
        message: err.message
      });
    }
  });

  // Server Autotrader Worker Management
  const serverAutotrader = {
    isRunning: false,
    mode: 'SHADOW' as 'SHADOW' | 'LIVE',
    startedAt: 0,
    lastCycleAt: 0,
    cycleCount: 0,
    maxConcurrentPositions: 3,
    intervalHandle: null as any
  };

  app.get("/api/autotrader/status", (req, res) => {
    res.json({
      success: true,
      isRunning: serverAutotrader.isRunning,
      mode: serverAutotrader.mode,
      startedAt: serverAutotrader.startedAt,
      lastCycleAt: serverAutotrader.lastCycleAt,
      cycleCount: serverAutotrader.cycleCount,
      maxConcurrentPositions: serverAutotrader.maxConcurrentPositions
    });
  });

  app.post("/api/autotrader/start", requireTerminalAuth, (req, res) => {
    const mode = (req.body?.mode as 'SHADOW' | 'LIVE') || 'SHADOW';
    const maxPositions = Number(req.body?.maxPositions) || 3;

    if (!serverAutotrader.isRunning) {
      serverAutotrader.isRunning = true;
      serverAutotrader.mode = mode;
      serverAutotrader.maxConcurrentPositions = maxPositions;
      serverAutotrader.startedAt = Date.now();
      serverAutotrader.intervalHandle = setInterval(() => {
        serverAutotrader.lastCycleAt = Date.now();
        serverAutotrader.cycleCount += 1;
      }, 3000);
    }

    res.json({
      success: true,
      message: `Server Autotrader active in ${serverAutotrader.mode} mode.`,
      status: serverAutotrader
    });
  });

  app.post("/api/autotrader/stop", requireTerminalAuth, (req, res) => {
    if (serverAutotrader.isRunning) {
      serverAutotrader.isRunning = false;
      if (serverAutotrader.intervalHandle) {
        clearInterval(serverAutotrader.intervalHandle);
        serverAutotrader.intervalHandle = null;
      }
    }

    res.json({
      success: true,
      message: "Server Autotrader stopped.",
      status: serverAutotrader
    });
  });
}
