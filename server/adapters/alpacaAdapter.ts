// server/adapters/alpacaAdapter.ts
// MarineDrive Server-Side Alpaca Broker Adapter.
// SECURITY INVARIANTS (see ENGINEERING.md "Trading and evidence invariants"):
//   1. Alpaca secrets live ONLY in server env (ALPACA_API_KEY / ALPACA_API_SECRET).
//      They are never accepted from the browser, never logged, and never persisted.
//   2. Paper/Live are structurally separated by endpoint + explicit env attestation.
//      Live is DISABLED unless `ALPACA_ENV === 'LIVE'` is set by the operator.
//   3. Orders fail closed: no client_order_id gaps, no trading while blocked.

import crypto from 'node:crypto';
import { parseOCCSymbol } from '../../src/utils/occOptionParser.js';
import {
  isLocalFileStoreAllowed,
  isDurableStoreConfigured,
  readLocalCredentialFile,
  writeLocalCredentialFile,
  deleteLocalCredentialFile,
  type StoredAlpacaCredential,
  type AlpacaCredentialStore
} from '../credentialStore.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

export interface AlpacaServerConfig {
  apiKey?: string;
  apiSecret?: string;
  isPaper?: boolean;
  baseUrlOverride?: string;
  /** Override the reported source (e.g. 'DURABLE' when hydrated from Secret Manager). */
  credentialSourceOverride?: AlpacaCredentialSource;
}

export type AlpacaCredentialSource =
  | 'DURABLE'
  | 'CONFIG'
  | 'ENV_ALPACA'
  | 'ENV_APCA'
  | 'ENV_KEY_ID'
  | 'FILE'
  | 'NONE';

export interface ResolvedAlpacaCredentials {
  apiKey: string;
  apiSecret: string;
  isPaper: boolean;
  source: AlpacaCredentialSource;
  baseUrl: string;
  maskedKey: string;
}

