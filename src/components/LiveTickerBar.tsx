import React, { useState, useEffect, useRef, useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAutoTraderServerState } from '../hooks/useAutoTraderServerState';
import { useAlpacaConnectionState } from '../hooks/useAlpacaConnectionState';
import type { MarketDataTransportStatus } from '../utils/marketDataTransport';
import { canonicalMarketSymbol, liveIndexQuote, freshMarketQuote } from '../utils/liveMarketPresentation';
import { CURRENT_MARKET_PROFILE, getMarketSessionState } from '../config/marketProfile';
import { isSessionAuthenticated } from '../utils/authSession';

interface QuoteTickerValue {
  lastPrice?: number;
  changePct?: number;
  netChange?: number;
}

interface LiveTickerBarProps {
  quotes: Record<string, QuoteTickerValue>;
  spotIndices: Record<string, number>;
  lastQuoteSyncTime: string;
  quoteSource: string;
  wsStatus?: MarketDataTransportStatus;
  transportStatus?: MarketDataTransportStatus;
  onRefreshQuotes: () => void;
  isFetchingQuotes: boolean;
  onTriggerFeedback?: (message: string) => void;
}

interface TickerItem {
  symbol: string;
  lastPrice: number;
  changePct?: number;
}

const INDEX_ORDER = ['SPY', 'QQQ', 'DIA', 'IWM', 'VIX'];

