import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  DollarSign,
  TrendingUp,
  Activity,
  Layers,
  Key
} from 'lucide-react';
import { getTerminalAuthHeaders, clearTerminalAuthToken } from '../utils/authSession';
import { fetchAlpacaAccountShared } from '../utils/apiClient';
import { useAlpacaConnectionHeartbeat } from '../hooks/useAlpacaConnectionHeartbeat';
import { useAlpacaConnectionState, buildCanonicalConnectionDisplay } from '../hooks/useAlpacaConnectionState';
import { AlpacaAccount } from '../types/alpaca';
import { formatCurrency } from '../config/marketProfile';
import { AlpacaConnectionModal } from './AlpacaConnectionModal';
import {
  AlpacaClockSnapshot,
  CalendarDay,
  SessionTone,
  FeedTone,
  buildSessionDisplay,
  buildFeedDisplay,
  buildAlpacaConnectionDisplay
} from '../utils/marketSessionDisplay';

const SESSION_TONE_CLASS: Record<SessionTone, string> = {
  open: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40',
  pre: 'bg-amber-950/50 text-amber-300 border-amber-600/40',
  post: 'bg-indigo-950/50 text-indigo-300 border-indigo-600/40',
  closed: 'bg-slate-800/80 text-slate-400 border-slate-700',
  holiday: 'bg-purple-950/50 text-purple-300 border-purple-600/40',
  unknown: 'bg-slate-800/80 text-slate-400 border-slate-700'
};

const FEED_TONE_CLASS: Record<FeedTone, string> = {
  live: 'bg-emerald-950/40 text-emerald-300/90 border-emerald-800/50',
  fallback: 'bg-amber-950/50 text-amber-300 border-amber-600/40',
  degraded: 'bg-amber-950/50 text-amber-300 border-amber-600/40',
  idle: 'bg-slate-800/80 text-slate-400 border-slate-700',
  down: 'bg-rose-950/60 text-rose-300 border-rose-500/40'
};

/**
 * Read a JSON body ONLY when the response is actually JSON. A misrouted request
 * (server down / wrong port / SPA fallback) returns HTML with a 200 status, and
 * calling `.json()` on it throws the cryptic "Unexpected token '<'" error.
 */