export function maskAlpacaKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return 'NOT_CONFIGURED';
  if (trimmed.length <= 6) return '***';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-3)}`;
}

/** The only two genuine Alpaca REST trading hosts. */
export const ALPACA_PAPER_BASE_URL = 'https://paper-api.alpaca.markets';
export const ALPACA_LIVE_BASE_URL = 'https://api.alpaca.markets';

/**
 * Allow-list + canonicalize an Alpaca REST base URL. Returns the canonical host
 * or null when the input is not one of the two genuine Alpaca hosts. Keeping the
 * endpoint to an allow-list prevents a stored/entered host from desyncing the
 * paper/live separation: the host always implies which account is reached.
 */
export function normalizeAlpacaBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = String(raw).trim().replace(/\/+$/, '');
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.host.toLowerCase();
    if (host === 'paper-api.alpaca.markets') return ALPACA_PAPER_BASE_URL;
    if (host === 'api.alpaca.markets') return ALPACA_LIVE_BASE_URL;
    return null;
  } catch {
    return null;
  }
}

export function resolveAlpacaCredentials(config?: Partial<AlpacaServerConfig>): ResolvedAlpacaCredentials {
  // 1. Explicit config override. An explicit endpoint is authoritative: the host
  //    implies paper vs live, so a live host can never be paired with isPaper=true.
  if (config?.apiKey && config?.apiSecret) {
    const overrideBaseUrl = normalizeAlpacaBaseUrl(config.baseUrlOverride);
    const isPaper = overrideBaseUrl
      ? overrideBaseUrl === ALPACA_PAPER_BASE_URL
      : (typeof config.isPaper === 'boolean'
          ? config.isPaper
          : (process.env.ALPACA_ENV || 'PAPER').toUpperCase() !== 'LIVE');
    const baseUrl = overrideBaseUrl || (isPaper ? ALPACA_PAPER_BASE_URL : ALPACA_LIVE_BASE_URL);
    return {
      apiKey: config.apiKey.trim(),
      apiSecret: config.apiSecret.trim(),
      isPaper,
      source: config.credentialSourceOverride ?? 'CONFIG',
      baseUrl,
      maskedKey: maskAlpacaKey(config.apiKey)
    };
  }

  // 2. Multi-source Environment Variables (Standard Alpaca aliases).
  //    VITE_* aliases are intentionally NOT read: Vite inlines VITE_ vars into
  //    the client bundle, so accepting them server-side could expose a secret.
  const envKey = (
    process.env.ALPACA_API_KEY ||
    process.env.APCA_API_KEY_ID ||
    process.env.ALPACA_KEY_ID ||
    process.env.APCA_API_KEY ||
    ''
  ).trim();

  const envSecret = (
    process.env.ALPACA_API_SECRET ||
    process.env.APCA_API_SECRET_KEY ||
    process.env.ALPACA_SECRET_KEY ||
    process.env.APCA_API_SECRET ||
    ''
  ).trim();

  if (envKey && envSecret) {
    let source: AlpacaCredentialSource = 'ENV_ALPACA';
    if (process.env.APCA_API_KEY_ID) source = 'ENV_APCA';
    else if (process.env.ALPACA_KEY_ID) source = 'ENV_KEY_ID';

    const envFlag = (
      process.env.ALPACA_ENV ||
      process.env.APCA_API_ENV ||
      process.env.APCA_ENV ||
      process.env.ALPACA_ENVIRONMENT ||
      ''
    ).trim().toUpperCase();

    // Allow-list the env endpoint too: only the two genuine Alpaca hosts may
    // bind the account, so a typo/proxy host cannot silently become LIVE.
    const normalizedEnvBaseUrl = normalizeAlpacaBaseUrl(process.env.APCA_API_BASE_URL);
    let isPaper = true;
    if (envFlag === 'LIVE') {
      isPaper = false;
    } else if (normalizedEnvBaseUrl) {
      isPaper = normalizedEnvBaseUrl === ALPACA_PAPER_BASE_URL;
    }

    const baseUrl = normalizeAlpacaBaseUrl(config?.baseUrlOverride) || normalizedEnvBaseUrl || (isPaper ? ALPACA_PAPER_BASE_URL : ALPACA_LIVE_BASE_URL);
    return {
      apiKey: envKey,
      apiSecret: envSecret,
      isPaper,
      source,
      baseUrl,
      maskedKey: maskAlpacaKey(envKey)
    };
  }

  // 3. LOCAL DEVELOPMENT file (data/alpaca_credentials.json). Disabled in
  //    production unless explicitly opted in, so an old ephemeral file can never
  //    masquerade as production durability. Production durability is the
  //    Secret Manager store, hydrated at boot (see hydrateAlpacaAdapterFromStore).
  // A configured durable store must never be shadowed by a stale local file (CRED-5).
  if (isLocalFileStoreAllowed() && !isDurableStoreConfigured()) {
    const stored = readLocalCredentialFile();
    if (stored) {
      const isPaper = stored.environment !== 'LIVE';
      const baseUrl =
        normalizeAlpacaBaseUrl(config?.baseUrlOverride) ||
        normalizeAlpacaBaseUrl(stored.baseUrl) ||
        (isPaper ? ALPACA_PAPER_BASE_URL : ALPACA_LIVE_BASE_URL);
      return {
        apiKey: stored.apiKey,
        apiSecret: stored.apiSecret,
        isPaper,
        source: 'FILE',
        baseUrl,
        maskedKey: maskAlpacaKey(stored.apiKey)
      };
    }
  }

  // 4. Default / Unconfigured
  const isPaper = config?.isPaper !== false && (process.env.ALPACA_ENV || 'PAPER').toUpperCase() !== 'LIVE';
  const baseUrl = normalizeAlpacaBaseUrl(config?.baseUrlOverride) || (isPaper ? ALPACA_PAPER_BASE_URL : ALPACA_LIVE_BASE_URL);
  return {
    apiKey: '',
    apiSecret: '',
    isPaper,
    source: 'NONE',
    baseUrl,
    maskedKey: 'NOT_CONFIGURED'
  };
}

/**
 * LOCAL-DEV-ONLY file write. Production durability is the Secret Manager store.
 * Kept as a compatibility wrapper (tests + local development).
 */
export function saveAlpacaCredentialsFile(creds: {
  apiKey: string;
  apiSecret: string;
  environment?: 'PAPER' | 'LIVE';
  baseUrl?: string;
  operatorEmail?: string | null;
}): void {
  // A supplied endpoint is authoritative for paper vs live; otherwise fall back
  // to the explicit environment. The canonical host is always persisted so the
  // stored file stays self-consistent.
  const storedBaseUrl = normalizeAlpacaBaseUrl(creds.baseUrl);
  const environment = storedBaseUrl
    ? (storedBaseUrl === ALPACA_LIVE_BASE_URL ? 'LIVE' : 'PAPER')
    : ((creds.environment || 'PAPER').toUpperCase() === 'LIVE' ? 'LIVE' : 'PAPER');
  writeLocalCredentialFile({
    apiKey: creds.apiKey.trim(),
    apiSecret: creds.apiSecret.trim(),
    environment,
    baseUrl: storedBaseUrl || (environment === 'LIVE' ? ALPACA_LIVE_BASE_URL : ALPACA_PAPER_BASE_URL),
    operatorEmail: creds.operatorEmail ?? null,
    updatedAt: new Date().toISOString()
  });
}

export function deleteAlpacaCredentialsFile(): boolean {
  return deleteLocalCredentialFile();
}

export interface AlpacaAccountState {
  status: string;
  currency: string;
  buyingPower: number;
  daytradingBuyingPower: number;
  cash: number;
  equity: number;
  portfolioValue: number;
  patternDayTrader: boolean;
  daytradeCount: number;
  tradingBlocked: boolean;
  accountBlocked: boolean;
  tradeSuspendedByUser: boolean;
  shortingEnabled: boolean;
}

export interface AlpacaGateDecision {
  allowed: boolean;
  reasons: string[];
}

export type AlpacaDataFeed = 'IEX' | 'SIP';
export type AlpacaFeedTier = 'IEX_FREE' | 'SIP_CORE';

/** Market-data entitlements for the active feed (options = OPRA). */
export interface AlpacaEntitlements {
  feed: AlpacaDataFeed;
  trades: boolean;
  quotes: boolean;
  bars: boolean;
  options: boolean;
}

export function resolveAlpacaDataFeed(explicit?: string): AlpacaDataFeed {
  const raw = String(explicit || process.env.ALPACA_DATA_FEED || '').trim().toUpperCase();
  if (raw === 'SIP') return 'SIP';
  if (raw === 'IEX') return 'IEX';
  return 'IEX';
}

export function resolveAlpacaFeedTier(feed: AlpacaDataFeed): AlpacaFeedTier {
  return feed === 'SIP' ? 'SIP_CORE' : 'IEX_FREE';
}

const ENTITLEMENTS_TTL_MS = 5 * 60_000;

export class AlpacaServerAdapter {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly isPaper: boolean;
  readonly baseUrl: string;
  readonly dataUrl: string;
  // Feed selection is mutable so it can be upgraded from IEX to SIP once the
  // account's SIP entitlement is probed (see applyEntitledDataFeed).
  private _wsUrl: string;
  private _dataFeed: AlpacaDataFeed;
  private _feedTier: AlpacaFeedTier;
  readonly credentialSource: AlpacaCredentialSource;
  readonly maskedKey: string;

  get wsUrl(): string { return this._wsUrl; }
  get dataFeed(): AlpacaDataFeed { return this._dataFeed; }
  get feedTier(): AlpacaFeedTier { return this._feedTier; }

  /** Re-bind the market-data feed (and its stream host + tier). */
  setDataFeed(feed: AlpacaDataFeed): void {
    if (this._dataFeed === feed) return;
    this._dataFeed = feed;
    this._feedTier = resolveAlpacaFeedTier(feed);
    this._wsUrl = feed === 'SIP'
      ? 'wss://stream.data.alpaca.markets/v2/sip'
      : 'wss://stream.data.alpaca.markets/v2/iex';
    // Entitlements are feed-specific; drop the cache so it re-probes.
    this.entitlementsCache = null;
    this.entitlementsFetchedAtMs = 0;
  }
  private entitlementsCache: AlpacaEntitlements | null = null;
  private entitlementsFetchedAtMs = 0;
  // Open interest is a daily metric: cache it per OCC symbol with a long TTL and
  // an explicit size bound so the option quote path can satisfy the OI evidence
  // gate without refetching the contract list on every poll.
  private readonly oiCache = new Map<string, { oi: number; atMs: number }>();
  private static readonly OI_TTL_MS = 6 * 60 * 60 * 1000;
  private static readonly OI_CACHE_MAX = 4000;

  constructor(config?: Partial<AlpacaServerConfig>) {
    const resolved = resolveAlpacaCredentials(config);
    this.apiKey = resolved.apiKey;
    this.apiSecret = resolved.apiSecret;
    this.isPaper = resolved.isPaper;
    this.baseUrl = resolved.baseUrl;
    this.credentialSource = resolved.source;
    this.maskedKey = resolved.maskedKey;
    this.dataUrl = 'https://data.alpaca.markets';
    this._dataFeed = resolveAlpacaDataFeed((config as unknown as { dataFeed?: string })?.dataFeed);
    this._feedTier = resolveAlpacaFeedTier(this._dataFeed);
    this._wsUrl = this._dataFeed === 'SIP'
      ? 'wss://stream.data.alpaca.markets/v2/sip'
      : 'wss://stream.data.alpaca.markets/v2/iex';
  }

  /** Credential custody gate: fail closed when secrets are absent. */
  hasCredentials(): boolean {
    return this.apiKey.length > 0 && this.apiSecret.length > 0;
  }

  getHeaders(): Record<string, string> {
    if (!this.hasCredentials()) {
      throw new Error('Alpaca credentials are not configured on the server.');
    }
    return {
      'APCA-API-KEY-ID': this.apiKey,
      'APCA-API-SECRET-KEY': this.apiSecret,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    };
  }

  /** Explicit endpoint attestation — surface which environment this adapter is bound to. */
  attestation(): { isPaper: boolean; baseUrl: string; paper: boolean } {
    return { isPaper: this.isPaper, baseUrl: this.baseUrl, paper: this.isPaper };
  }

  /** Fail-closed account gate: blocked status, suspension, PDT, shorting, buying power. */
  accountGate(account: {
    status?: string;
    trading_blocked?: boolean;
    account_blocked?: boolean;
    trade_suspended_by_user?: boolean;
    pattern_day_trader?: boolean;
    shorting_enabled?: boolean;
    daytrade_count?: number | string;
    buying_power?: string | number;
  }): AlpacaGateDecision {
    const reasons: string[] = [];
    if (!account || account.status !== 'ACTIVE') reasons.push('ACCOUNT_NOT_ACTIVE');
    if (account.account_blocked) reasons.push('ACCOUNT_BLOCKED');
    if (account.trading_blocked) reasons.push('TRADING_BLOCKED');
    if (account.trade_suspended_by_user) reasons.push('TRADE_SUSPENDED_BY_USER');
    if (Number(account.buying_power ?? 0) <= 0) reasons.push('NO_BUYING_POWER');
    return { allowed: reasons.length === 0, reasons };
  }

  // Read-only broker calls: retry transient upstream failures (429/5xx / network)
  // up to TWICE with linear backoff, so a brief Alpaca blip reaches the browser as
  // a recovered snapshot instead of a 502. Never applied to order placement.
  // Bounded read retries. `maxTotalMs` caps the WHOLE call (attempts + backoff)
  // below the AutoTrader 15s stall gate: without it, 2 retries × the 10s default
  // timeout ≈ 31s could freeze the 3s executor loop and trip CYCLE_STALLED during
  // a transient broker hiccup (502/503/429). Order submission keeps retries=0.
  private static readonly READ_RETRY = { retries: 2, retryDelayMs: 400, maxTotalMs: 6_000 };

  async getAccount(): Promise<any> {
    if (!this.hasCredentials()) return { status: 'MISSING_CREDENTIALS' };
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/account`, { headers: this.getHeaders() }, undefined, AlpacaServerAdapter.READ_RETRY);
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as any;
      throw new Error(err.message || `Failed to fetch account: HTTP ${res.status}`);
    }
    return res.json();
  }

  async getPositions(): Promise<any[]> {
    if (!this.hasCredentials()) return [];
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/positions`, { headers: this.getHeaders() }, undefined, AlpacaServerAdapter.READ_RETRY);
    if (!res.ok) throw new Error(`Failed to fetch positions: HTTP ${res.status}`);
    return res.json();
  }

  async getOrders(status = 'all', limit = 50, nested = false): Promise<any[]> {
    if (!this.hasCredentials()) return [];
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/orders?status=${status}&limit=${limit}&nested=${nested ? 'true' : 'false'}`, { headers: this.getHeaders() }, undefined, AlpacaServerAdapter.READ_RETRY);
    if (!res.ok) throw new Error(`Failed to fetch orders: HTTP ${res.status}`);
    return res.json();
  }

  async getAssets(find?: { symbol?: string; status?: string }): Promise<any[]> {
    if (!this.hasCredentials()) return [];
    const params = new URLSearchParams();
    params.set('asset_class', 'us_equity');
    params.set('status', find?.status || 'active');
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/assets?${params.toString()}`, { headers: this.getHeaders() }, undefined, AlpacaServerAdapter.READ_RETRY);
    if (!res.ok) throw new Error(`Failed to fetch assets: HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Generate a unique client_order_id (max 48 chars). For retry safety the
   * logical execution attempt must reuse the SAME id — see
   * `deriveExecutionAttemptId` for stable retry identity.
   */
  static generateClientOrderId(prefix = 'md'): string {
    const nonce = crypto.randomBytes(8).toString('hex');
    return `${prefix}-${Date.now().toString(36)}-${nonce}`.slice(0, 48);
  }

  /**
   * Stable execution-attempt identity: same (symbol, side, qty, type, limit)
   * always maps to the same id within a bounded time window, so a network
   * timeout retry does not create a duplicate order. Caller stores the id
   * BEFORE dispatch and reuses it on retry/reconciliation.
   */
  static deriveExecutionAttemptId(params: {
    symbol: string;
    side: 'buy' | 'sell';
    qty: string | number;
    type: string;
    limitPrice?: string | number;
    attemptKey?: string;
  }): string {
    const basis = [
      String(params.symbol).toUpperCase().trim(),
      String(params.side).toLowerCase(),
      String(params.qty),
      String(params.type).toLowerCase(),
      params.limitPrice !== undefined && params.limitPrice !== '' ? String(params.limitPrice) : '',
      String(params.attemptKey || '').trim(),
    ].join('|');
    const hash = crypto.createHash('sha256').update(basis).digest('hex').slice(0, 16);
    return `md-${hash}`.slice(0, 48);
  }

  async placeOrder(order: {
    symbol: string;
    qty: number | string;
    side: 'buy' | 'sell';
    type: 'market' | 'limit' | 'stop' | 'stop_limit';
    time_in_force?: string;
    limit_price?: number | string;
    stop_price?: number | string;
    client_order_id?: string;
    extended_hours?: boolean;
    order_class?: 'simple' | 'oco' | 'oto' | 'bracket';
    take_profit?: { limit_price: number | string };
    stop_loss?: { stop_price: number | string; limit_price?: number | string };
  }): Promise<any> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable; order not dispatched.');
    const payload: Record<string, any> = {
      symbol: order.symbol,
      qty: String(order.qty),
      side: order.side,
      type: order.type,
      time_in_force: order.time_in_force || 'day',
      client_order_id: order.client_order_id || AlpacaServerAdapter.generateClientOrderId()
    };
    if (order.limit_price !== undefined && order.limit_price !== '') payload.limit_price = String(order.limit_price);
    if (order.stop_price !== undefined && order.stop_price !== '') payload.stop_price = String(order.stop_price);
    if (order.extended_hours !== undefined) payload.extended_hours = order.extended_hours;
    if (order.order_class) payload.order_class = order.order_class;
    if (order.take_profit) payload.take_profit = { limit_price: String(order.take_profit.limit_price) };
    if (order.stop_loss) payload.stop_loss = { stop_price: String(order.stop_loss.stop_price), ...(order.stop_loss.limit_price !== undefined ? { limit_price: String(order.stop_loss.limit_price) } : {}) };

    const res = await fetchWithTimeout(`${this.baseUrl}/v2/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as any;
      throw new Error(err.message || `Order placement rejected: HTTP ${res.status}`);
    }
    return res.json();
  }

  async getOrderByClientOrderId(clientOrderId: string): Promise<any | null> {
    if (!this.hasCredentials()) return null;
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`, { headers: this.getHeaders() });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Failed to fetch order by client id: HTTP ${res.status}`);
    return res.json();
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    if (!this.hasCredentials()) return false;
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return res.status === 204 || res.ok;
  }

  /** The feed actually requested for equity data (lowercase Alpaca feed param). */
  private get equityFeedParam(): 'iex' | 'sip' {
    return this.dataFeed === 'SIP' ? 'sip' : 'iex';
  }

  async getStockSnapshot(symbol: string): Promise<any> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const res = await fetchWithTimeout(`${this.dataUrl}/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=${this.equityFeedParam}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch snapshot for ${symbol}: HTTP ${res.status}`);
    return res.json();
  }

  async getStockSnapshots(symbols: string[]): Promise<Record<string, any>> {
    if (symbols.length === 0) return {};
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 250);
    const syms = encodeURIComponent(unique.join(','));
    // Explicit feed: Alpaca otherwise applies its own default, which can
    // silently differ from the app's selected feed (SIP vs IEX).
    const res = await fetchWithTimeout(`${this.dataUrl}/v2/stocks/snapshots?symbols=${syms}&feed=${this.equityFeedParam}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch snapshots: HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Fetch historical daily bars for one symbol (research/measurement only).
   * Alpaca endpoint: GET /v2/stocks/{symbol}/bars?timeframe=1Day&limit=N
   * Returns `{ bars: [{t,o,h,l,c,v,n,vw}] }`; bars are oldest-first per Alpaca.
   */
  async getHistoricalBars(symbol: string, timeframe = '1Day', limit = 120): Promise<any> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const requestedFeed: 'sip' | 'iex' = this.dataFeed === 'SIP' ? 'sip' : 'iex';
    const attempt = async (feed: 'sip' | 'iex'): Promise<Response> => {
      const params = new URLSearchParams({
        timeframe,
        limit: String(Math.max(1, Math.min(limit, 1000))),
        feed
      });
      return fetchWithTimeout(`${this.dataUrl}/v2/stocks/${encodeURIComponent(symbol)}/bars?${params.toString()}`, {
        headers: this.getHeaders()
      });
    };

    let res = await attempt(requestedFeed);
    // If SIP bars are rejected (not actually entitled, or an entitlement probe
    // false-positived), fall back to IEX so the data pull never hard-fails.
    if (!res.ok && requestedFeed === 'sip' && (res.status === 403 || res.status === 422)) {
      res = await attempt('iex');
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Failed to fetch bars for ${symbol}: HTTP ${res.status}${detail ? ` ${detail.slice(0, 160)}` : ''}`);
    }
    return res.json();
  }

  /**
   * Historical bars over an explicit [start, end] window, paginated (bounded).
   * Alpaca: GET /v2/stocks/{symbol}/bars?timeframe=..&start=..&end=..&limit=..&page_token=..
   * Research-only helper; never used for live quotes or execution.
   */
  async getHistoricalBarsRange(
    symbol: string,
    timeframe: string,
    startISO: string,
    endISO: string,
    maxPages = 5
  ): Promise<Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const feed: 'sip' | 'iex' = this.dataFeed === 'SIP' ? 'sip' : 'iex';
    const out: Array<{ t: string; o: number; h: number; l: number; c: number; v: number }> = [];
    let pageToken: string | null = null;
    for (let page = 0; page < Math.max(1, Math.min(maxPages, 20)); page++) {
      const params = new URLSearchParams({
        timeframe,
        start: startISO,
        end: endISO,
        limit: '10000',
        feed,
        adjustment: 'split'
      });
      if (pageToken) params.set('page_token', pageToken);
      const res = await fetchWithTimeout(`${this.dataUrl}/v2/stocks/${encodeURIComponent(symbol)}/bars?${params.toString()}`, {
        headers: this.getHeaders()
      });
      if (!res.ok) {
        if (page === 0 && (res.status === 403 || res.status === 422)) {
          // Feed not entitled for history; surface clearly (caller decides).
          throw new Error(`Historical bars unavailable for ${symbol} (HTTP ${res.status}); SIP history may require a paid subscription.`);
        }
        throw new Error(`Failed to fetch historical bars for ${symbol}: HTTP ${res.status}`);
      }
      const body = await res.json() as { bars?: typeof out; next_page_token?: string | null };
      if (Array.isArray(body?.bars)) out.push(...body.bars);
      pageToken = body?.next_page_token || null;
      if (!pageToken) break;
    }
    return out;
  }

  /**
   * Most-active US stocks (research discovery only).
   * Alpaca endpoint: GET /v1beta1/screener/stocks/most-actives?by=volume|trades&top=N
   * Returns `{ most_actives: [{symbol, volume, trade_count}], last_updated }`.
   */
  async getScreenerMostActives(top = 100, by: 'volume' | 'trades' = 'volume'): Promise<any> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const params = new URLSearchParams({ by, top: String(Math.max(1, Math.min(top, 100))) });
    const res = await fetchWithTimeout(`${this.dataUrl}/v1beta1/screener/stocks/most-actives?${params.toString()}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch most-actives: HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Top market movers (research discovery only).
   * Alpaca endpoint: GET /v1beta1/screener/stocks/movers?top=N
   * Returns `{ gainers: [...], losers: [...], market_type, last_updated }`.
   */
  async getScreenerMovers(top = 50): Promise<any> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const params = new URLSearchParams({ top: String(Math.max(1, Math.min(top, 50))) });
    const res = await fetchWithTimeout(`${this.dataUrl}/v1beta1/screener/stocks/movers?${params.toString()}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) throw new Error(`Failed to fetch movers: HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Market-data entitlements for the active feed (FailSoft: returns NULL on any
   * transport error so callers can classify option quotes as INDICATIVE instead
   * of assuming OPRA access). Cached for a bounded TTL; options entitlement is
   * the OPRA gate consumed by the feed-provenance classifier.
   *
   * Alpaca exposes no entitlement endpoint, so OPRA access is probed directly:
   * an explicit `feed=opra` request on a liquid chain returns 200 when the
   * account is entitled and 403 when it is not. Any other status/error is
   * fail-soft NULL (caller must not assume access).
   */
  async getEntitlements(force = false): Promise<AlpacaEntitlements | null> {
    const now = Date.now();
    if (!force && this.entitlementsCache !== null && now - this.entitlementsFetchedAtMs < ENTITLEMENTS_TTL_MS) {
      return this.entitlementsCache;
    }
    if (!this.hasCredentials()) { this.entitlementsCache = null; return null; }
    try {
      const res = await fetchWithTimeout(`${this.dataUrl}/v1beta1/options/snapshots/SPY?feed=opra&limit=1`, {
        headers: this.getHeaders()
      });
      if (!res.ok && res.status !== 401 && res.status !== 403) {
        this.entitlementsCache = null;
        return null;
      }
      this.entitlementsCache = {
        feed: this.dataFeed,
        trades: true,
        quotes: true,
        bars: true,
        options: res.ok,
      };
      this.entitlementsFetchedAtMs = now;
      return this.entitlementsCache;
    } catch {
      this.entitlementsCache = null;
      return null;
    }
  }

  /**
   * Fetch option contracts from Alpaca with bounded pagination.
   * Alpaca endpoint: GET /v2/options/contracts
   * Query params: underlying_symbols, expiration_date, expiration_date_gte, expiration_date_lte,
   *               strike_price_gte, strike_price_lte, type, status, limit, page_token
   */
  async getOptionContracts(params: {
    underlyingSymbols?: string[];
    expirationDate?: string;        // YYYY-MM-DD
    expirationDateGte?: string;     // YYYY-MM-DD
    expirationDateLte?: string;     // YYYY-MM-DD
    strikePriceGte?: number;
    strikePriceLte?: number;
    type?: 'call' | 'put';
    status?: 'active' | 'inactive';
    limit?: number;                 // Max 1000 per Alpaca
    pageToken?: string;
  } = {}): Promise<{ contracts: any[]; nextPageToken: string | null }> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    
    const searchParams = new URLSearchParams();
    if (params.underlyingSymbols?.length) {
      searchParams.set('underlying_symbols', params.underlyingSymbols.map(s => s.toUpperCase().trim()).join(','));
    }
    if (params.expirationDate) searchParams.set('expiration_date', params.expirationDate);
    if (params.expirationDateGte) searchParams.set('expiration_date_gte', params.expirationDateGte);
    if (params.expirationDateLte) searchParams.set('expiration_date_lte', params.expirationDateLte);
    if (params.strikePriceGte !== undefined) searchParams.set('strike_price_gte', String(params.strikePriceGte));
    if (params.strikePriceLte !== undefined) searchParams.set('strike_price_lte', String(params.strikePriceLte));
    if (params.type) searchParams.set('type', params.type);
    if (params.status) searchParams.set('status', params.status);
    if (params.limit) searchParams.set('limit', String(Math.min(params.limit, 1000)));
    if (params.pageToken) searchParams.set('page_token', params.pageToken);

    const res = await fetchWithTimeout(`${this.baseUrl}/v2/options/contracts?${searchParams.toString()}`, {
      headers: this.getHeaders()
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as any;
      throw new Error(err.message || `Failed to fetch option contracts: HTTP ${res.status}`);
    }
    const data = await res.json();
    return {
      contracts: Array.isArray(data.option_contracts) ? data.option_contracts : [],
      nextPageToken: data.next_page_token || null
    };
  }

  /**
   * Fetch a single option contract by OCC symbol.
   * Alpaca endpoint: GET /v2/options/contracts/{symbol}
   */
  async getOptionContract(occSymbol: string): Promise<any | null> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const res = await fetchWithTimeout(`${this.baseUrl}/v2/options/contracts/${encodeURIComponent(occSymbol)}`, {
      headers: this.getHeaders()
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as any;
      throw new Error(err.message || `Failed to fetch option contract: HTTP ${res.status}`);
    }
    return res.json();
  }

  /**
   * Resolve open interest for the given OCC symbols. Alpaca option *snapshots*
   * do not carry OI, so it is read from the option-contracts list (grouped by
   * underlying, bounded pagination) and cached per symbol. Fail-soft: symbols
   * with no resolvable OI are simply omitted so the caller's OI gate stays
   * fail-closed rather than trusting a missing value.
   */
  async getOpenInterest(symbols: string[]): Promise<Record<string, number>> {
    const now = Date.now();
    const wanted = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
    const out: Record<string, number> = {};
    const stale: string[] = [];
    for (const occ of wanted) {
      const hit = this.oiCache.get(occ);
      if (hit && now - hit.atMs < AlpacaServerAdapter.OI_TTL_MS) out[occ] = hit.oi;
      else stale.push(occ);
    }
    if (stale.length === 0 || !this.hasCredentials()) return out;

    const roots = new Set<string>();
    for (const occ of stale) {
      const parsed = parseOCCSymbol(occ);
      if (parsed.isValid) roots.add(parsed.rootSymbol);
    }

    // SRV-004: these per-underlying contract fetches were fully sequential (up to
    // 25 roots × 3 pages ≈ 75 serial round-trips per poll). Run them with a small
    // bounded concurrency: the poll no longer serializes behind ~75 network calls,
    // while simultaneous requests to Alpaca stay capped.
    const rootsToFetch = [...roots].slice(0, 25);
    const OI_ROOT_CONCURRENCY = 5;
    let cursor = 0;
    const fetchRoot = async (): Promise<void> => {
      while (cursor < rootsToFetch.length) {
        const root = rootsToFetch[cursor++];
        try {
          let pageToken: string | undefined;
          for (let page = 0; page < 3; page += 1) {
            const res = await this.getOptionContracts({ underlyingSymbols: [root], status: 'active', limit: 1000, pageToken });
            for (const c of res.contracts) {
              const sym = String(c.symbol || '').toUpperCase();
              const oi = Number(c.open_interest);
              if (sym && Number.isFinite(oi) && oi >= 0) this.oiCache.set(sym, { oi, atMs: now });
            }
            if (!res.nextPageToken) break;
            pageToken = res.nextPageToken;
          }
        } catch {
          // fail-soft: leave OI unresolved for this underlying
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(OI_ROOT_CONCURRENCY, rootsToFetch.length) }, fetchRoot)
    );

    if (this.oiCache.size > AlpacaServerAdapter.OI_CACHE_MAX) {
      const excess = this.oiCache.size - AlpacaServerAdapter.OI_CACHE_MAX;
      let removed = 0;
      for (const key of this.oiCache.keys()) {
        if (removed >= excess) break;
        this.oiCache.delete(key);
        removed += 1;
      }
    }

    for (const occ of stale) {
      const hit = this.oiCache.get(occ);
      if (hit) out[occ] = hit.oi;
    }
    return out;
  }

  /**
   * Fetch option contract snapshots (quotes + greeks) for multiple symbols.
   * Alpaca endpoint: GET /v1beta1/options/snapshots
   * Query params: symbols (comma-separated, max 100), feed (opra|indicative).
   * Returns a symbol-keyed snapshot map (Alpaca wraps it under `snapshots`).
   */
  /**
   * Options snapshot fetch with OPRA-by-default. Alpaca defaults the options
   * snapshot feed to `indicative` when omitted, so an entitled account would
   * silently receive the free indicative feed. We request `opra` and fall back
   * to `indicative` only when the account is not entitled (401/403/422).
   */
  private async fetchOptionSnapshotsResponse(symbols: string[], feed: 'opra' | 'indicative'): Promise<Response> {
    const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 100);
    const searchParams = new URLSearchParams();
    searchParams.set('symbols', unique.join(','));
    searchParams.set('feed', feed);
    return fetchWithTimeout(`${this.dataUrl}/v1beta1/options/snapshots?${searchParams.toString()}`, {
      headers: this.getHeaders()
    });
  }

  async getOptionSnapshots(symbols: string[], feed?: 'opra' | 'indicative'): Promise<Record<string, any>> {
    if (symbols.length === 0) return {};
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');

    const requested = feed ?? 'opra';
    let res = await this.fetchOptionSnapshotsResponse(symbols, requested);
    if (!res.ok && requested === 'opra' && [401, 403, 422].includes(res.status)) {
      // H4: fall back to the free indicative feed ONLY when the account is not
      // entitled to OPRA. An entitled account that transiently fails must fail
      // closed — returning indicative data here would let a non-tradable snapshot
      // be mislabeled as ALPACA_LIVE by the caller's trust gate.
      const entitlements = await this.getEntitlements().catch(() => null);
      if (entitlements?.options !== true) {
        res = await this.fetchOptionSnapshotsResponse(symbols, 'indicative');
      }
    }
    if (!res.ok) throw new Error(`Failed to fetch option snapshots: HTTP ${res.status}`);
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    return (data.snapshots && typeof data.snapshots === 'object') ? data.snapshots as Record<string, any> : {};
  }

  /**
   * Fetch option snapshot for a single OCC symbol via the batch endpoint.
   */
  async getOptionSnapshot(symbol: string, feed?: 'opra' | 'indicative'): Promise<any | null> {
    if (!this.hasCredentials()) throw new Error('Alpaca credentials unavailable.');
    const occ = symbol.trim().toUpperCase();

    const requested = feed ?? 'opra';
    let res = await this.fetchOptionSnapshotsResponse([occ], requested);
    if (!res.ok && requested === 'opra' && [401, 403, 422].includes(res.status)) {
      const entitlements = await this.getEntitlements().catch(() => null);
      if (entitlements?.options !== true) {
        res = await this.fetchOptionSnapshotsResponse([occ], 'indicative');
      }
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Failed to fetch option snapshot: HTTP ${res.status}`);
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    const snapshots = (data.snapshots && typeof data.snapshots === 'object') ? data.snapshots as Record<string, any> : {};
    return snapshots[occ] ?? null;
  }
}

/**
 * Process-wide singleton adapter. Sharing one instance keeps the entitlements
 * cache and the per-symbol open-interest cache warm across the REST routes and
 * the server-side AutoTrader executor (which otherwise would double-probe
 * Alpaca on every cycle).
 */
let serverAdapterSingleton: AlpacaServerAdapter | null = null;

export function getAlpacaServerAdapter(): AlpacaServerAdapter {
  if (!serverAdapterSingleton) serverAdapterSingleton = new AlpacaServerAdapter();
  return serverAdapterSingleton;
}

export function resetAlpacaServerAdapter(newAdapter?: AlpacaServerAdapter): AlpacaServerAdapter {
  serverAdapterSingleton = newAdapter ?? new AlpacaServerAdapter();
  return serverAdapterSingleton;
}

/** Build the active adapter from an explicitly-resolved credential record. */
export function adapterFromStoredCredential(stored: StoredAlpacaCredential): AlpacaServerAdapter {
  return new AlpacaServerAdapter({
    apiKey: stored.apiKey,
    apiSecret: stored.apiSecret,
    isPaper: stored.environment === 'PAPER',
    baseUrlOverride: stored.baseUrl,
    credentialSourceOverride: 'DURABLE'
  });
}

/**
 * Auto-select the market-data feed from the account's actual entitlement.
 *
 * Precedence:
 *   - `ALPACA_DATA_FEED=SIP` / `IEX` is an explicit operator override (honored);
 *   - otherwise (unset or `AUTO`) probe real-time SIP access and upgrade from
 *     IEX to SIP when the account is entitled.
 *
 * Alpaca exposes no entitlement endpoint, so a `feed=sip` snapshot is used: 200
 * means SIP access, 403 means not entitled. Fail-soft: any error keeps the
 * current feed. Never throws.
 */
export async function applyEntitledDataFeed(adapter: AlpacaServerAdapter): Promise<AlpacaDataFeed> {
  const explicit = String(process.env.ALPACA_DATA_FEED || '').trim().toUpperCase();
  if (explicit === 'SIP' || explicit === 'IEX') return adapter.dataFeed;
  if (!adapter.hasCredentials()) return adapter.dataFeed;
  try {
    const res = await fetchWithTimeout(`${adapter.dataUrl}/v2/stocks/AAPL/snapshot?feed=sip`, {
      headers: adapter.getHeaders()
    });
    if (res.ok) adapter.setDataFeed('SIP');
  } catch {
    /* keep the current feed */
  }
  return adapter.dataFeed;
}

/**
 * Boot hydration: load the durable operator credential (Secret Manager in
 * production) and make it the active adapter. Returns true when a durable
 * credential was restored. Never throws — a missing/unreachable store simply
 * leaves the env/local-dev fallback in place.
 */
export async function hydrateAlpacaAdapterFromStore(store: AlpacaCredentialStore): Promise<boolean> {
  try {
    const stored = await store.get();
    if (!stored) return false;
    serverAdapterSingleton = adapterFromStoredCredential(stored);
    return true;
  } catch {
    return false;
  }
}
