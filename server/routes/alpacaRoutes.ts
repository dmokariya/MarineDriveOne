// server/routes/alpacaRoutes.ts
// MarineDrive Alpaca broker routes. PAPER-ONLY by construction.
//
// Security model:
//   - All broker/runtime routes require terminal auth (`requireTerminalAuth`).
//   - Credentials are read ONLY from server env; the browser never sends keys.
//   - Live is structurally DISABLED unless `ALPACA_ENV === 'LIVE'` is explicitly set.
//   - Quotes are emitted with `source: 'ALPACA_LIVE'` so they satisfy the trusted-evidence gate.
//   - Market-data feed is explicit via ALPACA_DATA_FEED (IEX default, SIP only when entitled).

import express from 'express';
import {
  AlpacaServerAdapter,
  getAlpacaServerAdapter,
  resetAlpacaServerAdapter,
  adapterFromStoredCredential,
  applyEntitledDataFeed,
  deleteAlpacaCredentialsFile,
  normalizeAlpacaBaseUrl,
  ALPACA_LIVE_BASE_URL
} from '../adapters/alpacaAdapter.js';
import {
  getAlpacaCredentialStore,
  type StoredAlpacaCredential
} from '../credentialStore.js';
import { AlpacaStreamHub, computeSymbolLimit, setAlpacaStreamHub } from '../utils/alpacaStream.js';
import { getUsEquityAssets } from '../serverAssetProvider.js';import {
  mapAlpacaSnapshot,
  mapAlpacaOptionSnapshot,
  type AlpacaQuoteOut,
  type AlpacaOptionSnapshotOut
} from '../alpacaQuoteMapping.js';
import { etDateKey, etMinutesOfDay, ET_TIMEZONE } from '../../src/utils/etClock.js';
import { getMarketSessionET, isTradingDateET } from '../utils/usMarketSession.js';
import { evaluateServerRiskAdmission } from '../riskEnforcement.js';
import { requestUserId } from '../verifiedIdentity.js';
import { updateRiskParameters } from '../riskStore.js';
import { parseOCCSymbol, buildOCCSymbol, isTradableOptionContract, isOptionSymbol, US_OPTION_LOT_SIZE } from '../../src/utils/occOptionParser.js';
import { updateRejectedTradesWithLivePrices } from '../dataFileLogger.js';
import { armLive, disarmLive, getLiveArm, isLiveArmed } from '../liveArmStore.js';
import { auditEvent } from '../auditLog.js';
import { ensureControlEpoch, getLiveControl } from '../liveControlState.js';
import { runAlpacaDiagnostic } from '../alpacaDiagnostics.js';
import { assembleAlpacaConnectionState } from '../alpacaConnectionState.js';
import { alpacaHeartbeat } from '../alpacaHeartbeat.js';
import { getServerBuildIdentity } from '../../src/buildIdentity.js';
import { notify } from '../alertPipeline.js';
import { recordShadowOrderRejection } from '../orderPlacementGuard.js';
import { createRequireTerminalAndOperatorAuth } from '../operatorAuth.js';
import { saveLivePositions } from '../livePositionStore.js';
import { recordTrustedQuoteObservation } from '../quoteObservationRegistry.js';

// ---------------------------------------------------------------------------
// Canonical API contracts (Issue 1) — single typed shape, no `any` hiding.
// ---------------------------------------------------------------------------
export interface AlpacaConfigResponse {
  ok: true;
  configured: boolean;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  credentialSource?: string;
  maskedKey?: string;
  env: 'PAPER' | 'LIVE';
  paper: boolean;
  live: boolean;
  /** Legacy field. Always false now: live orders are arm-gated, not policy-blocked. */
  liveTradingBlocked: boolean;
  /** How real orders are handled on this deployment. */
  liveOrderPlacement: 'PAPER' | 'ARM_REQUIRED';
  /** Whether a live (non-paper) arm is currently active, and until when. */
  liveArmed: boolean;
  liveArmExpiresAtMs: number | null;
  baseUrl: string;
  wsUrl: string;
  dataFeed: 'IEX' | 'SIP';
  feedTier: 'IEX_FREE' | 'SIP_CORE';
  optionEntitlement: 'OPRA' | 'NONE' | 'UNKNOWN';
  dataUrl: string;
}

export interface AlpacaAccountResponse {
  ok: true;
  account: Record<string, unknown>;
  gate: { allowed: boolean; reasons: string[] };
  environment: 'PAPER' | 'LIVE';
}

// ---------------------------------------------------------------------------
// Option contract API contracts (GG-MD-OPT-001)
// ---------------------------------------------------------------------------
export interface AlpacaOptionContractOut {
  id: string;                    // OCC symbol (e.g., AAPL240920C00150000)
  symbol: string;                // Same as id (for compatibility)
  tradingsymbol: string;         // Human-readable (e.g., "AAPL $150 Call Sep 20 2024")
  exchange: string;
  underlyingSymbol: string;
  underlyingAssetId: string;
  optionType: 'call' | 'put';
  style: 'american' | 'european';
  strikePrice: number;
  multiplier: number;
  expirationDate: string;        // YYYY-MM-DD
  expirationDateStr: string;     // Human-readable
  status: 'active' | 'inactive';
  tradable: boolean;
  tradabilityReasons: string[];
  lotSize: number;
  openInterest?: number;
  openInterestDate?: string;
  closePrice?: number;
  closePriceDate?: string;
  provenance: 'ALPACA' | 'SYNTHETIC';
  feedProvenance: 'OPRA' | 'INDICATIVE' | 'NONE';
}

export interface AlpacaOptionContractsResponse {
  ok: true;
  contracts: AlpacaOptionContractOut[];
  nextPageToken: string | null;
  underlyingSymbols: string[];
  filter: {
    expirationDate?: string;
    expirationDateGte?: string;
    expirationDateLte?: string;
    strikePriceGte?: number;
    strikePriceLte?: number;
    type?: 'call' | 'put';
    status?: 'active' | 'inactive';
  };
}

// ---------------------------------------------------------------------------
// Input validation (Issue 13)
// ---------------------------------------------------------------------------
const VALID_SIDES = new Set(['buy', 'sell']);
const VALID_TYPES = new Set(['market', 'limit', 'stop', 'stop_limit']);
const VALID_TIF = new Set(['day', 'gtc', 'opg', 'cls', 'ioc', 'fok']);

