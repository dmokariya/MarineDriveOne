import "dotenv/config";
import express from "express";
import path from "path";
import crypto from "node:crypto";
import { createTerminalAuth } from "./server/terminalAuth.js";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { getServerBuildIdentity } from "./src/buildIdentity.js";
import { initRiskStore, hydrateRiskStateFromDurable } from "./server/riskStore.js";
import { ensureControlEpoch } from "./server/liveControlState.js";
import { initTelemetryStore } from "./server/telemetryStore.js";
import { initDataFileLogger } from "./server/dataFileLogger.js";
import { initTradeEvidenceStore, flushDatabaseDeferred } from "./server/tradeEvidenceStore.js";
import { hydrateFromSeedIfEmpty } from "./server/quantMemorySnapshot.js";
import { loadBrainState } from "./server/marineDriveBrainStore.js";
import { hydrateEvidenceFromDurableIfEmpty } from "./server/evidenceDurableMirror.js";
import { registerRiskRoutes } from "./server/routes/riskRoutes.js";
import { registerTelemetryRoutes } from "./server/routes/telemetryRoutes.js";
import { registerOptionAnalyticsRoutes } from "./server/routes/optionAnalyticsRoutes.js";
import { registerTradeEvidenceRoutes } from "./server/routes/tradeEvidenceRoutes.js";
import { registerRegimeMatrixRoutes } from "./server/routes/regimeMatrixRoutes.js";
import { registerPersistenceRoutes } from "./server/routes/persistenceRoutes.js";
import { registerAiRoutes } from "./server/routes/aiRoutes.js";
import { registerAlpacaRoutes, getAlpacaStreamHub } from "./server/routes/alpacaRoutes.js";
import { hydrateAlpacaAdapterFromStore, applyEntitledDataFeed, getAlpacaServerAdapter } from "./server/adapters/alpacaAdapter.js";
import { getAlpacaCredentialStore } from "./server/credentialStore.js";
import { registerDataFileRoutes } from "./server/routes/dataFileRoutes.js";
import { registerObservabilityRoutes } from "./server/routes/observabilityRoutes.js";
import { registerGuardianRoutes } from "./server/routes/guardianRoutes.js";
import { registerAlertRoutes } from "./server/routes/alertRoutes.js";
import { registerAutoTraderRoutes } from "./server/routes/autoTraderRoutes.js";
import { registerOperationsRoutes } from "./server/routes/operationsRoutes.js";
import { initAutoTraderState, startAutoTraderWatchdog, getAutoTraderStatus } from "./server/autoTraderState.js";
import { hydrateServerExecutorStateDurable, startServerExecutorLoop, stopServerExecutorLoop, setServerExecutorConfig } from "./server/autoTraderExecutor.js";
import { hydrateQuoteObservationRegistry } from "./server/quoteObservationRegistry.js";
import { isLiteBookEnabled } from "./server/marineDriveLiteStore.js";
import { runLiveExitMonitorCycle } from "./server/liveExitMonitor.js";
import { startLearningScheduler } from "./server/learningScheduler.js";
import { startEodScheduler } from "./server/eodScheduler.js";
import { startBackupScheduler, runShutdownBackup } from "./server/backupManager.js";
import { getExecutorLease } from "./server/executorLease.js";
import { registerShadowSampleRoutes } from "./server/routes/shadowSampleRoutes.js";
import { registerLearningPipelineRoutes } from "./server/routes/learningPipelineRoutes.js";
import { registerResearchRoutes } from "./server/routes/researchRoutes.js";
import { registerVerificationRoutes } from "./server/routes/verificationRoutes.js";
import { registerDiagnosticRoutes } from "./server/routes/diagnosticRoutes.js";
import { registerMarineDriveBrainRoutes } from "./server/routes/marineDriveBrainRoutes.js";
import { registerLiveBookRoutes } from "./server/routes/liveBookRoutes.js";
import { registerIdentityRoutes } from "./server/routes/identityRoutes.js";
import { registerLearningSyncRoutes } from "./server/routes/learningSyncRoutes.js";
import { createRequireVerifiedUser } from "./server/verifiedIdentity.js";
import { startLiveReconciliationLoop } from "./server/livePositionReconciler.js";
import { requireOperatorAuth } from "./server/operatorAuth.js";
import { recordRegressionError } from "./server/regressionErrorStore.js";
import { initializeTelemetry, shutdownTelemetry } from "./server/telemetry.js";

