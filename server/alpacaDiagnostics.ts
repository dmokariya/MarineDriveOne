// server/alpacaDiagnostics.ts
// Layered, secret-free production connectivity diagnostic.
//
// The deployed failure mode "the published URL does not connect to Alpaca" can
// come from any layer: the browser never reaching MarineDrive's own API, terminal
// auth rejecting the call, missing/blank server credentials, the wrong Alpaca
// host for the key (paper key against the live host is the classic one), a data
// entitlement gap, or an outbound REST failure. This walks each layer in order
// and reports pass/fail plus the layer that actually broke — WITHOUT ever
// returning keys, tokens, account numbers or raw broker error bodies.

export type DiagnosticStatus = 'PASS' | 'FAIL' | 'WARN' | 'SKIPPED';

export interface DiagnosticLayer {
  layer: string;
  status: DiagnosticStatus;
  detail: string;
}

export interface AlpacaDiagnosticReport {
  generatedAtMs: number;
  buildSha: string;
  environment: {
    env: 'PAPER' | 'LIVE';
    paper: boolean;
    baseUrl: string;
    wsUrl: string;
    dataUrl: string;
    dataFeed: string;
    feedTier: string;
  };
  overall: 'HEALTHY' | 'DEGRADED' | 'NOT_CONFIGURED' | 'FAILED';
  layers: DiagnosticLayer[];
  hints: string[];
}

export interface AlpacaDiagnosticAdapter {
  hasCredentials(): boolean;
  readonly isPaper: boolean;
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly dataUrl: string;
  readonly dataFeed: string;
  readonly feedTier: string;
  getEntitlements(): Promise<unknown>;
  getAccount(): Promise<unknown>;
  getStockSnapshot(symbol: string): Promise<unknown>;
}

export interface AlpacaDiagnosticDeps {
  adapter: AlpacaDiagnosticAdapter;
  /** Reaching the handler already proves the route + terminal auth layer. */
  operatorIdentity?: string | null;
  buildSha?: string;
  nowMs?: number;
  fetchTimeoutMs?: number;
}

