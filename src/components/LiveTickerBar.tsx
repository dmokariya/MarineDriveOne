import React from 'react';
import { RefreshCw } from 'lucide-react';
import { WebSocketConnectionStatus } from '../utils/kiteTickerManager';
import { canonicalMarketSymbol, liveIndexQuote, freshMarketQuote } from '../utils/liveMarketPresentation';
import { CURRENT_MARKET_PROFILE } from '../config/marketProfile';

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
  wsStatus?: WebSocketConnectionStatus;
  onRefreshQuotes: () => void;
  isFetchingQuotes: boolean;
  onTriggerFeedback?: (message: string) => void;
}

interface TickerItem {
  symbol: string;
  lastPrice: number;
  changePct?: number;
}

const INDEX_ORDER = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'INDIA VIX'];

export const LiveTickerBar: React.FC<LiveTickerBarProps> = ({
  quotes,
  spotIndices,
  lastQuoteSyncTime,
  quoteSource,
  wsStatus,
  onRefreshQuotes,
  isFetchingQuotes,
  onTriggerFeedback
}) => {
  const indexItems: TickerItem[] = INDEX_ORDER
    .filter((symbol) => !!liveIndexQuote(quotes, symbol))
    .map((symbol) => ({ symbol, lastPrice: Number(liveIndexQuote(quotes, symbol).lastPrice) }));

  const indexSymbols = new Set(indexItems.map((item) => item.symbol));
  const quoteItems: TickerItem[] = (Object.entries(quotes) as [string, QuoteTickerValue][])
    .filter(([symbol, data]) => (
      !indexSymbols.has(canonicalMarketSymbol(symbol)) && freshMarketQuote(data)
    ))
    .filter(([symbol], index, all) => all.findIndex(([other])=>canonicalMarketSymbol(other)===canonicalMarketSymbol(symbol))===index)
    .slice(0, 12)
    .map(([symbol, data]) => ({
      symbol: canonicalMarketSymbol(symbol),
      lastPrice: Number(data.lastPrice),
      changePct: Number.isFinite(Number(data.changePct)) ? Number(data.changePct) : undefined
    }));

  const tickerItems = [...indexItems, ...quoteItems];
  
  // Explicit 4-state WebSocket Connection Indicator: CONNECTED | DEGRADED | HTTP FALLBACK | DISCONNECTED
  let displayStatus: WebSocketConnectionStatus = wsStatus || 'DISCONNECTED';
  if (!wsStatus) {
    if (quoteSource === 'ZERODHA_KITE_LIVE') {
      displayStatus = 'CONNECTED';
    } else if (quoteSource === 'DEGRADED') {
      displayStatus = 'DEGRADED';
    } else if (quoteSource === 'HTTP FALLBACK' || quoteSource === 'HTTP_REST') {
      displayStatus = 'HTTP FALLBACK';
    } else {
      displayStatus = 'DISCONNECTED';
    }
  }

  const statusConfig = {
    CONNECTED: {
      label: 'WS: CONNECTED',
      color: 'text-emerald-400 border-emerald-500/30',
      dot: 'bg-emerald-400 animate-pulse'
    },
    DEGRADED: {
      label: 'WS: DEGRADED',
      color: 'text-amber-300 border-amber-500/40',
      dot: 'bg-amber-300 animate-ping'
    },
    'HTTP FALLBACK': {
      label: 'HTTP FALLBACK',
      color: 'text-blue-300 border-blue-500/40',
      dot: 'bg-blue-400'
    },
    DISCONNECTED: {
      label: 'DISCONNECTED',
      color: 'text-rose-400 border-rose-500/40',
      dot: 'bg-rose-400'
    }
  }[displayStatus];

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
                  <span className="font-extrabold text-white">{CURRENT_MARKET_PROFILE.currencySymbol}{item.lastPrice.toFixed(2)}</span>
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

      <div className={`flex shrink-0 items-center gap-1.5 rounded border bg-[#0B132B] px-2 py-1 text-[9px] font-bold uppercase tracking-wide ${statusConfig.color}`}>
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
          onTriggerFeedback?.('Requested an immediate Zerodha quote refresh.');
          onRefreshQuotes();
        }}
        disabled={isFetchingQuotes}
        className="shrink-0 rounded border border-slate-600 bg-slate-800 p-1.5 text-emerald-300 shadow transition hover:border-emerald-500 hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50"
        title="Refresh Zerodha quotes now"
        aria-label="Refresh Zerodha quotes now"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${isFetchingQuotes ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
};