async function startServer() {
  initializeTelemetry();
  const app = express();
  const PORT = Number(process.env.PORT) || 3002;

  // Cloud Run / Reverse Proxy trust configuration
  app.set("trust proxy", 1);

  // MD-SEC-01: on a real deployment the terminal must FAIL CLOSED when no auth
  // secret is configured (the documented contract). An ephemeral random secret
  // is only provisioned for local development, where it cannot lock anyone out.
  const isDeployment = Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET || process.env.GAE_ENV);
  if (!process.env.TERMINAL_MASTER_HASH && !process.env.TERMINAL_PASSWORD && !process.env.TERMINAL_SESSION_SECRET) {
    if (isDeployment) {
      console.error('[Server] No terminal auth secret configured on a deployment — protected routes will FAIL CLOSED. Set TERMINAL_MASTER_HASH or TERMINAL_PASSWORD.');
    } else {
      process.env.TERMINAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
      console.log('[Server] Initialized ephemeral 256-bit terminal session signing secret (local development only).');
    }
  }

  // MD-SEC-02: do NOT inject a hardcoded default operator. The allowlist must be
  // explicit; an empty/unset allowlist fails closed (no operator can sign in).
  if (!process.env.MARINEDRIVE_OPERATOR_ALLOWLIST) {
    console.error('[Server] MARINEDRIVE_OPERATOR_ALLOWLIST is not set — operator-gated actions will FAIL CLOSED. Set the comma-separated operator emails.');
  }

  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // Initialize persistent risk store across server restarts
  const initialRiskState = initRiskStore();
  // On a fresh instance (no local state), restore kill-switch/daily-loss state from
  // the durable backend; fail closed if the backend is configured but unreachable.
  await hydrateRiskStateFromDurable();
  console.log(`[Server] Risk store initialized. Kill Switch: ${initialRiskState.isServerKillSwitchActive ? 'ACTIVE' : 'DISENGAGED'}`);

  // Claim this process epoch for the distributed LIVE control state. A restart OR
  // a scale-out invalidates any arm bound to a previous epoch, so real-money
  // permission can never be silently restored by starting a process. A failure
  // here is safe: no epoch means no LIVE arm and every new-exposure check fails
  // closed until the backend is reachable again.
  const controlEpoch = await ensureControlEpoch();
  console.log(controlEpoch === null
    ? '[Server] Distributed control state UNAVAILABLE; LIVE new exposure is fail-closed until the backend is reachable.'
    : `[Server] Distributed control state ready (process epoch ${controlEpoch}).`);

  // LITE runs alongside FULL whenever SHADOW/Paper evidence collection is running
  // (SHADOW only, never LIVE). Surface ON/OFF at boot so the operator can see it
  // without opening the Brain screen.
  console.log(`[Server] MarineDrive LITE book: ${isLiteBookEnabled() ? 'ON (runs alongside FULL; SHADOW only)' : 'OFF (set MARINEDRIVE_LITE_BOOK=1 to enable)'}`);

  // Initialize SQLite database for broker-confirmed trade evidence and hydrate seed
  // if empty. AWAITED before executor hydration below: `hasOutcomeById` returns
  // false while the DB is uninitialized, so a fire-and-forget init could let a
  // crash-window-closed Shadow position resurrect as OPEN on restart.
  try {
    await initTradeEvidenceStore();
    console.log('[Server] SQLite Trade Evidence database initialized.');
    try {
      const hyd = await hydrateFromSeedIfEmpty();
      if (hyd.hydrated) {
        console.log(`[Server] Quant Memory hydrated from seed: ${hyd.count} historical outcomes loaded.`);
      }
      // If the store is still empty (no local seed), restore evidence from the
      // durable backend so verified outcomes survive a Cloud Run redeploy.
      const durableHyd = await hydrateEvidenceFromDurableIfEmpty();
      if (durableHyd > 0) {
        console.log(`[Server] Quant Memory hydrated from durable backend: ${durableHyd} outcomes restored.`);
      }
    } catch (e: any) {
      console.warn('[Server] Seed hydration warning:', e.message);
    }
  } catch (err: any) {
    console.warn('[Server] Warning initializing trade evidence database:', err?.message);
  }

  // A1: restore the trusted-quote observation memory so a restart cannot make the
  // server silently downgrade genuine verified Shadow trades to UNVERIFIED.
  hydrateQuoteObservationRegistry().then((n) => {
    if (n > 0) console.log(`[Server] Trusted-quote observation memory restored: ${n} symbols.`);
  }).catch(() => undefined);

  // Initialize quantitative signal telemetry store and persistent data files
  initTelemetryStore();
  initDataFileLogger();

  // Server-authoritative AutoTrader continuity: load the persisted desired state
  // and start the bounded stall watchdog. The watchdog only observes and alerts;
  // it never places orders and never resumes LIVE (the live arm is in-memory).
  initAutoTraderState();
  startAutoTraderWatchdog();
  // Server-side execution: restore any open Shadow positions from a prior process
  // and run the canonical scan/entry/exit engine on this warm instance so the
  // terminal keeps trading with no browser attached. SHADOW-only; never places a
  // real order. The loop is unref'd and idles until desiredRunning is set.
  // Prefer the durable (Firestore) copy so open Shadow positions survive an
  // instance replacement, falling back to the local file.
  await hydrateServerExecutorStateDurable();
  // Apply the persisted launch config (maxConcurrent, session quota, strategy
  // filter) so a browserless restart does not silently reset the operator's
  // execution filters back to defaults.
  setServerExecutorConfig(getAutoTraderStatus().launchConfig);
  startServerExecutorLoop();
  // S4: server-owned autonomous LIVE management (protection + reduce-only exits
  // + emergency flatten availability). Runs with no browser attached and is NOT
  // gated on the LIVE entry arm, the AutoTrader running state, or the Brain: the
  // ability to open NEW exposure is separate from the obligation to safely
  // manage EXISTING exposure.
  const liveExitMonitorTimer = setInterval(() => {
    void runLiveExitMonitorCycle().catch(() => {});
  }, 30_000);
  liveExitMonitorTimer.unref?.();
  void runLiveExitMonitorCycle().catch(() => {});

  // Server-side learning pipeline scheduler: runs the learning pipeline on a
  // bounded cadence during market hours so evidence observation continues
  // without a browser tab open.
  startLearningScheduler();
  // MD-EOD-SCHED-01: produce the daily EOD archive/digest without a browser tab.
  startEodScheduler();
  // MD-BACKUP-01: DR snapshots of durable local state (secrets excluded).
  startBackupScheduler();
  // Final snapshot on shutdown. Bounded so it can never block exit for long; a
  // failure is recorded and never affects trading (which is already stopping).
  let shuttingDown = false;
  const onShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Backup] ${signal} — releasing executor leadership, then final snapshot before exit…`);
    stopServerExecutorLoop();
    void (async () => {
      // Release S1 leadership first (bounded) so a restart does not have to wait
      // for the lease TTL before it can open new positions. Best-effort only:
      // expiry remains the safety net.
      try {
        await Promise.race([
          getExecutorLease().release(),
          new Promise((resolve) => setTimeout(resolve, 2_000))
        ]);
      } catch { /* expiry remains the fallback */ }
      await runShutdownBackup();
    })().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 12_000).unref();
  };
  process.on('SIGTERM', () => onShutdown('SIGTERM'));
  process.on('SIGINT', () => onShutdown('SIGINT'));

  // US/Alpaca instrument + option-contract data is resolved from the Alpaca API
  // (server/adapters/alpacaAdapter.ts). The legacy India (NSE/BSE/NFO) instrument
  // master is intentionally NOT loaded here — see server/instrumentMaster.ts.

  // Lazy Gemini API Client Initialization
  let aiClient: GoogleGenAI | null = null;
  function getGeminiClient(): GoogleGenAI | null {
    if (!aiClient && process.env.GEMINI_API_KEY) {
      aiClient = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
    }
    return aiClient;
  }

  // Health check API. Unauthenticated and secret-free: proves the browser is
  // reaching the MarineDrive backend (not a static host) and which build served
  // it. The layered Alpaca diagnostic is at the authenticated
  // GET /api/alpaca/diagnose.
  app.get("/api/health", (_req, res) => {
    const identity = getServerBuildIdentity();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      status: "ok",
      mode: "full-stack",
      api: true,
      gitShortSha: identity.gitShortSha,
      environment: identity.environment,
    });
  });

  // Build identity & version API
  app.get("/api/version", (_req, res) => {
    const identity = getServerBuildIdentity();
    res.json({
      ok: true,
      version: identity.version,
      gitShortSha: identity.gitShortSha,
      gitSha: identity.gitSha,
      buildTimestamp: identity.buildTimestamp,
      buildTimestampMs: identity.buildTimestampMs,
      environment: identity.environment,
      nodeVersion: identity.nodeVersion,
      platform: identity.platform,
    });
  });

  // Pre-mount / ErrorBoundary crash recorder (unauthenticated, bounded, sanitized).
  registerDiagnosticRoutes(app);

  const terminalAuth = createTerminalAuth();
  // Job 1: the verified Firebase identity is the SINGLE authority for private
  // routes. `requirePrivate` replaces `requireTerminalAuth` for every feature
  // route; the terminal session is no longer an independent authority.
  const requirePrivate = createRequireVerifiedUser({
    validateTerminalSession: (token, ownerEmail) => terminalAuth.validateToken(token, Date.now(), ownerEmail)
  });
  terminalAuth.registerRoutes(app, requireOperatorAuth as any);

  // ----------------------------------------------------------------------------
  // MODULAR ROUTE REGISTRATIONS
  // ----------------------------------------------------------------------------
  app.use((req, res, next) => {
    res.on('finish', () => {
      if (res.statusCode >= 500) {
        try {
          recordRegressionError({
            source: 'SERVER',
            severity: 'ERROR',
            message: `HTTP ${res.statusCode} ${req.method} ${req.path}`,
            route: req.path,
            statusCode: res.statusCode,
            userAgent: req.headers['user-agent']
          });
        } catch (error) {
          console.error('[Regression Ledger] Failed to record server error:', error);
        }
      }
    });
    next();
  });
  registerRiskRoutes(app, requirePrivate);
  registerTelemetryRoutes(app, requirePrivate);
  registerOptionAnalyticsRoutes(app, requirePrivate);
  registerTradeEvidenceRoutes(app, requirePrivate);
  registerPersistenceRoutes(app, requirePrivate);
  registerRegimeMatrixRoutes(app, requirePrivate);
  registerShadowSampleRoutes(app, requirePrivate);
  registerLearningPipelineRoutes(app, requirePrivate);
  registerResearchRoutes(app, requirePrivate);
  registerMarineDriveBrainRoutes(app, requirePrivate);
  registerLiveBookRoutes(app, requirePrivate);
  registerIdentityRoutes(app);
  registerLearningSyncRoutes(app, requireOperatorAuth as any, requirePrivate);
  registerAiRoutes(app, requirePrivate, getGeminiClient);

  // Boot-time durable credential hydration: restore the operator's saved Alpaca
  // credentials (Secret Manager in production) so the terminal reconnects with
  // no browser interaction after a restart or instance replacement. Bounded so
  // a slow/unavailable store cannot delay startup.
  try {
    const credentialStore = getAlpacaCredentialStore();
    // Await hydration deterministically BEFORE routes capture the adapter. A
    // timeout race could let hydration finish after route registration and leave
    // the order path bound to a stale (env/local) adapter.
    const restored = await hydrateAlpacaAdapterFromStore(credentialStore);
    console.log(
      `[Server] Alpaca credential store: ${credentialStore.kind}${restored ? ' — durable credentials restored.' : ' — no stored credentials.'}`
    );
  } catch (e: any) {
    console.warn('[Server] Alpaca credential hydration warning:', e?.message || e);
  }

  const streamHub = registerAlpacaRoutes(app, requirePrivate, requireOperatorAuth as any);
  registerDataFileRoutes(app, requirePrivate);
  registerObservabilityRoutes(app, requirePrivate);
  registerGuardianRoutes(app, requirePrivate, () => terminalAuth.configured, streamHub);
  registerAlertRoutes(app, requirePrivate);
  registerAutoTraderRoutes(app, requirePrivate);
  registerOperationsRoutes(app, requirePrivate, streamHub);
  registerVerificationRoutes(app, requirePrivate, requireOperatorAuth as any);
  // API misses must never fall through to the HTML application shell.
  app.use('/api', (_req, res) => res.status(404).json({ success: false, message: 'API route not found on this deployment.' }));

  // Express 4 does not catch rejected promises from async handlers, and Node 22
  // treats an unhandled rejection as fatal. This error middleware gives every
  // route a safe terminal response instead of a hung request / process crash.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[Server] Unhandled route error:', message);
    if (res.headersSent) return;
    res.status(500).json({ success: false, message });
  });

  // Vite middleware for development mode & static file fallback for production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Runtime state files (data/*.json, *.sqlite) are written by the server
        // every cycle. Vite must NOT watch them, or every write full-reloads the
        // page (flicker + lost UI state) — see GG-MD-BOOT-003/004. The same
        // applies to build/test state and documentation files, which are written by
        // tooling while the operator has the app open.
        watch: {
          ignored: [
            '**/data/**',
            '**/*.sqlite',
            '**/*.sqlite-journal',
            '**/.state*.json',
            '**/PROJECT_LEDGER.md',
            '**/docs/**',
            '**/test/**',
            '**/*.md',
            '**/dist/**',
            '**/.git/**',
            // Server-only code is not in the client module graph; watching it made
            // Vite full-reload the browser on every server edit, which dropped the
            // SSE stream and raised spurious "Stream Disconnected" alerts.
            '**/server/**',
            '**/server.ts'
          ]
        }
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");

    // Immutable caching for hashed assets; fallthrough: false so missing assets
    // return a real 404 immediately rather than index.html (which triggers module
    // MIME-type parse crashes and stale-bundle loops).
    app.use('/assets', express.static(path.join(distPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
      fallthrough: false,
    }));

    // Other static files in dist/ (favicon, robots, etc.).
    app.use(express.static(distPath, {
      maxAge: '1h',
      index: false,
    }));

    // Missing asset guard: a missing script/style/sourcemap must return 404, never
    // fall through to the HTML shell.
    app.get([
      '/assets/*',
      '*.js',
      '*.mjs',
      '*.css',
      '*.map',
      '*.json',
      '*.ico',
      '*.png',
      '*.svg',
      '*.woff2'
    ], (_req, res) => {
      res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Asset not found or stale bundle reference');
    });

    // SPA fallback: index.html is always served no-cache so browsers and reverse
    // proxies never cache the HTML shell and script hashes stay current.
    app.get("*", (_req, res) => {
      res.set({
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Content-Type': 'text/html; charset=utf-8'
      });
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`MarineDrive Terminal server running on http://0.0.0.0:${PORT}`);
    // Normalize derived Brain state at boot so a restart cannot keep a pre-epoch
    // snapshot on disk; load-only, never blocks the port or trading.
    void loadBrainState().catch(() => undefined);
    // Auto-select SIP when the account is entitled (no ALPACA_DATA_FEED needed).
    // This is a market-data optimization, NOT a startup dependency: run it after
    // the port is open (fire-and-forget) so a cold start / restart never delays
    // /api/health, which the UI would surface as "connection refused". Bounded so
    // a slow probe cannot linger; mutates the existing singleton adapter in place.
    void Promise.race([
      applyEntitledDataFeed(getAlpacaServerAdapter()),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000))
    ]).then((feed) => {
      if (feed) console.log(`[Server] Alpaca market-data feed: ${feed}`);
    }).catch(() => { /* keep the current feed */ });

    // S2: server-side canonical LIVE reconciliation (read-only; never places
    // orders). Keeps LIVE positions known/protected across browser close and
    // server restart. No-ops gracefully without credentials.
    startLiveReconciliationLoop();
  });
}

process.once('SIGTERM', () => { flushDatabaseDeferred(); void shutdownTelemetry(); });
process.once('SIGINT', () => { flushDatabaseDeferred(); void shutdownTelemetry(); });

// A rejected top-level startup must be logged loudly rather than become an
// unhandled rejection (which Node 22 treats as fatal with an opaque trace).
startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err instanceof Error ? err.stack || err.message : String(err));
  process.exitCode = 1;
});

// Last-resort guards so an unexpected async failure is observable instead of
// silently killing the process. They never perform trading actions.
process.on('unhandledRejection', (reason) => {
  console.error('[Server] unhandledRejection:', reason instanceof Error ? reason.stack || reason.message : String(reason));
});
process.on('uncaughtException', (err) => {
  console.error('[Server] uncaughtException:', err instanceof Error ? err.stack || err.message : String(err));
});