function validateOrderBody(body: Record<string, unknown>): { ok: true } | { ok: false; error: string } {
  const symbol = String((body.symbol as unknown) ?? '').trim();
  if (!symbol || symbol.length > 32 || !/^[A-Z0-9.\-:]+$/i.test(symbol)) return { ok: false, error: 'Invalid symbol' };
  const qtyRaw = body.qty as unknown;
  const qtyNum = typeof qtyRaw === 'string' ? Number(qtyRaw) : typeof qtyRaw === 'number' ? qtyRaw : NaN;
  if (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > 100000) return { ok: false, error: 'Invalid qty' };
  if (String(qtyNum).includes('.')) {
    // Alpaca US equities allow fractional; options require integer shares/contracts.
    // We allow fractional but bound it; caller must gate option contracts separately.
  }
  const side = String((body.side as unknown) ?? '').toLowerCase();
  if (!VALID_SIDES.has(side)) return { ok: false, error: 'Invalid side (buy|sell)' };
  const type = String(((body.type as unknown) ?? 'market')).toLowerCase();
  if (!VALID_TYPES.has(type)) return { ok: false, error: 'Invalid type (market|limit|stop|stop_limit)' };
  const tif = String(((body.time_in_force as unknown) ?? 'day')).toLowerCase();
  if (!VALID_TIF.has(tif)) return { ok: false, error: 'Invalid time_in_force' };
  if (type === 'limit' || type === 'stop_limit') {
    const lp = body.limit_price as unknown;
    if (lp === undefined || lp === '' || !Number.isFinite(Number(lp)) || Number(lp) <= 0) return { ok: false, error: 'limit_price required for limit/stop_limit' };
  }
  if (type === 'stop' || type === 'stop_limit') {
    const sp = body.stop_price as unknown;
    if (sp === undefined || sp === '' || !Number.isFinite(Number(sp)) || Number(sp) <= 0) return { ok: false, error: 'stop_price required for stop/stop_limit' };
  }
  const cid = body.client_order_id as unknown;
  if (cid !== undefined && cid !== null && cid !== '') {
    const s = String(cid);
    if (s.length > 48 || !/^[A-Za-z0-9\-_]+$/.test(s)) return { ok: false, error: 'client_order_id must be <=48 chars alphanumeric+dash' };
  }
  if (body.extended_hours !== undefined && typeof body.extended_hours !== 'boolean') {
    return { ok: false, error: 'extended_hours must be boolean' };
  }
  if (side === 'sell') {
    // Shorting gate is account-level; hard block is via accountGate. Here we just validate presence.
  }
  return { ok: true };
}

// Re-exported for server.ts compatibility; the singleton now lives in
// server/utils/alpacaStream.ts so the connection-state builder can read it
// without an import cycle.
export { getAlpacaStreamHub } from '../utils/alpacaStream.js';