const LiveTickerBarBase: React.FC<LiveTickerBarProps> = ({
  quotes,
  spotIndices,
  lastQuoteSyncTime,
  quoteSource: _quoteSource,
  wsStatus,
  transportStatus,
  onRefreshQuotes,
  isFetchingQuotes,
  onTriggerFeedback
}) => {
  const tickerItems = useMemo<TickerItem[]>(() => {
    const indexItems: TickerItem[] = INDEX_ORDER
      .filter((symbol) => !!liveIndexQuote(quotes, symbol))
      .map((symbol) => ({ symbol, lastPrice: Number(liveIndexQuote(quotes, symbol).lastPrice) }));
    const indexSymbols = new Set(indexItems.map((item) => item.symbol));
    const seen = new Set<string>();
    const quoteItems: TickerItem[] = [];
    for (const [symbol, data] of Object.entries(quotes) as [string, QuoteTickerValue][]) {
      const canonical = canonicalMarketSymbol(symbol);
      if (indexSymbols.has(canonical) || seen.has(canonical) || !freshMarketQuote(data)) continue;
      seen.add(canonical);
      quoteItems.push({ symbol: canonical, lastPrice: Number(data.lastPrice), changePct: Number.isFinite(Number(data.changePct)) ? Number(data.changePct) : undefined });
      if (quoteItems.length >= 12) break;
    }
    return [...indexItems, ...quoteItems];
  }, [quotes]);

  const [sessionInfo, setSessionInfo] = useState(() => getMarketSessionState());
  const [isAuthenticated, setIsAuthenticated] = useState(() => isSessionAuthenticated());

  // Server AutoTrader scan liveness — proves the engine is cycling even with no trades.
  const { serverExecutor } = useAutoTraderServerState();
  // Holiday-aware server session: the client helper is weekend-only, so the
  // ticker used to disagree with the header on US market holidays.
  const connectionState = useAlpacaConnectionState();
  // The server's `status` is extended-session aware ('OPEN' during pre/post).
  // Only the regular 09:30–16:00 ET session may read as "US MARKET: OPEN".
  const serverMarketOpen = connectionState && connectionState.market.state
    ? connectionState.market.state === 'OPEN'
    : null;
  const effectiveMarketOpen = serverMarketOpen ?? sessionInfo.isOpen;
  const scanAgeMs = serverExecutor?.lastCycleAtMs ? Date.now() - serverExecutor.lastCycleAtMs : null;
  // A session-quota-reached executor is intentionally idle, not stalled: it stops
  // scanning once the configured trade target is met, so `lastCycleAtMs` freezes
  // while the server still heartbeats. Distinguish that from a real stall.
  const quotaReached = !!serverExecutor
    && serverExecutor.targetSessionTrades != null
    && serverExecutor.targetSessionTrades > 0
    && serverExecutor.sessionTradesCount >= serverExecutor.targetSessionTrades;
  const scanFresh = !quotaReached && scanAgeMs !== null && scanAgeMs < 15000;
  const scanAgeLabel = quotaReached
    ? `idle · quota ${serverExecutor?.sessionTradesCount}/${serverExecutor?.targetSessionTrades} reached`
    : scanAgeMs === null ? 'no cycle yet' : scanAgeMs < 1500 ? 'scanning now' : `scan ${Math.round(scanAgeMs / 1000)}s ago`;

  useEffect(() => {
    const updateSession = () => setSessionInfo(getMarketSessionState());
    const interval = setInterval(updateSession, 10000);
    const onAuth = () => setIsAuthenticated(true);
    const onLock = () => setIsAuthenticated(false);
    window.addEventListener('marinedrive:authenticated', onAuth);
    window.addEventListener('marinedrive:locked', onLock);
    return () => {
      clearInterval(interval);
      window.removeEventListener('marinedrive:authenticated', onAuth);
      window.removeEventListener('marinedrive:locked', onLock);
    };
  }, []);

  // Flash each LTP on change so a quiet market still visibly "ticks".
  const prevPricesRef = useRef<Record<string, number>>({});
  const [flash, setFlash] = useState<Record<string, 'up' | 'down'>>({});
  const priceSignature = tickerItems.map((i) => `${i.symbol}:${i.lastPrice}`).join('|');
  useEffect(() => {
    const prev = prevPricesRef.current;
    const next: Record<string, number> = {};
    const changes: Record<string, 'up' | 'down'> = {};
    for (const item of tickerItems) {
      next[item.symbol] = item.lastPrice;
      const p = prev[item.symbol];
      if (p !== undefined && item.lastPrice !== p) changes[item.symbol] = item.lastPrice > p ? 'up' : 'down';
    }
    prevPricesRef.current = next;
    if (Object.keys(changes).length === 0) return;
    setFlash((f) => ({ ...f, ...changes }));
    const t = setTimeout(() => {
      setFlash((f) => {
        const copy = { ...f };
        for (const k of Object.keys(changes)) delete copy[k];
        return copy;
      });
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceSignature]);
  
  // Transport status MUST come from the actual WebSocket/HTTP layer, never from quoteSource.
  // quoteSource === 'ALPACA_LIVE' means a REST snapshot produced trusted evidence; it does
  // NOT imply WebSocket is connected. When wsStatus/transportStatus is absent we show the
  // transport explicitly as given (fallback to DISCONNECTED) and never infer CONNECTED from data.
  // Prefer the SERVER stream snapshot (same source as the header) so the two
  // bars cannot disagree about transport health (CONN-3).
  const displayStatus: MarketDataTransportStatus = (connectionState?.stream?.status as MarketDataTransportStatus)
    ?? wsStatus ?? transportStatus ?? 'DISCONNECTED';

  const isOffHours = !effectiveMarketOpen;
  const statusStr = String(displayStatus);
  const isDegraded = statusStr === 'WS_DEGRADED' || statusStr === 'DEGRADED';
  const isWsConnected = statusStr === 'WS_CONNECTED' || statusStr === 'CONNECTED';

  let statusConfig = {
    label: String(displayStatus),
    color: 'text-slate-400 border-slate-500/30',
    dot: 'bg-slate-400',
    title: ''
  };

  if (!isAuthenticated) {
    statusConfig = {
      label: 'WS: LOCKED (LOGIN REQD)',
      color: 'text-amber-400 border-amber-500/40 bg-amber-950/20',
      dot: 'bg-amber-400',
      title: 'Alpaca credentials are active on server. Sign in with Google (operator@example.com) to unlock quote streaming.'
    };
  } else if (isWsConnected) {
    statusConfig = {
      label: isOffHours ? 'WS: CONNECTED (OFF-HOURS)' : 'WS: CONNECTED',
      color: 'text-emerald-400 border-emerald-500/30',
      dot: isOffHours ? 'bg-emerald-400' : 'bg-emerald-400 animate-pulse',
      title: isOffHours
        ? `WebSocket connected & authenticated. US market is currently closed (${sessionInfo.marketTimeStr}; 09:30–16:00 ET). Quote streaming is idle.`
        : 'WebSocket live and actively streaming market quotes from Alpaca.'
    };
  } else if (isDegraded) {
    if (isOffHours) {
      // In off-hours, lack of ticks is normal and expected — the socket is alive, market is idle
      statusConfig = {
        label: 'WS: CONNECTED (OFF-HOURS)',
        color: 'text-emerald-400 border-emerald-500/30',
        dot: 'bg-emerald-400',
        title: `WebSocket connected & authenticated. US market is currently closed (${sessionInfo.marketTimeStr}), so quote streaming is idle.`
      };
    } else {
      // During regular market hours, lack of ticks indicates genuine stall
      statusConfig = {
        label: 'WS: DEGRADED (NO TICKS)',
        color: 'text-amber-300 border-amber-500/40',
        dot: 'bg-amber-300 animate-ping',
        title: 'WebSocket connected, but no new ticks arrived in the last 15s during active market hours.'
      };
    }
  } else if (displayStatus === 'HTTP_FALLBACK') {
    statusConfig = {
      label: 'HTTP FALLBACK',
      color: 'text-blue-300 border-blue-500/40',
      dot: 'bg-blue-400',
      title: 'Streaming unavailable; using periodic REST snapshots from Alpaca.'
    };
  } else if (displayStatus === 'DISCONNECTED') {
    statusConfig = {
      label: isOffHours ? 'WS: IDLE (OFF-HOURS)' : 'WS: DISCONNECTED',
      color: isOffHours ? 'text-slate-400 border-slate-600/50' : 'text-rose-400 border-rose-500/40',
      dot: isOffHours ? 'bg-slate-400' : 'bg-rose-400',
      title: isOffHours
        ? `Alpaca Paper API configured. US market is currently closed (${sessionInfo.marketTimeStr}; 09:30–16:00 ET). Streaming is idle.`
        : 'Alpaca Paper API configured. Quote stream disconnected. Click refresh to poll quotes.'
    };
  }

  return (
    <div className="flex items-center gap-2 border-b border-[#1E293B] bg-[#070D18] px-2 py-1.5 font-mono shadow-md sm:px-4">
      <div className="min-w-0 flex-1 overflow-hidden whitespace-nowrap rounded border border-[#1E293B] bg-[#0B132B]/80 px-3 py-1">
        {tickerItems.length > 0 ? (
          <div className="inline-flex animate-marquee items-center space-x-6 hover:[animation-play-state:paused]">
            {tickerItems.concat(tickerItems).map((item, index) => {
              const hasChange = item.changePct !== undefined;
              const isPositive = (item.changePct || 0) >= 0;
              return (
                <div key={`${item.symbol}-${index}`} className="inline-flex items-center space-x-2 text-[11px]">
                  <span className="font-bold text-slate-300">{item.symbol}:</span>
                  <span className={`rounded px-1 font-extrabold tabular-nums transition-colors duration-500 ${
                    flash[item.symbol] === 'up' ? 'bg-emerald-500/15 text-emerald-300'
                      : flash[item.symbol] === 'down' ? 'bg-rose-500/15 text-rose-300'
                        : 'text-white'
                  }`}>{CURRENT_MARKET_PROFILE.currencySymbol}{item.lastPrice.toFixed(2)}</span>
                  {hasChange && (
                    <span className={`rounded px-1 text-[10px] font-bold ${isPositive ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'}`}>
                      {isPositive ? '+' : ''}{item.changePct?.toFixed(2)}%
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-[10px] text-slate-500">Waiting for verified market quotes…</span>
        )}
      </div>

      {/* Market Session Status Badge */}
      <div
        className={`hidden sm:flex shrink-0 items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-bold tracking-wide ${
          effectiveMarketOpen
            ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40'
            : sessionInfo.session === 'PRE_MARKET'
              ? 'bg-amber-950/50 text-amber-300 border-amber-500/40'
              : sessionInfo.session === 'POST_MARKET'
                ? 'bg-indigo-950/50 text-indigo-300 border-indigo-500/40'
                : 'bg-slate-900/80 text-slate-400 border-slate-700/60'
        }`}
        title={`US Market Status: ${sessionInfo.session} (${sessionInfo.marketTimeStr}). Regular hours: 09:30 - 16:00 ET`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${effectiveMarketOpen ? 'bg-emerald-400' : 'bg-slate-500'}`} />
        <span>
          {effectiveMarketOpen
            ? `US MARKET: OPEN (${sessionInfo.timeUntilCloseMinutes}m to close)`
            : sessionInfo.session === 'PRE_MARKET'
              ? `US: PRE-MARKET (${sessionInfo.marketTimeStr})`
              : sessionInfo.session === 'POST_MARKET'
                ? `US: AFTER-HOURS (${sessionInfo.marketTimeStr})`
                : `US MARKET: CLOSED (${sessionInfo.marketTimeStr})`}
        </span>
      </div>

      {/* Scan liveness: the engine is cycling even when it takes no trade. */}
      {serverExecutor && (
        <div
          className={`hidden sm:flex shrink-0 items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-bold uppercase tracking-wide ${
            quotaReached
              ? 'bg-slate-800/60 text-slate-300 border-slate-600/50'
              : scanFresh ? 'bg-emerald-950/40 text-emerald-300/90 border-emerald-800/50' : 'bg-amber-950/50 text-amber-300 border-amber-500/40'
          }`}
          title="Server AutoTrader scan liveness — proves the engine is cycling even when no trade qualifies."
        >
          <span className={`h-1.5 w-1.5 rounded-full ${quotaReached ? 'bg-slate-400' : scanFresh ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          <span>{quotaReached ? 'QUOTA REACHED' : scanFresh ? 'SCANNING' : 'SCAN STALE'}</span>
          <span className="text-gray-500">·</span>
          <span className="normal-case text-gray-300">
            {scanAgeLabel} · cycles {serverExecutor.cycleCount} · trades {serverExecutor.sessionTradesCount}
            {serverExecutor.targetSessionTrades ? `/${serverExecutor.targetSessionTrades}` : ''}
            {' · server pos '}{serverExecutor.openPositionCount}
          </span>
        </div>
      )}

      <div
        id="alpaca-transport-status-badge"
        className={`flex shrink-0 items-center gap-1.5 rounded border bg-[#0B132B] px-2.5 py-1 text-[9px] font-bold uppercase tracking-wide transition-colors ${statusConfig.color}`}
        title={statusConfig.title}
      >
        <span className={`h-2 w-2 rounded-full ${statusConfig.dot}`} />
        <span className="hidden sm:inline">{statusConfig.label}</span>
        <span className="text-gray-500">•</span>
        <span className="normal-case text-gray-300">
          {lastQuoteSyncTime ? `Synced ${lastQuoteSyncTime}` : 'Not synced'}
        </span>
      </div>

      <button
        type="button"
        onClick={() => {
          onTriggerFeedback?.('Requested an immediate market quote refresh.');
          onRefreshQuotes();
        }}
        disabled={isFetchingQuotes}
        className="shrink-0 rounded border border-slate-600 bg-slate-800 p-1.5 text-emerald-300 shadow transition hover:border-emerald-500 hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50"
        title="Refresh market quotes now"
        aria-label="Refresh market quotes now"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${isFetchingQuotes ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
};

// PERF-003: pure presentation leaf — memoized against unrelated parent re-renders.
export const LiveTickerBar = React.memo(LiveTickerBarBase);