async function readJson(res: Response): Promise<Record<string, any> | null> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return null;
  try {
    const data = await res.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

interface AlpacaConnectionHeaderProps {
  onTriggerFeedback?: (message: string) => void;
  wsStatus?: string;
  quoteSource?: string;
  lastQuoteSyncTime?: string;
}

export const AlpacaConnectionHeader: React.FC<AlpacaConnectionHeaderProps> = ({
  onTriggerFeedback,
  wsStatus,
  quoteSource,
  lastQuoteSyncTime
}) => {
  const [account, setAccount] = useState<AlpacaAccount | null>(null);
  const [config, setConfig] = useState<{
    env: string;
    hasApiKey: boolean;
    hasApiSecret: boolean;
    liveTradingBlocked: boolean;
    dataFeed?: string;
    feedTier?: string;
    optionEntitlement?: string;
    credentialSource?: string;
    maskedKey?: string;
    configured?: boolean;
  } | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [gate, setGate] = useState<{ allowed: boolean; reasons: string[] } | null>(null);
  const [clock, setClock] = useState<AlpacaClockSnapshot | null>(null);
  const [calendar, setCalendar] = useState<CalendarDay[]>([]);
  // Server-side authenticated heartbeat: proves connectivity at an interval even
  // while the market is closed and the stream is quiet.
  const heartbeat = useAlpacaConnectionHeartbeat();
  // Canonical server connection state — the single source of truth shared with
  // AutoTrader readiness. Preferred over the local heartbeat derivation.
  const connectionState = useAlpacaConnectionState();

  // `onTriggerFeedback` is an inline arrow from App, so its identity changes on
  // every App render. Holding the latest in a ref keeps `fetchStatus` (and the
  // polling effect below) stable — otherwise the effect tore down and re-ran on
  // every render, firing an immediate fetch each time and resetting the 30s
  // interval so it never elapsed. That produced a continuous request/render
  // churn (the visible flicker) and flooded the regression log with 5xx.
  const onTriggerFeedbackRef = useRef(onTriggerFeedback);
  useEffect(() => {
    onTriggerFeedbackRef.current = onTriggerFeedback;
  }, [onTriggerFeedback]);

  // Authoritative ET session + trading calendar from the server (holiday-aware).
  // The client-side session helper is intentionally NOT used: it has no holiday
  // calendar and would falsely report the market OPEN on US holidays.
  useEffect(() => {
    let cancelled = false;
    const fetchClock = async () => {
      try {
        const res = await fetch('/api/alpaca/v2/clock', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) return;
        const d = await res.json();
        if (cancelled) return;
        setClock({
          etDateKey: String(d.etDateKey || ''),
          etMinutesOfDay: Number(d.etMinutesOfDay) || 0,
          marketSession: String(d.marketSession || 'CLOSED'),
          state: String(d.state || 'CLOSED'),
          isHoliday: d.isHoliday === true,
          reason: String(d.reason || '')
        });
      } catch { /* fail-soft: keep last known / SYNCING */ }
    };
    const fetchCalendar = async () => {
      try {
        const res = await fetch('/api/alpaca/v2/calendar', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) return;
        const d = await res.json();
        if (cancelled || !Array.isArray(d.calendar)) return;
        setCalendar(d.calendar.map((x: { date?: unknown; isTradingDay?: unknown }) => ({
          date: String(x.date || ''),
          isTradingDay: x.isTradingDay === true
        })));
      } catch { /* fail-soft */ }
    };
    fetchClock();
    fetchCalendar();
    // PERF-007: hidden tabs must not keep polling the server for display-only data.
    const tick = (fn: () => void) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fn();
    };
    const clockTimer = setInterval(() => tick(fetchClock), 30000);
    const calendarTimer = setInterval(() => tick(fetchCalendar), 10 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(clockTimer);
      clearInterval(calendarTimer);
    };
  }, []);

  const sessionDisplay = buildSessionDisplay(clock, calendar);
  // Prefer the server heartbeat (authoritative, market-aware) once available;
  // fall back to the client transport view while it is still loading.
  const heartbeatDisplay = heartbeat
    ? buildAlpacaConnectionDisplay({
        connected: heartbeat.connected,
        probe: heartbeat.probe,
        accountStatus: heartbeat.accountStatus,
        environment: heartbeat.environment,
        baseUrl: heartbeat.baseUrl,
        lastVerifiedAtMs: heartbeat.lastVerifiedAtMs,
        lastError: heartbeat.lastError,
        marketOpen: sessionDisplay.isRegularOpen,
        stream: heartbeat.stream
      }, Date.now())
    : null;
  const feedDisplay = heartbeatDisplay
    ? { label: heartbeatDisplay.streamLabel, detail: heartbeatDisplay.streamDetail, tone: heartbeatDisplay.streamTone }
    : buildFeedDisplay(wsStatus, quoteSource, sessionDisplay.isRegularOpen);
  // Canonical state wins over the locally-derived heartbeat badge when available.
  const canonicalDisplay = connectionState ? buildCanonicalConnectionDisplay(connectionState) : null;
  const connectionBadge = canonicalDisplay ?? heartbeatDisplay;

  const fetchStatus = useCallback(async (isManual = false) => {
    if (isManual) {
      setRefreshing(true);
      onTriggerFeedbackRef.current?.('Syncing Alpaca paper account state...');
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      // 1. Fetch config/credentials status (terminal-authenticated, Issue 2)
      const configRes = await fetch('/api/alpaca/config', { headers: { ...getTerminalAuthHeaders() } });
      const configData = await readJson(configRes);
      if (configData) setConfig(configData as Exclude<typeof config, null>);

      // 2. Fetch account info (terminal-authenticated, Issue 2) — unwrap canonical { account, gate }.
      // Shared + coalesced with the LIVE-mode gate hook so the two 30s pollers
      // issue one request per cycle; a manual refresh bypasses the short cache.
      const accountRes = await fetchAlpacaAccountShared({ bypassCache: isManual });
      const raw = accountRes.data;
      // NOTE: check the HTTP status BEFORE treating the body as an account. The
      // server's error bodies (`503 credentials not configured`, `502 broker
      // error`) are valid JSON, so they used to satisfy an `if (raw)` check and
      // short-circuit every error branch below — the header then rendered a bare
      // "NOT CONNECTED" with the real reason silently discarded.
      if (accountRes.status === 401 || accountRes.status === 403) {
        // Only revoke the session when the request actually carried a token. The
        // header mounts BEHIND the lock screen, so its first poll is unauthenticated
        // and 401s by design; clearing then would bounce the operator straight back
        // to the lock screen right after a successful Google sign-in.
        if (accountRes.sentAuth) {
          clearTerminalAuthToken();
          setError('Terminal session required — sign in with Google');
        } else {
          setError(null);
        }
        setAccount(null);
        setGate(null);
      } else if (!accountRes.ok) {
        const detail = raw && typeof raw.error === 'string'
          ? raw.error
          : `HTTP ${accountRes.status}: Unable to fetch Alpaca account`;
        setAccount(null);
        setGate(null);
        setError(detail);
      } else if (raw) {
        // Canonical contract is { ok, account, gate, environment }; handle legacy flat shape too
        const acct = (raw.account ?? raw.raw ?? raw) as AlpacaAccount;
        setAccount(acct);
        if (raw.gate) setGate(raw.gate);
        // Surface a non-ACTIVE account instead of falling through to a bare badge.
        if (!acct || acct.status !== 'ACTIVE') {
          setError(`Account not active (status: ${(acct && acct.status) || 'UNKNOWN'})`);
        }
        if (isManual) {
          onTriggerFeedbackRef.current?.(`Alpaca synced: Status ${acct?.status || 'UNKNOWN'}, Cash $${Number(acct?.cash || 0).toLocaleString()}`);
        }
      } else if (accountRes.nonJson) {
        setError('API unreachable — server returned HTML (check the server is running on this port)');
      } else {
        setError('Alpaca account response was not valid JSON');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Network error fetching Alpaca status');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    const handleAuth = () => fetchStatus(true);
    window.addEventListener('marinedrive:authenticated', handleAuth);
    // Poll account status every 30 seconds (skipped while the tab is hidden).
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchStatus(false);
    }, 30000);
    return () => {
      window.removeEventListener('marinedrive:authenticated', handleAuth);
      clearInterval(timer);
    };
  }, [fetchStatus]);

  const isConnected = account && account.status === 'ACTIVE';
  const buyingPower = account ? parseFloat(account.buying_power || '0') : 0;
  const portfolioValue = account ? parseFloat(account.portfolio_value || '0') : 0;
  const cash = account ? parseFloat(account.cash || '0') : 0;

  return (
    <header className="border-b border-[#1E293B] bg-[#0A101D] px-3 py-2 text-xs font-mono text-slate-300 shadow-sm sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
        {/* Left: App Identity & Broker Pill */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-emerald-600/20 text-emerald-400 font-black text-xs ring-1 ring-emerald-500/40">
              MD
            </span>
            <div className="flex flex-col">
              <span className="font-bold tracking-tight text-white flex items-center gap-1.5">
                MarineDrive
                <span className="rounded bg-indigo-500/20 px-1.5 py-0.2 text-[9px] font-bold text-indigo-300 border border-indigo-500/30">
                  US ALPACA
                </span>
              </span>
              <span className="text-[10px] text-slate-400">Autonomous US Equity & Options Terminal</span>
            </div>
          </div>

          <div className="hidden h-5 w-[1px] bg-slate-800 md:block" />

          {/* Broker Connection Status Badge */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowDetailsModal(true)}
              className="flex items-center text-left transition hover:opacity-90 cursor-pointer focus:outline-none"
              title="Click to view Alpaca connection details, 24/7 status, diagnostics, and setup"
            >
              {connectionBadge ? (
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border ${FEED_TONE_CLASS[connectionBadge.tone]}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${
                    connectionBadge.tone === 'live' ? 'bg-emerald-400'
                      : connectionBadge.tone === 'down' ? 'bg-rose-400'
                        : connectionBadge.tone === 'degraded' || connectionBadge.tone === 'fallback' ? 'bg-amber-400'
                          : 'bg-slate-500'
                  }`} />
                  {connectionBadge.label}
                  <span className="text-[9px] text-slate-500 font-mono ml-0.5">({connectionBadge.detail})</span>
                </span>
              ) : loading ? (
                <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-400 border border-slate-700">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                  Connecting Alpaca...
                </span>
              ) : isConnected ? (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-950/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-300/90 border border-emerald-800/50">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  ALPACA: {config?.env || 'PAPER'} ACTIVE
                </span>
              ) : error ? (
                <span className="inline-flex items-center gap-1 rounded bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-400 border border-amber-500/40">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  ALPACA: {error}
                </span>
              ) : !config ? (
                // CONN-6: config has not loaded yet — never claim "KEYS MISSING"
                // before the server has answered.
                <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-400 border border-slate-700">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                  ALPACA: SYNCING
                </span>
              ) : config?.hasApiKey ? (
                <span className="inline-flex items-center gap-1 rounded bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-400 border border-amber-500/40">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  ALPACA: NOT CONNECTED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-rose-950/60 px-2 py-0.5 text-[10px] font-semibold text-rose-300 border border-rose-500/40">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  KEYS MISSING
                </span>
              )}
            </button>

            {/* Feed liveness — idle off-hours reads calm, "down" during open reads as a fault */}
            <button
              type="button"
              onClick={() => setShowDetailsModal(true)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border ${FEED_TONE_CLASS[feedDisplay.tone]} hover:opacity-90 transition cursor-pointer`}
              title={`Market data transport: ${wsStatus || 'DISCONNECTED'}${lastQuoteSyncTime ? ` · last quote sync ${lastQuoteSyncTime}` : ''} (Click for details)`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${feedDisplay.tone === 'live' ? 'bg-emerald-400' : feedDisplay.tone === 'down' ? 'bg-rose-400' : 'bg-slate-500'}`} />
              {feedDisplay.label}
              <span className="text-[9px] text-slate-500 font-mono ml-0.5">({feedDisplay.detail})</span>
            </button>

            {/* US Market Session Badge — server ET clock, holiday-aware, with countdown */}
            <button
              type="button"
              onClick={() => setShowDetailsModal(true)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border ${SESSION_TONE_CLASS[sessionDisplay.tone]} hover:opacity-90 transition cursor-pointer`}
              title={`US Market: ${sessionDisplay.detail}. Regular hours: 09:30 - 16:00 ET (Click for session details)`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${sessionDisplay.isRegularOpen ? 'bg-emerald-400' : 'bg-slate-500'}`} />
              {sessionDisplay.label}
              <span className="text-[9px] text-slate-500 font-mono ml-0.5">({sessionDisplay.detail})</span>
            </button>

            <span className="hidden lg:inline-flex rounded bg-slate-800/60 px-1.5 py-0.5 text-[10px] text-slate-400 border border-slate-700/50">
              ENV: {config?.env || 'PAPER'}
            </span>

            {/* Feed tier badge (GG-MD-FEED-001) — IEX Free vs SIP Core */}
            <span
              className={`hidden lg:inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold border ${
                config?.feedTier === 'SIP_CORE'
                  ? 'bg-emerald-950/40 text-emerald-300/90 border-emerald-800/50'
                  : 'bg-slate-800/60 text-slate-400 border-slate-700/50'
              }`}
              title={`Market data feed: ${config?.feedTier || 'IEX_FREE'} (${
                config?.optionEntitlement === 'OPRA'
                  ? 'OPRA options entitled'
                  : config?.optionEntitlement === 'NONE'
                    ? 'no OPRA entitlement — option quotes are INDICATIVE only'
                    : 'option entitlement unknown'
              })`}
            >
              {config?.feedTier === 'SIP_CORE' ? 'FEED: SIP CORE' : 'FEED: IEX FREE'}
              {config?.optionEntitlement === 'OPRA' && ' · OPRA'}
            </span>
          </div>
        </div>

        {/* Center/Right: Account Metrics (Portfolio Value, Buying Power, Cash) */}
        {isConnected && account && (
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-1.5 rounded border border-slate-800 bg-[#070D18] px-2.5 py-1">
              <span className="text-[10px] text-slate-400">Equity:</span>
              <span className="font-bold text-white">{formatCurrency(portfolioValue)}</span>
            </div>

            <div className="flex items-center gap-1.5 rounded border border-slate-800 bg-[#070D18] px-2.5 py-1">
              <span className="text-[10px] text-slate-400">Buying Power:</span>
              <span className="font-bold text-emerald-400">{formatCurrency(buyingPower)}</span>
            </div>

            <div className="hidden sm:flex items-center gap-1.5 rounded border border-slate-800 bg-[#070D18] px-2.5 py-1">
              <span className="text-[10px] text-slate-400">Cash:</span>
              <span className="font-medium text-slate-200">{formatCurrency(cash)}</span>
            </div>

            {account.pattern_day_trader && (
              <span className="hidden xl:inline-flex rounded bg-blue-900/30 px-1.5 py-0.5 text-[9px] text-blue-300 border border-blue-700/50 font-bold">
                PDT
              </span>
            )}
            {gate && !gate.allowed && (
              <span className="hidden xl:inline-flex rounded bg-rose-900/30 px-1.5 py-0.5 text-[9px] text-rose-300 border border-rose-700/50 font-bold">
                BLOCKED: {gate.reasons.join(', ')}
              </span>
            )}
          </div>
        )}

        {/* Rightmost Controls: Setup, Refresh & Alpaca Dashboard Link */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDetailsModal(true)}
            className="flex items-center gap-1 rounded border border-indigo-700/60 bg-indigo-950/40 px-2 py-1 text-[10px] text-indigo-300 shadow-sm transition hover:border-indigo-500 hover:bg-indigo-900/60 cursor-pointer"
            title="Configure Alpaca connection or view diagnostics"
          >
            <Key className="h-3 w-3" />
            <span className="hidden md:inline">Alpaca Setup</span>
          </button>

          <button
            type="button"
            onClick={() => fetchStatus(true)}
            disabled={refreshing || loading}
            className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] text-slate-200 shadow-sm transition hover:border-slate-500 hover:bg-slate-700 disabled:opacity-50"
            title="Refresh Alpaca account data"
            aria-label="Refresh Alpaca account data"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin text-emerald-400' : ''}`} />
            <span className="hidden sm:inline">Sync</span>
          </button>

          <a
            href={config?.env === 'LIVE'
              ? 'https://app.alpaca.markets/live/dashboard/overview'
              : 'https://app.alpaca.markets/paper/dashboard/overview'}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 rounded border border-slate-700/80 bg-slate-800/60 px-2 py-1 text-[10px] text-slate-300 transition hover:border-slate-500 hover:text-white"
            title={config?.env === 'LIVE' ? 'Open Alpaca Live Dashboard' : 'Open Alpaca Paper Dashboard'}
          >
            <span className="hidden sm:inline">Dashboard</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Alpaca Connection, Diagnostics, and Credential Setup Modal */}
      <AlpacaConnectionModal
        isOpen={showDetailsModal}
        onClose={() => setShowDetailsModal(false)}
        config={config}
        account={account}
        heartbeatDisplay={canonicalDisplay ?? heartbeatDisplay}
        sessionDisplay={sessionDisplay}
        onSuccessRefresh={() => fetchStatus(true)}
      />
    </header>
  );
};