export function registerAlpacaRoutes(
  app: express.Express,
  requireTerminalAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => void,
  requireOperatorAuth?: (req: express.Request, res: express.Response, next: express.NextFunction) => void
): AlpacaStreamHub {
  let adapter = getAlpacaServerAdapter();
  const streamHub = new AlpacaStreamHub(() => getAlpacaServerAdapter());
  setAlpacaStreamHub(streamHub);

  // Credential mutation and LIVE arming are operator-gated (terminal session +
  // fresh Google identity), matching the kill switch. Falls back to terminal
  // auth only if no operator middleware was supplied (tests).
  const requireOperator = requireOperatorAuth
    ? createRequireTerminalAndOperatorAuth(requireTerminalAuth as any)
    : requireTerminalAuth;

  // Terminal-authenticated SSE bridge for live Alpaca stream quotes (GG-MD-WS-001).
  // Browser clients subscribe via /api/alpaca/stream?symbols=A,B,... and receive
  // `quotes` + `status` events. Buffer-bound: symbols capped to the feed limit and
  // isolated per client (GG-MD-WS-002).
  app.get('/api/alpaca/stream', requireTerminalAuth, (req, res) => {
    const raw = String(req.query.symbols || '');
    const symbols = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s && s.length <= 32 && /^[A-Z0-9.\-:]+$/.test(s))
      .slice(0, computeSymbolLimit(adapter.dataFeed));
    if (symbols.length === 0) {
      return res.status(400).json({ ok: false, error: 'symbols required' });
    }
    streamHub.attach(res, symbols);
    req.on('close', () => streamHub.detach(res));
  });

  app.get('/api/alpaca/config', requireTerminalAuth, async (_req, res) => {
    adapter = getAlpacaServerAdapter();
    const entitlements = await adapter.getEntitlements();
    const payload: AlpacaConfigResponse = {
      ok: true,
      configured: adapter.hasCredentials(),
      hasApiKey: adapter.apiKey.length > 0,
      hasApiSecret: adapter.apiSecret.length > 0,
      credentialSource: adapter.credentialSource,
      maskedKey: adapter.maskedKey,
      env: adapter.isPaper ? 'PAPER' : 'LIVE',
      paper: adapter.isPaper,
      live: !adapter.isPaper,
      // Live order placement is no longer policy-prohibited: a paper deployment
      // places paper orders directly, and a live deployment places real orders
      // only while an explicit, expiring operator arm is active.
      liveTradingBlocked: false,
      liveOrderPlacement: adapter.isPaper ? 'PAPER' : 'ARM_REQUIRED',
      liveArmed: isLiveArmed(),
      liveArmExpiresAtMs: getLiveArm().expiresAtMs,
      baseUrl: adapter.baseUrl,
      wsUrl: adapter.wsUrl,
      dataFeed: adapter.dataFeed,
      feedTier: adapter.feedTier,
      optionEntitlement: entitlements === null ? 'UNKNOWN' : (entitlements.options ? 'OPRA' : 'NONE'),
      dataUrl: adapter.dataUrl,
    };
    res.json(payload);
  });

  /**
   * POST /api/alpaca/credentials — Authenticated operator updates or tests Alpaca keys.
   * Performs an immediate authenticated REST probe to verify keys before persisting.
   */
  app.post('/api/alpaca/credentials', requireOperator, async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const apiKey = String(body.apiKey || body.keyId || '').trim();
      const apiSecret = String(body.apiSecret || body.secretKey || '').trim();
      const requestedEnvironment = (String(body.environment || (body.isPaper === false ? 'LIVE' : 'PAPER'))).toUpperCase() === 'LIVE' ? 'LIVE' : 'PAPER';

      if (!apiKey || !apiSecret) {
        return res.status(400).json({ ok: false, error: 'Both apiKey and apiSecret are required.' });
      }

      // An optional explicit endpoint is allow-listed to the two genuine Alpaca
      // hosts. When supplied it is authoritative: the host decides PAPER vs LIVE,
      // so a live host can never be stored while the app believes it is paper.
      const rawBaseUrl = String(body.baseUrl || '').trim();
      let baseUrl: string | undefined;
      if (rawBaseUrl) {
        const normalized = normalizeAlpacaBaseUrl(rawBaseUrl);
        if (!normalized) {
          return res.status(400).json({
            ok: false,
            error: 'Unsupported endpoint. Use https://paper-api.alpaca.markets or https://api.alpaca.markets.'
          });
        }
        baseUrl = normalized;
      }
      const environment: 'PAPER' | 'LIVE' = baseUrl
        ? (baseUrl === ALPACA_LIVE_BASE_URL ? 'LIVE' : 'PAPER')
        : requestedEnvironment;

      // `saveOnly` persists the keys without a broker probe, so the operator can
      // store keys even while Alpaca is unreachable and verify afterwards. The
      // default (verify) path still probes first and refuses to store bad keys.
      const saveOnly = body.saveOnly === true;

      let account: any = null;
      if (!saveOnly) {
        // Test credentials with an ephemeral adapter against Alpaca REST
        const testAdapter = new AlpacaServerAdapter({
          apiKey,
          apiSecret,
          isPaper: environment === 'PAPER',
          baseUrlOverride: baseUrl
        });
        account = await testAdapter.getAccount().catch((err: Error) => {
          throw new Error(`Alpaca REST validation failed: ${err.message}`);
        });
      }

      // The verified operator identity scoping the durable record. `operatorEmail`
      // is set by requireOperatorAuth when present; otherwise fall back to the
      // client-reported user id (the terminal session is already allowlist-gated).
      const operatorEmail = String(
        (req as any).verifiedOperator?.email || (req as any).operatorEmail || req.headers['x-user-id'] || ''
      ).trim().toLowerCase() || null;

      const record: StoredAlpacaCredential = {
        apiKey,
        apiSecret,
        environment,
        baseUrl: baseUrl || (environment === 'LIVE' ? ALPACA_LIVE_BASE_URL : 'https://paper-api.alpaca.markets'),
        operatorEmail,
        updatedAt: new Date().toISOString()
      };

      // Durable persistence FIRST. If the store cannot persist, we must NOT
      // report success — a credential that is not saved is the exact failure
      // this work exists to eliminate.
      const store = getAlpacaCredentialStore();
      try {
        await store.set(record);
      } catch (persistErr: any) {
        return res.status(500).json({
          ok: false,
          error: `Alpaca credentials were valid but could NOT be saved durably (${store.kind}): ${persistErr?.message || 'persistence failed'}. Nothing was changed.`
        });
      }

      // Make the just-saved credentials the ACTIVE adapter for this instance.
      adapter = resetAlpacaServerAdapter(adapterFromStoredCredential(record));
      // A credential/environment change must never inherit a prior LIVE arm.
      disarmLive();
      // Keep ALPACA_ENV in lockstep with the verified/saved key: choosing a Paper
      // key pins ALPACA_ENV=PAPER, verifying a Live key pins ALPACA_ENV=LIVE. The
      // durable record's environment is still the source of truth across restarts;
      // this mirror keeps env-reading fallbacks, diagnostics, and the active
      // adapter from disagreeing within this process.
      process.env.ALPACA_ENV = environment;
      // Auto-select SIP when the account is entitled (explicit ALPACA_DATA_FEED wins).
      await applyEntitledDataFeed(adapter);
      if (!saveOnly) alpacaHeartbeat.probe(true).catch(() => {});
      // Force the market-data hub to re-auth with the newly saved credentials
      // instead of staying blocked on the old (rejected) ones.
      streamHub.onCredentialsChanged();

      notify({
        severity: 'INFO',
        component: 'ALPACA',
        eventCode: 'CREDENTIALS_CONFIGURED',
        title: 'Alpaca credentials configured',
        whatHappened: `Operator ${saveOnly ? 'saved' : 'configured'} Alpaca ${environment} credentials (${adapter.maskedKey}).`,
        impact: saveOnly ? 'Credentials stored; verification pending.' : 'Alpaca connection established.',
        automaticActionTaken: saveOnly ? 'Server adapter reloaded.' : 'Heartbeat refreshed, server adapter reloaded.',
        humanActionRequired: saveOnly ? 'Run Verify & Connect to confirm the connection.' : 'None',
        suggestedFix: 'None'
      });

      res.json({
        ok: true,
        saved: true,
        persisted: true,
        storeKind: store.kind,
        durable: store.durable,
        verified: !saveOnly,
        message: saveOnly
          ? `Alpaca ${environment} credentials saved (${store.kind}). Click Verify & Connect to confirm.`
          : `Alpaca ${environment} credentials verified and saved successfully (${store.kind}).`,
        credentialSource: adapter.credentialSource,
        maskedKey: adapter.maskedKey,
        baseUrl: adapter.baseUrl,
        // Server-authoritative environment so the UI can never claim the wrong one.
        environment: adapter.isPaper ? 'PAPER' : 'LIVE',
        account: account
          ? {
              status: account.status,
              currency: account.currency,
              buyingPower: account.buyingPower,
              cash: account.cash
            }
          : null
      });
    } catch (err: any) {
      res.status(400).json({
        ok: false,
        error: err?.message || 'Failed to authenticate with Alpaca'
      });
    }
  });

  /**
   * DELETE /api/alpaca/credentials — Authenticated operator clears stored keys.
   */
  app.delete('/api/alpaca/credentials', requireOperator, async (_req, res) => {
    const store = getAlpacaCredentialStore();
    try {
      await store.delete();
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: `Could not revoke the stored Alpaca credentials (${store.kind}): ${err?.message || 'delete failed'}`
      });
    }
    // Also clear any local dev copy so a stale file cannot resurrect them.
    deleteAlpacaCredentialsFile();
    adapter = resetAlpacaServerAdapter();
    // Revoking credentials must also revoke any active LIVE arm.
    disarmLive();
    alpacaHeartbeat.probe(true).catch(() => {});
    streamHub.onCredentialsChanged();
    // CRED-4: if a server-environment credential remains, the terminal stays
    // connected after a UI revoke. Say so instead of implying a full disconnect.
    const stillActive = adapter.hasCredentials() && adapter.credentialSource.startsWith('ENV_');
    res.json({
      ok: true,
      storeKind: store.kind,
      credentialSource: adapter.credentialSource,
      message: stillActive
        ? `Stored credentials revoked, but a server-environment credential (${adapter.credentialSource}) remains active and cannot be cleared from the UI.`
        : 'Stored Alpaca credentials revoked.'
    });
  });

  // ---------------------------------------------------------------------------
  // Unhook broker API connection (part of Emergency Stop)
  // ---------------------------------------------------------------------------
  app.post('/api/alpaca/unhook', requireTerminalAuth, async (_req, res) => {
    try {
      disarmLive();
      streamHub.unhook();
      alpacaHeartbeat.probe(true).catch(() => {});
      res.json({ ok: true, message: 'Broker API connection unhooked successfully.' });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Unhook failed' });
    }
  });

  // ---------------------------------------------------------------------------
  // LIVE arm — explicit, expiring, never persisted. Pressing LIVE in the UI is
  // not sufficient on its own; the server only accepts real orders while armed.
  // ---------------------------------------------------------------------------
  app.get('/api/alpaca/live-arm', requireTerminalAuth, (_req, res) => {
    void (async () => {
      // The DISTRIBUTED record is the authority; the in-process view is a mirror.
      const control = getLiveControl();
      const record = await control.read().catch(() => null);
      const arm = record?.liveArm ?? null;
      const nowMs = Date.now();
      res.json({
        ok: true,
        paper: adapter.isPaper,
        distributed: true,
        reachable: record !== null,
        armed: arm !== null && nowMs < arm.expiresAtMs,
        armedAtMs: arm?.grantedAtMs ?? null,
        expiresAtMs: arm?.expiresAtMs ?? null,
        armedBy: arm?.grantedBy ?? null,
        boundEpoch: arm?.boundEpoch ?? null,
        thisInstanceEpoch: control.getEpoch(),
        epochValid: arm !== null && control.getEpoch() !== null && arm.boundEpoch === control.getEpoch(),
        remainingMs: arm ? Math.max(0, arm.expiresAtMs - nowMs) : 0,
        ...getLiveArm(nowMs)
      });
    })();
  });

  app.post('/api/alpaca/live-arm', requireOperator, (req, res) => {
    void (async () => {
      const body = (req.body || {}) as Record<string, unknown>;
      // Step 2 of ARM LIVE → CONFIRM LIVE must be explicit on the wire.
      if (body.confirm !== true) {
        return res.status(400).json({ ok: false, error: 'Explicit confirmation required (confirm: true).' });
      }
      if (adapter.isPaper) {
        return res.status(409).json({ ok: false, error: 'This deployment is bound to the PAPER host; no live arm is required.' });
      }
      const operator = String((req as any).verifiedOperator?.email || (req as any).operatorEmail || (req.headers['x-user-id'] as string) || '').trim() || undefined;
      const ttlMs = Number(body.ttlMs);
      const control = getLiveControl();
      // An arm can only be granted to a live process epoch. If this instance has
      // not claimed one, the shared record is unreachable and we fail closed.
      const epoch = control.getEpoch() ?? (await ensureControlEpoch());
      if (epoch === null) {
        return res.status(503).json({ ok: false, error: 'Distributed control state is unreachable; refusing to arm real-money trading.' });
      }
      const record = await control.armLive({
        armedBy: operator,
        ttlMs: Number.isFinite(ttlMs) ? ttlMs : undefined,
        nowMs: Date.now()
      }).catch(() => null);
      if (!record?.liveArm) {
        return res.status(409).json({ ok: false, error: 'LIVE arm refused: the AutoTrader is STOPPED or the distributed control state is unavailable.' });
      }
      // The distributed record is the authority; the in-process arm is a mirror
      // kept in sync for local readers. A distributed failure never arms locally.
      const local = armLive({ armedBy: operator, ttlMs: Number.isFinite(ttlMs) ? ttlMs : undefined });
      const arm = {
        armedAtMs: record.liveArm.grantedAtMs,
        expiresAtMs: record.liveArm.expiresAtMs,
        armedBy: record.liveArm.grantedBy,
        remainingMs: Math.max(0, record.liveArm.expiresAtMs - Date.now())
      };
      notify({
        severity: 'CRITICAL',
        component: 'ALPACA',
        eventCode: 'LIVE_ARMED',
        title: 'LIVE trading ARMED',
        whatHappened: `Real-money Alpaca order placement was armed by ${operator || 'operator'} for ${Math.round(arm.remainingMs / 1000)}s (process epoch ${epoch}).`,
        impact: 'Real orders can now be dispatched until the arm expires, is revoked, the process restarts, or another instance starts.',
        automaticActionTaken: 'Arm will expire automatically and is invalidated by any restart or scale-out.',
        humanActionRequired: 'Monitor live positions closely.',
        suggestedFix: 'Disarm immediately to stop new real orders.'
      });
      auditEvent('LIVE_ARMED', `LIVE trading armed by ${operator || 'operator'} for ${Math.round(arm.remainingMs / 1000)}s (epoch ${epoch})`, { tradingMode: 'LIVE' });
      res.json({ ok: true, paper: adapter.isPaper, ...arm, boundEpoch: epoch, thisInstanceEpoch: epoch, distributed: true, ...local });
    })();
  });

  app.delete('/api/alpaca/live-arm', requireOperator, (_req, res) => {
    void (async () => {
      // Revocation is DISTRIBUTED: it must reach every instance, not just this one.
      const control = getLiveControl();
      const ok = await control.disarmLive({ reason: 'operator revoked' }).catch(() => false);
      const off = disarmLive();
      notify({
        severity: 'RECOVERY',
        component: 'ALPACA',
        eventCode: 'LIVE_ARMED',
        title: 'LIVE trading disarmed',
        whatHappened: 'Live order placement was disarmed across all server instances; back to SHADOW-safe operation.',
        impact: 'No new real orders will be accepted by any instance.',
        automaticActionTaken: ok ? 'Arm cleared in the distributed control state.' : 'Local arm cleared; distributed revocation could not be confirmed.',
        humanActionRequired: ok ? 'None.' : 'Verify the control-state backend is reachable; a stale instance may still hold local arm state.',
        suggestedFix: ok ? 'No action required.' : 'Restore the durable backend, then disarm again.'
      });
      auditEvent('LIVE_DISARMED', `LIVE trading disarmed (distributedRevoked=${ok})`, { tradingMode: 'LIVE' });
      res.json({ ok: true, paper: adapter.isPaper, distributedRevoked: ok, ...off });
    })();
  });

  // ---------------------------------------------------------------------------
  // Layered production connectivity diagnostic (secret-free): names the exact
  // layer of browser → MarineDrive API → Alpaca that is failing.
  // ---------------------------------------------------------------------------
  app.get('/api/alpaca/diagnose', requireTerminalAuth, async (req, res) => {
    try {
      const identity = getServerBuildIdentity();
      // Resolve the CURRENT adapter once and use it for BOTH the layered report
      // and the canonical state, so the two halves cannot describe different
      // credential environments.
      const diagAdapter = getAlpacaServerAdapter();
      const report = await runAlpacaDiagnostic({
        adapter: diagAdapter,
        operatorIdentity: String((req as any).verifiedOperator?.email || (req as any).operatorEmail || (req.headers['x-user-id'] as string) || '').trim() || null,
        buildSha: identity.gitShortSha
      });
      // Attach the SAME canonical state the header and AutoTrader read, so the
      // diagnostics panel can never disagree with the connection badge.
      let connection: unknown = null;
      try {
        connection = await assembleAlpacaConnectionState();
      } catch {
        connection = null;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...report, connection, paper: diagAdapter.isPaper, liveArmed: isLiveArmed() });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'diagnostic failed';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.get('/api/alpaca/account', requireTerminalAuth, async (_req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const acct = await adapter.getAccount() as Record<string, unknown>;
      const gate = adapter.accountGate(acct as Parameters<AlpacaServerAdapter['accountGate']>[0]);
      const body: AlpacaAccountResponse = {
        ok: true,
        account: acct,
        gate: { allowed: gate.allowed, reasons: gate.reasons },
        environment: adapter.isPaper ? 'PAPER' : 'LIVE',
      };
      // Preserve backwards compat: also expose `raw` alias and `env`/`configured`
      (body as unknown as Record<string, unknown>).raw = acct;
      res.json(body);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca account fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /**
   * GET /api/alpaca/assets — active US-equity asset metadata (MD-ASSET-01).
   * Read-only, terminal-auth, bounded cache. Surfaces tradable/shortable/
   * borrow_status/fractionable + order-validation fields so the operator can
   * see exactly what the broker reports for the configured universe. Never trades.
   */
  app.get('/api/alpaca/assets', requireTerminalAuth, async (_req, res) => {
    try {
      const assets = await getUsEquityAssets();
      if (!assets) {
        return res.status(503).json({ ok: false, error: 'Asset metadata unavailable (no credentials or fetch failed).' });
      }
      res.setHeader('Cache-Control', 'no-store');
      const list = [...assets.entries()].map(([symbol, m]) => ({
        symbol,
        tradable: m.tradable,
        shortable: m.shortable,
        easyToBorrow: m.easyToBorrow,
        borrowStatus: m.borrowStatus ?? null,
        fractionable: m.fractionable,
        minOrderSize: m.minOrderSize,
        minTradeIncrement: m.minTradeIncrement
      }));
      res.json({ ok: true, count: list.length, assets: list });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Asset metadata fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // Off-hours-aware connectivity heartbeat (GG-MD-HB-001). A bounded, cached
  // authenticated REST probe that proves Alpaca is reachable even while the US
  // market is closed and the stream is quiet. Read-only; carries no secrets.
  app.get('/api/alpaca/heartbeat', requireTerminalAuth, async (_req, res) => {
    try {
      const snapshot = await alpacaHeartbeat.probe();
      const session = getMarketSessionET();
      const stream = streamHub.getStatusSnapshot();
      const streamPhase = stream.phase;
      const transportUp = streamPhase === 'AUTH_OK' || streamPhase === 'STREAMING';
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        ...snapshot,
        market: {
          status: session.status,
          state: session.state,
          isHoliday: session.isHoliday,
          reason: session.reason
        },
        stream: {
          status: stream.status,
          connected: stream.status === 'WS_CONNECTED',
          transportUp,
          phase: streamPhase,
          lastDataAgeMs: stream.lastDataAgeMs,
          // Diagnostics: why the stream is not fully connected (secret-free).
          authFails: stream.authFails,
          retryBlocked: stream.retryBlocked,
          lastError: stream.lastError,
          feed: stream.feed,
          wsUrl: stream.wsUrl,
          ackedSubscriptionsCount: stream.ackedSubscriptionsCount,
          requestedSymbolsCount: stream.requestedSymbolsCount
        }
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca heartbeat failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /**
   * GET /api/alpaca/connection-state — the single canonical connection truth.
   * The header badge, diagnostics and AutoTrader readiness all read this instead
   * of each deriving their own status. Observability only; never trades.
   */
  app.get('/api/alpaca/connection-state', requireTerminalAuth, async (_req, res) => {
    try {
      const state = await assembleAlpacaConnectionState();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...state });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca connection-state failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.get('/api/alpaca/positions', requireTerminalAuth, async (_req, res) => {
    try {
      const positions = await adapter.getPositions();
      res.json({ ok: true, positions, environment: adapter.isPaper ? 'PAPER' : 'LIVE' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca positions fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /**
   * POST /api/alpaca/live-positions/sync — the browser pushes its LIVE position
   * metadata (symbol/direction/qty/stop/target) so the server can observe LIVE
   * exit levels with no browser attached (F-08). Operator-gated; no orders.
   */
  app.post('/api/alpaca/live-positions/sync', requireOperator, async (req, res) => {
    try {
      const body = (req.body || {}) as { positions?: unknown };
      const count = await saveLivePositions(body.positions);
      res.json({ ok: true, count });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'live-position sync failed' });
    }
  });

  app.get('/api/alpaca/orders', requireTerminalAuth, async (req, res) => {
    try {
      const status = String(req.query.status || 'all');
      const limit = Math.min(500, Number(req.query.limit || 50) || 50);
      const orders = await adapter.getOrders(status, limit);
      res.json({ ok: true, orders });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca orders fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.get('/api/alpaca/quote/:symbol', requireTerminalAuth, async (req, res) => {
    try {
      const symbol = String(req.params.symbol || '').trim().toUpperCase();
      if (!symbol) return res.status(400).json({ ok: false, error: 'symbol required' });
      if (!/^[A-Z0-9.\-:]+$/i.test(symbol) || symbol.length > 32) return res.status(400).json({ ok: false, error: 'Invalid symbol' });
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;
      if (isOptionSymbol(symbol)) {
        const snap = await adapter.getOptionSnapshot(symbol);
        const oi = optionEntitled ? (await adapter.getOpenInterest([symbol]))[symbol] : undefined;
        return res.json({ ok: true, quote: mapOptionSnapshot(symbol, snap, adapter.dataFeed, optionEntitled, oi) });
      }
      const snap = await adapter.getStockSnapshot(symbol);
      res.json({ ok: true, quote: mapAlpacaSnapshot(symbol, snap, adapter.dataFeed, optionEntitled) });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca quote fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.post('/api/alpaca/quotes', requireTerminalAuth, async (req, res) => {
    try {
      const raw: unknown = (req.body as Record<string, unknown>)?.symbols;
      const symbols = Array.isArray(raw) ? raw.map((s: unknown) => String(s)) : [];
      if (symbols.length === 0) return res.status(400).json({ ok: false, error: 'symbols[] required' });
      if (symbols.length > 250) return res.status(400).json({ ok: false, error: 'symbols[] exceeds 250' });
      for (const s of symbols) {
        if (!/^[A-Z0-9.\-:]+$/i.test(s) || s.length > 32) return res.status(400).json({ ok: false, error: `Invalid symbol: ${s}` });
      }
      const upper = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
      const equitySymbols = upper.filter((s) => !isOptionSymbol(s));
      const optionSymbols = upper.filter((s) => isOptionSymbol(s));
      // SRV-004: entitlements, stock snapshots and option snapshots are
      // independent, but were awaited one after another — three serial
      // round-trips per 3s poll. Only the OI lookup depends on the entitlement
      // result, so it stays sequenced after. Failure semantics are unchanged
      // (option snapshots remain fail-soft; a credentials/stock failure still 502s).
      const [entitlements, equitySnapshots, optionSnapshots] = await Promise.all([
        adapter.getEntitlements(),
        equitySymbols.length > 0 ? adapter.getStockSnapshots(equitySymbols) : Promise.resolve({} as Record<string, unknown>),
        optionSymbols.length > 0
          ? adapter.getOptionSnapshots(optionSymbols.slice(0, MAX_OPTION_SNAPSHOT_SYMBOLS)).catch(() => ({}) as Record<string, unknown>)
          : Promise.resolve({} as Record<string, unknown>)
      ]);
      const optionEntitled = entitlements?.options === true;
      const equityMap = equitySnapshots as Record<string, unknown>;
      const optionMap = optionSnapshots as Record<string, unknown>;
      let optionOiMap: Record<string, number> = {};
      if (optionSymbols.length > 0 && optionEntitled) {
        try {
          optionOiMap = await adapter.getOpenInterest(optionSymbols);
        } catch {
          optionOiMap = {};
        }
      }
      const quotes: Array<AlpacaQuoteOut | AlpacaOptionSnapshotOut> = [];
      // F-15: record server-observed trusted quotes so client evidence claims can
      // be corroborated against something the server actually saw.
      for (const s of equitySymbols) {
        const mapped = mapAlpacaSnapshot(s, equityMap[s], adapter.dataFeed, optionEntitled);
        if (mapped.source === 'ALPACA_LIVE') recordTrustedQuoteObservation(s);
        quotes.push(mapped);
      }
      for (const s of optionSymbols) {
        const mapped = mapOptionSnapshot(s, optionMap[s], adapter.dataFeed, optionEntitled, optionOiMap[s]);
        if (mapped.source === 'ALPACA_LIVE') recordTrustedQuoteObservation(s);
        quotes.push(mapped);
      }
      res.json({ ok: true, quotes });

      // SRV-006: advance simulated rejected-trade outcomes from these genuine
      // prices (research-only; never affects the response or the trading path).
      try {
        const prices: Record<string, number> = {};
        for (const q of quotes) {
          const sym = String((q as { symbol?: unknown }).symbol || '');
          const px = Number((q as { lastPrice?: unknown }).lastPrice);
          if (sym && Number.isFinite(px) && px > 0) prices[sym] = px;
        }
        if (Object.keys(prices).length > 0) updateRejectedTradesWithLivePrices(prices);
      } catch {
        // fire-and-forget: a rejected-trade bookkeeping failure must not fail quotes
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca snapshots fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // SWING LAB (research-only): historical daily bars for prospective measurement.
  app.get('/api/alpaca/historical', requireTerminalAuth, async (req, res) => {
    try {
      const symbol = String((req.query as Record<string, unknown>).symbol ?? '').trim().toUpperCase();
      if (!symbol || !/^[A-Z0-9.\-:]+$/.test(symbol) || symbol.length > 32) {
        return res.status(400).json({ ok: false, error: 'Invalid symbol.' });
      }
      const timeframe = String((req.query as Record<string, unknown>).timeframe ?? '1Day');
      const limitRaw = Number((req.query as Record<string, unknown>).days ?? 120);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 120;
      const data = await adapter.getHistoricalBars(symbol, timeframe, limit);
      const bars = Array.isArray((data as any)?.bars) ? (data as any).bars : [];
      res.json({ ok: true, symbol, timeframe, candles: bars });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca historical bars fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // SWING LAB (research-only): cheap broad-universe discovery. Fail-soft when the
  // account is not entitled to the screener — the client falls back to its curated list.
  app.get('/api/alpaca/screener/most-actives', requireTerminalAuth, async (req, res) => {
    try {
      const top = Math.min(100, Math.max(1, Number(req.query.top) || 100));
      const by = req.query.by === 'trades' ? 'trades' : 'volume';
      const data = await adapter.getScreenerMostActives(top, by) as Record<string, unknown>;
      const rows = Array.isArray(data.most_actives) ? data.most_actives : [];
      const mostActives = rows
        .map((r) => {
          const row = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
          return { symbol: String(row.symbol || '').toUpperCase(), volume: Number(row.volume) || 0, tradeCount: Number(row.trade_count) || 0 };
        })
        .filter((r) => /^[A-Z0-9.\-]{1,10}$/.test(r.symbol));
      res.json({ ok: true, mostActives, lastUpdated: data.last_updated ?? null });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca most-actives fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.get('/api/alpaca/screener/movers', requireTerminalAuth, async (req, res) => {
    try {
      const top = Math.min(50, Math.max(1, Number(req.query.top) || 50));
      const data = await adapter.getScreenerMovers(top) as Record<string, unknown>;
      const norm = (rows: unknown) => (Array.isArray(rows) ? rows : [])
        .map((r) => {
          const row = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
          return {
            symbol: String(row.symbol || '').toUpperCase(),
            percentChange: Number(row.percent_change),
            change: Number(row.change),
            price: Number(row.price)
          };
        })
        .filter((r) => /^[A-Z0-9.\-]{1,10}$/.test(r.symbol));
      res.json({ ok: true, gainers: norm(data.gainers), losers: norm(data.losers), lastUpdated: data.last_updated ?? null });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca movers fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.post('/api/alpaca/order', requireOperator, async (req, res) => {
    try {
      // Real-money placement is allowed only while the operator has explicitly
      // armed it. The arm expires on its own and is never persisted, so a restart
      // can never resume live placement. Every other gate below is unchanged.
      if (!adapter.isPaper && !isLiveArmed()) {
        return res.status(403).json({
          ok: false,
          code: 'LIVE_NOT_ARMED',
          error: 'LIVE order placement requires an active arm. ARM LIVE → CONFIRM LIVE first.'
        });
      }
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      // GG-MD-EXEC-06: SHADOW must never reach the broker. Only an explicit LIVE
      // intent tag is accepted; a missing/SHADOW tag is rejected and recorded so a
      // client-side mode leak becomes a visible violation, not a silent paper fill.
      const intentMode = String((body.tradingMode as unknown) ?? '').toUpperCase();
      if (intentMode !== 'LIVE') {
        const symbol = String((body.symbol as unknown) ?? '').slice(0, 32);
        recordShadowOrderRejection(symbol);
        notify({
          severity: 'WARNING',
          component: 'EXECUTION',
          eventCode: 'SHADOW_ORDER_REJECTED',
          title: 'Broker order rejected (no LIVE intent)',
          whatHappened: `An order for ${symbol || 'unknown'} reached the broker without a tradingMode=LIVE tag.`,
          impact: 'The order was NOT placed. SHADOW must simulate in-app.',
          automaticActionTaken: 'Request rejected with 403 SHADOW_ORDER_REJECTED.',
          humanActionRequired: 'Investigate the caller if this was unexpected.',
          suggestedFix: 'None if expected; otherwise check the client execution choke point.'
        });
        return res.status(403).json({
          ok: false,
          code: 'SHADOW_ORDER_REJECTED',
          error: 'Broker orders require an explicit tradingMode=LIVE tag; SHADOW must simulate in-app.'
        });
      }
      const v = validateOrderBody(body);
      if (v.ok === false) return res.status(400).json({ ok: false, error: v.error });

      const acct = await adapter.getAccount() as Record<string, unknown>;
      const gate = adapter.accountGate(acct as Parameters<AlpacaServerAdapter['accountGate']>[0]);
      if (!gate.allowed) {
        return res.status(403).json({ ok: false, error: 'Account gate blocked order', reasons: gate.reasons });
      }
      // GGMD-03: server-side risk admission is the final authority before any
      // broker call. A reduce-only close/cancel flattens exposure even under a
      // halt; new exposure is blocked on kill switch / loss limits.
      // Job 1: identity scoping derives from the verified Firebase operator, never
      // from a client-supplied x-user-id.
      const userId = requestUserId(req as any);
      // C2: refresh the account-equity basis for the daily-loss circuit breaker
      // from broker truth before risk admission reads it.
      const accountEquity = Number((acct as any)?.equity ?? (acct as any)?.portfolio_value);
      if (Number.isFinite(accountEquity) && accountEquity > 0) {
        try { updateRiskParameters({ accountEquity }, userId); } catch { /* non-fatal */ }
      }
      // H1: derive reduce-only from broker positions, never trust a client flag.
      let reduceOnly = false;
      if (body.reduceOnly === true) {
        try {
          const positions = await adapter.getPositions().catch(() => [] as any[]);
          const symbol = String((body.symbol as unknown) ?? '').toUpperCase();
          const held = positions.find((p: any) => String(p?.symbol ?? '').toUpperCase() === symbol);
          const heldQty = Number((held as any)?.qty ?? 0);
          const orderQty = Number((body.qty as unknown) ?? 0);
          const orderSide = String((body.side as unknown) ?? '').toLowerCase();
          reduceOnly = orderQty > 0 &&
            ((heldQty > 0 && orderSide === 'sell' && orderQty <= heldQty) ||
             (heldQty < 0 && orderSide === 'buy' && orderQty <= Math.abs(heldQty)));
        } catch {
          reduceOnly = false; // unknown → fail closed to the full risk admission
        }
      }
      const admission = evaluateServerRiskAdmission({ userId, isRiskReducing: reduceOnly, mode: 'LIVE' });
      if (!admission.allowed) {
        return res.status(403).json({ ok: false, error: admission.reason, riskState: admission.riskState });
      }
      const typed = body as { symbol: string; qty: string | number; side: 'buy' | 'sell'; type: string; time_in_force?: string; limit_price?: string | number; stop_price?: string | number; client_order_id?: string; attemptKey?: string; extended_hours?: boolean };
      const attemptKey = typeof typed.attemptKey === 'string' && typed.attemptKey.trim() && typed.attemptKey.trim().length <= 64
        ? typed.attemptKey.trim()
        : undefined;
      const effectiveClientId = typed.client_order_id && String(typed.client_order_id).trim()
        ? String(typed.client_order_id).trim()
        : AlpacaServerAdapter.deriveExecutionAttemptId({
            symbol: typed.symbol,
            side: typed.side,
            qty: typed.qty,
            type: typed.type,
            limitPrice: typed.limit_price,
            attemptKey,
          });
      const order = await adapter.placeOrder({
        symbol: String(typed.symbol),
        qty: typed.qty,
        side: typed.side,
        type: typed.type as 'market' | 'limit' | 'stop' | 'stop_limit',
        time_in_force: typed.time_in_force,
        limit_price: typed.limit_price,
        stop_price: typed.stop_price,
        client_order_id: effectiveClientId,
        extended_hours: typed.extended_hours === true ? true : undefined,
      });
      res.json({ ok: true, order });
      // Real-money fills are operator-relevant; paper orders are simulations and
      // are intentionally not alerted (dedup would collapse bursts anyway).
      if (!adapter.isPaper) {
        notify({
          severity: 'WARNING',
          component: 'EXECUTION',
          eventCode: 'ORDER_SUBMITTED',
          title: `Live order submitted: ${String(typed.symbol)}`,
          whatHappened: `${String(typed.side).toUpperCase()} ${String(typed.qty)} ${String(typed.symbol)} (${String(typed.type)}) sent to Alpaca.`,
          impact: 'Real position may be opened or closed.',
          automaticActionTaken: 'Order lifecycle tracking engaged.',
          humanActionRequired: 'Monitor the order until it reaches a terminal state.',
          suggestedFix: 'No action required.'
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca order failed';
      if (!adapter.isPaper) {
        notify({
          severity: 'WARNING',
          component: 'EXECUTION',
          eventCode: 'ORDER_FAILED',
          title: 'Live order failed',
          whatHappened: `Alpaca rejected the order request: ${msg}`,
          impact: 'The intended position may not exist.',
          automaticActionTaken: 'None.',
          humanActionRequired: 'Verify positions and reconcile before retrying.',
          suggestedFix: 'Check account gate, buying power and the order payload.'
        });
      }
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.post('/api/alpaca/cancel', requireTerminalAuth, async (req, res) => {
    try {
      // Cancelling a resting order reduces broker exposure and stops unintended fills.
      // Even if the short-lived LIVE arm has expired, authenticated cancellation is
      // permitted so the operator is never trapped with a resting live order.
      if (!adapter.isPaper && !isLiveArmed()) {
        console.warn('[Alpaca] Cancelling LIVE order while disarmed (risk-reducing operation permitted for authenticated operator).');
      }
      const orderId = String(((req.body as Record<string, unknown>)?.orderId as unknown) ?? '');
      if (!orderId) return res.status(400).json({ ok: false, error: 'orderId required' });
      if (orderId.length > 64) return res.status(400).json({ ok: false, error: 'orderId too long' });
      const cancelled = await adapter.cancelOrder(orderId);
      res.json({ ok: true, cancelled });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Alpaca cancel failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // ---------------------------------------------------------------------------
  // Authoritative ET clock & calendar (GG-MD-CLK-001). Session logic lives in
  // the shared `server/utils/usMarketSession.ts` module (bounded 30-entry
  // cache) so every route shares one gate — no IST logic in this path.
  // ---------------------------------------------------------------------------

  /** Authoritative ET clock endpoint — fail-closed when clock unavailable. */
  app.get('/api/alpaca/v2/clock', requireTerminalAuth, (_req, res) => {
    try {
      const now = new Date();
      const session = getMarketSessionET(now);
      res.json({
        ok: true,
        timezone: ET_TIMEZONE,
        etDateKey: etDateKey(now.getTime()),
        etMinutesOfDay: etMinutesOfDay(now.getTime()),
        marketSession: session.status,
        state: session.state,
        timeOfDayBucket: session.bucket,
        isHoliday: session.isHoliday,
        reason: session.reason,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'clock unavailable' });
    }
  });

  /** Authoritative ET calendar endpoint — bounded cache (max 30 entries). */
  app.get('/api/alpaca/v2/calendar', requireTerminalAuth, (_req, res) => {
    try {
      const today = etDateKey(Date.now());
      const days: Array<{ date: string; isTradingDay: boolean; state: string; reason: string }> = [];
      const now = new Date();
      for (let i = 0; i < 30; i += 1) {
        const d = new Date(now.getTime() + i * 86_400_000);
        const key = etDateKey(d.getTime());
        const sess = getMarketSessionET(d);
        days.push({ date: key, isTradingDay: isTradingDateET(key), state: sess.state, reason: sess.reason });
      }
      res.json({ ok: true, timezone: ET_TIMEZONE, currentETDateKey: today, calendar: days });
    } catch {
      res.status(500).json({ ok: false, error: 'calendar unavailable' });
    }
  });

  // ---------------------------------------------------------------------------
  // Option contract routes (GG-MD-OPT-001)
  // ---------------------------------------------------------------------------
  const MAX_CONTRACTS_PER_REQUEST = 250;
  const MAX_CONTRACTS_TOTAL = 1000;
  const MAX_OPTION_SNAPSHOT_SYMBOLS = 100;

  function optionalNumber(v: unknown): number | undefined {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }

  function mapOptionContract(raw: any, optionEntitlement = false): AlpacaOptionContractOut {
    const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const occSymbol = String(d.symbol || d.id || '');
    const parsed = parseOCCSymbol(occSymbol);
    const tradability = isTradableOptionContract({
      expirationDate: parsed.expirationDate,
      strikePrice: parsed.strikePrice,
      optionType: parsed.optionType,
      rootSymbol: parsed.rootSymbol
    });

    return {
      id: occSymbol,
      symbol: occSymbol,
      tradingsymbol: parsed.displaySymbol,
      exchange: String(d.exchange || 'OPRA'),
      underlyingSymbol: String(d.underlying_symbol || parsed.rootSymbol),
      underlyingAssetId: String(d.underlying_asset_id || ''),
      optionType: parsed.optionType,
      style: String(d.style || 'american') as 'american' | 'european',
      strikePrice: parsed.strikePrice,
      multiplier: optionalNumber(d.multiplier) ?? US_OPTION_LOT_SIZE,
      expirationDate: parsed.expirationDateStr,
      expirationDateStr: parsed.displaySymbol.split(' ').slice(-3).join(' '),
      status: (String(d.status || 'active') as 'active' | 'inactive'),
      tradable: tradability.tradable,
      tradabilityReasons: tradability.reasons,
      lotSize: US_OPTION_LOT_SIZE,
      openInterest: optionalNumber(d.open_interest),
      openInterestDate: typeof d.open_interest_date === 'string' ? d.open_interest_date : undefined,
      closePrice: optionalNumber(d.close_price),
      closePriceDate: typeof d.close_price_date === 'string' ? d.close_price_date : undefined,
      provenance: 'ALPACA',
      feedProvenance: optionEntitlement ? 'OPRA' : 'INDICATIVE'
    };
  }

  // Canonical mapping lives in `server/alpacaQuoteMapping.ts` so the server-side
  // AutoTrader executor shares the exact same trust gate as this REST path.
  function mapOptionSnapshot(symbol: string, data: unknown, feed: 'IEX' | 'SIP', optionEntitlement = false, openInterest?: number): AlpacaOptionSnapshotOut {
    return mapAlpacaOptionSnapshot(symbol, data, feed, optionEntitlement, openInterest);
  }

  /** GET /api/alpaca/options/contracts — List option contracts with pagination. */
  app.get('/api/alpaca/options/contracts', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;

      const underlyingRaw = String(req.query.underlying_symbols || '');
      const underlyingSymbols = underlyingRaw
        ? underlyingRaw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
        : [];

      const params = {
        underlyingSymbols: underlyingSymbols.length > 0 ? underlyingSymbols : undefined,
        expirationDate: String(req.query.expiration_date || '').trim() || undefined,
        expirationDateGte: String(req.query.expiration_date_gte || '').trim() || undefined,
        expirationDateLte: String(req.query.expiration_date_lte || '').trim() || undefined,
        strikePriceGte: req.query.strike_price_gte !== undefined ? Number(req.query.strike_price_gte) : undefined,
        strikePriceLte: req.query.strike_price_lte !== undefined ? Number(req.query.strike_price_lte) : undefined,
        type: (req.query.type === 'call' || req.query.type === 'put') ? req.query.type as 'call' | 'put' : undefined,
        status: (req.query.status === 'active' || req.query.status === 'inactive') ? req.query.status as 'active' | 'inactive' : undefined,
        limit: Math.min(MAX_CONTRACTS_PER_REQUEST, Number(req.query.limit || 250) || 250),
        pageToken: String(req.query.page_token || '').trim() || undefined
      };

      let allContracts: any[] = [];
      let nextPageToken = params.pageToken;
      let totalFetched = 0;

      do {
        const result = await adapter.getOptionContracts({ ...params, pageToken: nextPageToken, limit: params.limit });
        allContracts.push(...result.contracts);
        totalFetched += result.contracts.length;
        nextPageToken = result.nextPageToken;
        if (totalFetched >= MAX_CONTRACTS_TOTAL) break;
      } while (nextPageToken);

      const contracts: AlpacaOptionContractOut[] = allContracts.slice(0, MAX_CONTRACTS_TOTAL).map(c => mapOptionContract(c, optionEntitled));

      const response: AlpacaOptionContractsResponse = {
        ok: true,
        contracts,
        nextPageToken: nextPageToken || null,
        underlyingSymbols,
        filter: {
          expirationDate: params.expirationDate,
          expirationDateGte: params.expirationDateGte,
          expirationDateLte: params.expirationDateLte,
          strikePriceGte: params.strikePriceGte,
          strikePriceLte: params.strikePriceLte,
          type: params.type,
          status: params.status
        }
      };
      res.json(response);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Option contracts fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /** GET /api/alpaca/options/contracts/:symbol — Get single option contract by OCC symbol. */
  app.get('/api/alpaca/options/contracts/:symbol', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;

      const occSymbol = String(req.params.symbol || '').trim().toUpperCase();
      if (!occSymbol) return res.status(400).json({ ok: false, error: 'symbol required' });

      const contract = await adapter.getOptionContract(occSymbol);
      if (!contract) return res.status(404).json({ ok: false, error: 'Option contract not found' });

      res.json({ ok: true, contract: mapOptionContract(contract, optionEntitled) });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Option contract fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /** GET /api/alpaca/options/quote/:symbol — Get option quote/snapshot by OCC symbol. */
  app.get('/api/alpaca/options/quote/:symbol', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;

      const occSymbol = String(req.params.symbol || '').trim().toUpperCase();
      if (!occSymbol) return res.status(400).json({ ok: false, error: 'symbol required' });

      const snap = await adapter.getOptionSnapshot(occSymbol);
      if (!snap) return res.status(404).json({ ok: false, error: 'Option snapshot not found' });

      const oi = optionEntitled ? (await adapter.getOpenInterest([occSymbol]))[occSymbol] : undefined;
      res.json({ ok: true, quote: mapOptionSnapshot(occSymbol, snap, adapter.dataFeed, optionEntitled, oi) });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Option quote fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /** POST /api/alpaca/options/quotes — Batch option quotes by OCC symbols. */
  app.post('/api/alpaca/options/quotes', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;

      const raw: unknown = (req.body as Record<string, unknown>)?.symbols;
      const symbols = Array.isArray(raw) ? raw.map((s: unknown) => String(s).trim().toUpperCase()) : [];
      if (symbols.length === 0) return res.status(400).json({ ok: false, error: 'symbols[] required' });
      if (symbols.length > MAX_OPTION_SNAPSHOT_SYMBOLS) return res.status(400).json({ ok: false, error: `symbols[] exceeds ${MAX_OPTION_SNAPSHOT_SYMBOLS}` });

      const snapshotMap = await adapter.getOptionSnapshots(symbols);
      let oiMap: Record<string, number> = {};
      if (optionEntitled) {
        try {
          oiMap = await adapter.getOpenInterest(symbols);
        } catch {
          oiMap = {};
        }
      }
      const quotes: AlpacaOptionSnapshotOut[] = symbols.map((s) => mapOptionSnapshot(s, (snapshotMap as Record<string, unknown>)[s], adapter.dataFeed, optionEntitled, oiMap[s]));
      res.json({ ok: true, quotes });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Option snapshots fetch failed';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  /** GET /api/alpaca/options/chain — Get option chain for an underlying (convenience endpoint). */
  app.get('/api/alpaca/options/chain', requireTerminalAuth, async (req, res) => {
    try {
      if (!adapter.hasCredentials()) {
        return res.status(503).json({ ok: false, error: 'Alpaca credentials not configured (server-side).' });
      }
      const entitlements = await adapter.getEntitlements();
      const optionEntitled = entitlements?.options === true;

      const underlying = String(req.query.underlying || '').trim().toUpperCase();
      if (!underlying) return res.status(400).json({ ok: false, error: 'underlying required' });

      const expiration = String(req.query.expiration || '').trim() || undefined;
      const result = await adapter.getOptionContracts({
        underlyingSymbols: [underlying],
        expirationDate: expiration,
        status: 'active',
        limit: MAX_CONTRACTS_TOTAL
      });

      const contracts: AlpacaOptionContractOut[] = result.contracts.map(c => mapOptionContract(c, optionEntitled));
      const calls = contracts.filter(c => c.optionType === 'call').sort((a, b) => a.strikePrice - b.strikePrice);
      const puts = contracts.filter(c => c.optionType === 'put').sort((a, b) => a.strikePrice - b.strikePrice);
      // Bounded diagnostic (one line per request) so a chain that renders empty
      // is diagnosable from the runtime log without a browser network capture.
      const expirations = new Set(contracts.map((c) => c.expirationDate).filter(Boolean)).size;
      console.log(`[OptionChain] underlying=${underlying} entitled=${optionEntitled} contracts=${contracts.length} calls=${calls.length} puts=${puts.length} expirations=${expirations}`);

      res.json({ ok: true, underlying, expiration, calls, puts });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Option chain fetch failed';
      console.warn(`[OptionChain] underlying=${String(req.query.underlying || '')} failed: ${msg}`);
      res.status(502).json({ ok: false, error: msg });
    }
  });
  return streamHub;
}