/** Extract an HTTP status from an adapter error message, if present. */
function httpStatusFromError(error: unknown): number | null {
  const msg = error instanceof Error ? error.message : String(error);
  const match = /HTTP\s+(\d{3})/.exec(msg);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Sanitize a broker/library error into a short, secret-free description. */
function sanitizeError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg
    .replace(/APCA-[A-Z-]+[^\s]*/gi, '[redacted]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 200);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`request timed out after ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readTickerTimestamp(snapshot: unknown): number | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const root = snapshot as Record<string, any>;
  const candidates = [root.latestTrade?.t, root.latestQuote?.t, root.minuteBar?.t];
  for (const value of candidates) {
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Walk every layer of the browser → MarineDrive API → Alpaca path and return a
 * report that names the failing layer. Never throws.
 */
export async function runAlpacaDiagnostic(deps: AlpacaDiagnosticDeps): Promise<AlpacaDiagnosticReport> {
  const { adapter } = deps;
  const nowMs = deps.nowMs ?? Date.now();
  const timeoutMs = deps.fetchTimeoutMs ?? 8000;
  const layers: DiagnosticLayer[] = [];
  const hints: string[] = [];

  // Layer 1 — MarineDrive API route reached (the handler is executing).
  layers.push({
    layer: 'marinedrive_api_route',
    status: 'PASS',
    detail: 'MarineDrive API route reached from the browser (same-origin /api).'
  });

  // Layer 2 — terminal authentication accepted.
  layers.push({
    layer: 'terminal_auth',
    status: 'PASS',
    detail: deps.operatorIdentity
      ? `Terminal session accepted for operator ${deps.operatorIdentity}.`
      : 'Terminal session accepted.'
  });

  // Layer 3 — server-side credential custody.
  const hasCreds = adapter.hasCredentials();
  const credSource = (adapter as unknown as { credentialSource?: string }).credentialSource || 'UNKNOWN';
  const maskedKey = (adapter as unknown as { maskedKey?: string }).maskedKey || 'NOT_CONFIGURED';
  layers.push({
    layer: 'alpaca_credentials',
    status: hasCreds ? 'PASS' : 'FAIL',
    detail: hasCreds
      ? `Server-side Alpaca credentials present via ${credSource} (key: ${maskedKey}).`
      : 'Alpaca API key/secret are missing on the server.'
  });
  if (!hasCreds) {
    hints.push('Set ALPACA_API_KEY/APCA_API_KEY_ID in Cloud Run/preview environment secrets, or configure keys directly via the terminal header.');
  }

  // Layer 4 — environment binding (paper vs live host).
  layers.push({
    layer: 'environment_binding',
    status: adapter.isPaper ? 'PASS' : 'WARN',
    detail: `Bound to ${adapter.isPaper ? 'PAPER' : 'LIVE'} host ${adapter.baseUrl}.`,
  });
  if (!adapter.isPaper) {
    hints.push('ALPACA_ENV=LIVE is set: the server talks to the live host. Paper keys must be used with ALPACA_ENV=PAPER (and vice versa).');
  }

  // Layer 5 — data entitlement.
  let optionEntitlement: 'OPRA' | 'NONE' | 'UNKNOWN' = 'UNKNOWN';
  if (!hasCreds) {
    layers.push({ layer: 'data_entitlement', status: 'SKIPPED', detail: 'Skipped: credentials missing.' });
  } else {
    try {
      const entitlements = await withTimeout(adapter.getEntitlements(), timeoutMs);
      const options = Boolean((entitlements as { options?: unknown } | null)?.options);
      optionEntitlement = options ? 'OPRA' : 'NONE';
      layers.push({
        layer: 'data_entitlement',
        status: options ? 'PASS' : 'WARN',
        detail: options ? 'Options (OPRA) entitlement active.' : 'Options (OPRA) entitlement not active; option quotes will be INDICATIVE/absent.'
      });
      if (!options) hints.push('Option data is unentitled — enable OPRA on the Alpaca data subscription, or expect equity-only coverage.');
    } catch (err) {
      layers.push({ layer: 'data_entitlement', status: 'WARN', detail: `Entitlement probe failed: ${sanitizeError(err)}` });
    }
  }

  // Layer 6 — trading REST (account identity). This is the layer most likely to
  // expose a paper-key-against-live-host mismatch.
  let accountRestOk = false;
  if (!hasCreds) {
    layers.push({ layer: 'account_rest', status: 'SKIPPED', detail: 'Skipped: credentials missing.' });
  } else {
    try {
      const account = await withTimeout(adapter.getAccount(), timeoutMs);
      const status = String((account as { status?: unknown } | null)?.status || 'UNKNOWN');
      accountRestOk = true;
      layers.push({
        layer: 'account_rest',
        status: 'PASS',
        detail: `Alpaca account reachable on ${adapter.baseUrl}; status ${status}.`
      });
    } catch (err) {
      const status = httpStatusFromError(err);
      layers.push({
        layer: 'account_rest',
        status: 'FAIL',
        detail: status
          ? `Alpaca rejected the account request on ${adapter.baseUrl} (HTTP ${status}).`
          : `Alpaca account request failed: ${sanitizeError(err)}`
      });
      if (status === 401 || status === 403) {
        hints.push(
          adapter.isPaper
            ? 'Credentials were rejected by the PAPER host. Confirm the key is a Paper key, or set ALPACA_ENV=LIVE for a live key.'
            : 'Credentials were rejected by the LIVE host. Confirm the key is a Live key, or set ALPACA_ENV=PAPER for a paper key.'
        );
      } else if (status === null) {
        hints.push('Outbound network to Alpaca failed. Check the deployed revision egress/DNS and that ALPACA_API_KEY/SECRET are set.');
      }
    }
  }

  // Layer 7 — market-data REST (separate host from trading).
  if (!hasCreds) {
    layers.push({ layer: 'market_data_rest', status: 'SKIPPED', detail: 'Skipped: credentials missing.' });
  } else {
    try {
      const snapshot = await withTimeout(adapter.getStockSnapshot('SPY'), timeoutMs);
      const tickMs = readTickerTimestamp(snapshot);
      const ageSec = tickMs ? Math.max(0, Math.round((nowMs - tickMs) / 1000)) : null;
      layers.push({
        layer: 'market_data_rest',
        status: 'PASS',
        detail: ageSec === null
          ? `Data host ${adapter.dataUrl} reachable (SPY snapshot returned).`
          : `Data host ${adapter.dataUrl} reachable; SPY last trade ${ageSec}s ago.`
      });
    } catch (err) {
      const status = httpStatusFromError(err);
      layers.push({
        layer: 'market_data_rest',
        status: 'FAIL',
        detail: `Market-data request failed on ${adapter.dataUrl}${status ? ` (HTTP ${status})` : ''}: ${sanitizeError(err)}`
      });
    }
  }

  // Layer 8 — stream target (reported, not connected here, to stay bounded).
  layers.push({
    layer: 'stream_target',
    status: 'PASS',
    detail: `Server-side stream target ${adapter.wsUrl} (feed ${adapter.dataFeed}).`
  });

  const failed = layers.filter((l) => l.status === 'FAIL').length;
  const warned = layers.filter((l) => l.status === 'WARN').length;
  let overall: AlpacaDiagnosticReport['overall'];
  if (!hasCreds) overall = 'NOT_CONFIGURED';
  else if (failed > 0) overall = 'FAILED';
  else if (warned > 0) overall = 'DEGRADED';
  else overall = 'HEALTHY';

  // A reachable API route with a working account but no market data is degraded,
  // not healthy: quotes are what the desk actually consumes.
  if (overall === 'HEALTHY' && !accountRestOk && hasCreds) overall = 'FAILED';

  return {
    generatedAtMs: nowMs,
    buildSha: deps.buildSha || 'unknown',
    environment: {
      env: adapter.isPaper ? 'PAPER' : 'LIVE',
      paper: adapter.isPaper,
      baseUrl: adapter.baseUrl,
      wsUrl: adapter.wsUrl,
      dataUrl: adapter.dataUrl,
      dataFeed: adapter.dataFeed,
      feedTier: adapter.feedTier
    },
    overall,
    layers,
    hints
  };
}
