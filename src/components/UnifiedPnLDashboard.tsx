import React, { useState, useMemo, useEffect } from 'react';
import { ActivePosition, TradeOrder } from '../types';
import { QuantTradeRecord, getQuantTradeJournal, isTodayTrade } from '../utils/quantMemory';
import { isShadowBookPosition } from '../utils/positionBook';
import { fetchServerOutcomeJournal, mergeJournalWithServerOutcomes } from '../utils/serverEvidenceJournal';
import { countExcludedPnlRows, filterVerifiedPnlRows } from '../utils/verifiedPnlFilter.js';
import { useMarineDriveBrain } from '../hooks/useMarineDriveBrain';
import { 
  TrendingUp, 
  TrendingDown, 
  Download, 
  Calendar, 
  Filter, 
  CheckCircle2, 
  XCircle, 
  Layers, 
  Sparkles, 
  ChevronRight, 
  Search, 
  BarChart2, 
  Cpu, 
  Activity, 
  Zap,
  Clock
} from 'lucide-react';

interface UnifiedPnLDashboardProps {
  positions: ActivePosition[];
  orderHistory: TradeOrder[];
  onTriggerFeedback?: (msg: string) => void;
  /** Server executor's open Shadow positions (server-owned, not in browser `positions`). */
  serverOpenPositions?: Array<{
    direction?: string;
    entryPrice?: number;
    currentPrice?: number;
    quantity?: number;
  }>;
}

export const UnifiedPnLDashboard: React.FC<UnifiedPnLDashboardProps> = ({
  positions,
  orderHistory,
  onTriggerFeedback,
  serverOpenPositions = []
}) => {
  const [activeBook, setActiveBook] = useState<'LIVE_REAL' | 'SHADOW_SANDBOX' | 'LITE_V1'>('LIVE_REAL');
  // In-screen subviews so an operator reaches any section without one long scroll.
  // Both subviews share the SAME book/timeframe/filters — switching subview never
  // changes what is being reported, only how much of the page is on screen.
  const [activeSubview, setActiveSubview] = useState<'SUMMARY' | 'TRADES'>('SUMMARY');
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [timeframeFilter, setTimeframeFilter] = useState<'TODAY' | 'ALL_TIME'>('TODAY');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | 'SPY' | 'QQQ' | 'EQUITY_STOCKS'>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'PROFIT' | 'LOSS' | 'BREAKEVEN'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Server-side Shadow outcomes live in the SQLite evidence store, not the browser
  // localStorage journal, so fetch them and merge into the Shadow book (the server
  // executor owns Shadow exploration while reachable). Display-only: never written
  // back to localStorage or the learning journal.
  const [serverOutcomes, setServerOutcomes] = useState<QuantTradeRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const rows = await fetchServerOutcomeJournal();
      if (!cancelled) setServerOutcomes(rows);
    };
    void load();
    const timer = setInterval(() => { void load(); }, 30_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // LITE_V1 runs as an isolated book (its own durable store, excluded from FULL
  // learning). Its closed trades arrive via the read-only Brain snapshot so the
  // P&L statement can show them without pretending they are FULL evidence.
  const { snapshot: brainSnapshot } = useMarineDriveBrain(true);

  // Fetch full verified trade journal, merged with server evidence outcomes.
  const tradeJournal: QuantTradeRecord[] = useMemo(() => {
    return mergeJournalWithServerOutcomes(getQuantTradeJournal(), serverOutcomes);
  }, [positions, orderHistory, serverOutcomes]);

  // Strict separation of Real Kite trades vs Shadow Sandbox trades
  const realKiteTrades = useMemo(() => {
    return filterVerifiedPnlRows(tradeJournal.filter(t => t.tradingMode === 'LIVE'), { verifiedOnly });
  }, [tradeJournal, verifiedOnly]);

  const shadowTrades = useMemo(() => {
    return filterVerifiedPnlRows(tradeJournal.filter(t => t.tradingMode === 'SHADOW' || !t.tradingMode), { verifiedOnly });
  }, [tradeJournal, verifiedOnly]);

  const liteTradesAll = useMemo<QuantTradeRecord[]>(() => {
    const closed = brainSnapshot?.liteBook?.closed ?? [];
    return closed.map((c) => {
      const entryPrice = Number(c.entryPrice) || 0;
      const quantity = Number(c.quantity) || 0;
      const net = Number(c.netPnlUSD) || 0;
      const notional = Math.abs(entryPrice * quantity);
      const openedAtMs = Number(c.openedAtMs) || 0;
      const closedAtMs = Number(c.closedAtMs) || 0;
      return {
        id: `lite-${c.id}`,
        tradingMode: 'SHADOW',
        symbol: c.symbol,
        category: /\d{6}[CP]\d{8}/.test(c.symbol) ? 'STOCK_FNO' : 'EQUITY_INTRADAY',
        strategyVersion: c.strategyVersion || 'LITE_V1',
        direction: c.direction === 'SELL' ? 'SELL' : 'BUY',
        entryPrice,
        exitPrice: Number(c.exitPrice) || 0,
        quantity,
        grossPnL: Number(c.grossPnlUSD) || 0,
        transactionCosts: Number(c.costsUSD) || 0,
        slippageIncurred: 0,
        realizedPnL: net,
        realizedPnLPct: notional > 0 ? +((net / notional) * 100).toFixed(2) : 0,
        result: c.result === 'WIN' || c.result === 'LOSS' || c.result === 'BREAKEVEN' ? c.result : 'BREAKEVEN',
        exitReason: c.exitReason || 'LITE_EXIT',
        openedAtTime: openedAtMs ? new Date(openedAtMs).toISOString() : '',
        closedAtTime: closedAtMs ? new Date(closedAtMs).toISOString() : '',
        closedAtMs,
        holdingTimeMins: openedAtMs && closedAtMs > openedAtMs ? Math.round((closedAtMs - openedAtMs) / 60_000) : 0,
        winProbabilityPctAtEntry: 0,
        lessonLearned: 'LITE_V1 research book (isolated from FULL learning)',
        origin: 'AUTO',
        quoteSource: c.quoteSource,
        verificationStatus: 'VERIFIED_SHADOW'
      };
    });
  }, [brainSnapshot]);

  const liteTrades = useMemo(
    () => filterVerifiedPnlRows(liteTradesAll, { verifiedOnly }),
    [liteTradesAll, verifiedOnly]
  );
  const excludedPnlRowCount = useMemo(
    () => countExcludedPnlRows([...tradeJournal, ...liteTradesAll]),
    [tradeJournal, liteTradesAll]
  );

  // Current active dataset
  const currentBookTrades =
    activeBook === 'LIVE_REAL' ? realKiteTrades
    : activeBook === 'SHADOW_SANDBOX' ? shadowTrades
    : liteTrades;

  // Open positions for current book
  const activeOpenPositions = useMemo(() => {
    if (activeBook === 'LITE_V1') return [];
    return positions.filter(p => {
      if (p.status !== 'OPEN') return false;
      if (activeBook === 'LIVE_REAL') {
        // Shared-account guard: another app's position is not MarineDrive P&L.
        if (p.ownership === 'EXTERNAL') return false;
        return p.mode === 'LIVE' || (!p.isPaper && p.orderId && !p.orderId.startsWith('SHADOW-'));
      } else {
        return isShadowBookPosition(p);
      }
    });
  }, [positions, activeBook]);

  // Trades filtered by timeframe (Today vs All-time)
  const activeDataset = useMemo(() => {
    if (timeframeFilter === 'TODAY') {
      return currentBookTrades.filter(t => isTodayTrade(t));
    }
    return currentBookTrades;
  }, [currentBookTrades, timeframeFilter]);

  // Filtered trades by search, segment, and outcome
  const filteredTrades = useMemo(() => {
    return activeDataset.filter(t => {
      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesSym = t.symbol.toLowerCase().includes(query);
        const matchesVer = (t.strategyVersion || '').toLowerCase().includes(query);
        if (!matchesSym && !matchesVer) return false;
      }

      // Segment filter
      if (segmentFilter === 'SPY' && !t.symbol.includes('SPY')) return false;
      if (segmentFilter === 'QQQ' && !t.symbol.includes('QQQ')) return false;
      if (segmentFilter === 'EQUITY_STOCKS' && ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'].some(etf => t.symbol.includes(etf))) return false;

      // Outcome filter
      if (outcomeFilter === 'PROFIT' && (t.result !== 'WIN' && t.realizedPnL <= 0)) return false;
      if (outcomeFilter === 'LOSS' && (t.result !== 'LOSS' && t.realizedPnL >= 0)) return false;
      if (outcomeFilter === 'BREAKEVEN' && t.result !== 'BREAKEVEN' && Math.abs(t.realizedPnL) > 10) return false;

      return true;
    });
  }, [activeDataset, searchQuery, segmentFilter, outcomeFilter]);

  // Metrics computation for active book and timeframe
  const grossPnL = activeDataset.reduce((sum, t) => sum + (t.grossPnL !== undefined ? t.grossPnL : t.realizedPnL || 0), 0);
  const totalCharges = activeDataset.reduce((sum, t) => sum + (t.transactionCosts || 0), 0);
  const netRealizedPnL = activeDataset.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const serverShadowUnrealized = useMemo(() => {
    if (activeBook !== 'SHADOW_SANDBOX') return 0;
    return serverOpenPositions.reduce((sum, p) => {
      const entry = Number(p.entryPrice) || 0;
      const cur = Number(p.currentPrice) || 0;
      const qty = Number(p.quantity) || 0;
      if (!entry || !cur || !qty) return sum;
      return sum + (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty;
    }, 0);
  }, [serverOpenPositions, activeBook]);
  const liteUnrealized = useMemo(() => {
    if (activeBook !== 'LITE_V1') return 0;
    return (brainSnapshot?.liteBook?.positions ?? []).reduce((sum, p) => {
      const entry = Number(p.entryPrice) || 0;
      const cur = Number(p.currentPrice) || 0;
      const qty = Number(p.quantity) || 0;
      if (!entry || !cur || !qty) return sum;
      return sum + (String(p.direction).toUpperCase() === 'SELL' ? entry - cur : cur - entry) * qty;
    }, 0);
  }, [brainSnapshot, activeBook]);
  const unrealizedPnL = activeOpenPositions.reduce((sum, p) => sum + (p.unrealizedPnL || 0), 0) + serverShadowUnrealized + liteUnrealized;

  const winningTrades = activeDataset.filter(t => t.result === 'WIN' || (t.result !== 'BREAKEVEN' && t.realizedPnL > 10));
  const losingTrades = activeDataset.filter(t => t.result === 'LOSS' || (t.result !== 'BREAKEVEN' && t.realizedPnL < -10));
  const breakevenTrades = activeDataset.filter(t => t.result === 'BREAKEVEN' || Math.abs(t.realizedPnL) <= 10);
  const winRate = activeDataset.length > 0 ? (winningTrades.length / activeDataset.length) * 100 : 0;

  // Comparison metrics between books (Today & All-Time)
  const realTodayTrades = realKiteTrades.filter(t => isTodayTrade(t));
  const shadowTodayTrades = shadowTrades.filter(t => isTodayTrade(t));
  const liteTodayTrades = liteTrades.filter(t => isTodayTrade(t));
  const realTodayPnL = realTodayTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const shadowTodayPnL = shadowTodayTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const liteTodayPnL = liteTodayTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const realTotalPnL = realKiteTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const shadowTotalPnL = shadowTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);
  const liteTotalPnL = liteTrades.reduce((sum, t) => sum + (t.realizedPnL || 0), 0);

  // CSV / JSON Export handler
  const handleExportPnL = (format: 'JSON' | 'CSV') => {
    try {
      if (format === 'JSON') {
        const payload = {
          bookType: activeBook,
          timeframe: timeframeFilter,
          exportTimestamp: new Date().toISOString(),
          metrics: {
            grossPnL,
            totalCharges,
            netRealizedPnL,
            unrealizedPnL,
            totalTrades: activeDataset.length,
            winRatePct: winRate.toFixed(1)
          },
          tradeRecords: activeDataset
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pnl-statement-${activeBook.toLowerCase()}-${timeframeFilter.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
      } else {
        // CSV Format
        const headers = ['Symbol', 'Mode', 'EntryPrice', 'ExitPrice', 'Quantity', 'GrossPnL', 'TaxesAndCharges', 'NetRealizedPnL', 'Result', 'Strategy', 'ExitReason', 'Time', 'Date'];
        const rows = activeDataset.map(t => [
          `"${t.symbol}"`,
          t.tradingMode || 'SHADOW',
          t.entryPrice,
          t.exitPrice,
          t.quantity,
          (t.grossPnL !== undefined ? t.grossPnL : t.realizedPnL).toFixed(2),
          (t.transactionCosts || 0).toFixed(2),
          t.realizedPnL.toFixed(2),
          t.result,
          `"${t.strategyVersion || 'SNIPER_V1'}"`,
          `"${t.exitReason || 'SQUAREOFF'}"`,
          `"${t.closedAtTime || ''}"`,
          `"${t.dateStr || ''}"`
        ]);
        const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pnl-statement-${activeBook.toLowerCase()}-${timeframeFilter.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
      }
      if (onTriggerFeedback) {
        onTriggerFeedback(`✓ Exported ${activeBook} (${timeframeFilter}) P&L report successfully.`);
      }
    } catch (e: any) {
      console.error('Failed to export P&L report:', e);
    }
  };

  // Generate Year-to-Date Heatmap Squares (Zerodha Style)
  const heatmapMonths = ['SEPT', 'OCT', 'NOV', 'DEC', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUNE', 'JULY', 'AUG'];

  return (
    <div id="unified-pnl-dashboard" className="bg-[#111827] border border-[#1F2937] rounded-xl p-4 sm:p-6 space-y-6 font-mono text-xs text-[#D1D5DB] shadow-2xl">
      
      {/* 1. TOP HEADER & DUAL-BOOK SELECTOR (REAL LIVE vs SHADOW QUANT) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1F2937] pb-4">
        <div>
          <div className="flex items-center space-x-2.5">
            <BarChart2 className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base sm:text-lg font-black text-white uppercase tracking-wider flex items-center space-x-2">
              <span>Verified P&L Statement</span>
              <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-2 py-0.5 rounded-full font-bold">
                PRO-DESK AUDITED
              </span>
            </h2>
          </div>
          <p className="text-[11px] text-gray-400 mt-0.5">
            Strictly segregated accounting for Real Alpaca broker fills vs Sandboxed Quant paper trades.
          </p>
        </div>

        {/* Prominent Real vs Shadow Book Switcher */}
        <div className="flex items-center bg-[#0A0B0E] p-1.5 rounded-lg border-2 border-gray-800 shadow-inner">
          <button
            onClick={() => {
              setActiveBook('LIVE_REAL');
              if (onTriggerFeedback) onTriggerFeedback('Switched to 🔴 Real Alpaca P&L Book');
            }}
            className={`flex items-center space-x-2 px-3.5 py-2 rounded-md font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
              activeBook === 'LIVE_REAL'
                ? 'bg-rose-600 text-white shadow-lg ring-2 ring-rose-400'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-rose-200 animate-pulse shrink-0" />
            <span>🔴 Real Alpaca P&L ({realKiteTrades.length})</span>
          </button>

          <button
            onClick={() => {
              setActiveBook('SHADOW_SANDBOX');
              if (onTriggerFeedback) onTriggerFeedback('Switched to 🟣 Shadow Quant Paper P&L Book');
            }}
            className={`flex items-center space-x-2 px-3.5 py-2 rounded-md font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
              activeBook === 'SHADOW_SANDBOX'
                ? 'bg-purple-600 text-white shadow-lg ring-2 ring-purple-400'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-purple-300 animate-pulse shrink-0" />
            <span>🟣 Shadow Quant P&L ({shadowTrades.length})</span>
          </button>

          <button
            onClick={() => {
              setActiveBook('LITE_V1');
              if (onTriggerFeedback) onTriggerFeedback('Switched to 🟡 LITE_V1 Isolated Book P&L');
            }}
            className={`flex items-center space-x-2 px-3.5 py-2 rounded-md font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
              activeBook === 'LITE_V1'
                ? 'bg-amber-500 text-black shadow-lg ring-2 ring-amber-300'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-amber-300 animate-pulse shrink-0" />
            <span>🟡 LITE_V1 P&L ({liteTrades.length})</span>
          </button>
        </div>
      </div>

      {/* 1b. IN-SCREEN SUBVIEW SELECTOR (Summary vs Trades — same data, same filters) */}
      <div className="flex items-center gap-1 bg-[#0A0B0E] p-1 rounded-lg border border-gray-800 w-fit" role="tablist" aria-label="P&L statement sections">
        {([
          { key: 'SUMMARY' as const, label: 'Summary', hint: 'Headline P&L, net realized, win rate' },
          { key: 'TRADES' as const, label: 'Trades', hint: 'Filter, search and the full fill table' }
        ]).map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={activeSubview === s.key}
            title={s.hint}
            onClick={() => setActiveSubview(s.key)}
            className={`px-3.5 py-1.5 rounded-md font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
              activeSubview === s.key
                ? 'bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-400'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {activeSubview === 'SUMMARY' && (
      <>
      {/* 2. DUAL-BOOK SUMMARY COMPARISON BANNER */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0A0B0E] p-3 rounded-lg border border-gray-800">
        <div className={`p-3 rounded border flex items-center justify-between ${
          activeBook === 'LIVE_REAL' ? 'bg-rose-950/20 border-rose-500/50 ring-1 ring-rose-500/40' : 'bg-gray-900/40 border-gray-800'
        }`}>
          <div className="flex items-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-rose-500 shrink-0" />
            <div>
              <span className="text-[10px] text-gray-400 font-bold uppercase block">🔴 Real Alpaca Book</span>
              <span className="text-[11px] text-gray-300">{realKiteTrades.length} Total Fills ({realTodayTrades.length} Today)</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] text-gray-400 block uppercase">
              {timeframeFilter === 'TODAY' ? 'Today Realized' : 'Total Settled'}
            </span>
            <span className={`text-sm font-black ${(timeframeFilter === 'TODAY' ? realTodayPnL : realTotalPnL) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {(timeframeFilter === 'TODAY' ? realTodayPnL : realTotalPnL) >= 0 ? '+' : ''}${(timeframeFilter === 'TODAY' ? realTodayPnL : realTotalPnL).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <div className={`p-3 rounded border flex items-center justify-between ${
          activeBook === 'SHADOW_SANDBOX' ? 'bg-purple-950/20 border-purple-500/50 ring-1 ring-purple-500/40' : 'bg-gray-900/40 border-gray-800'
        }`}>
          <div className="flex items-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-purple-500 shrink-0" />
            <div>
              <span className="text-[10px] text-gray-400 font-bold uppercase block">🟣 Shadow Paper Exploration</span>
              <span className="text-[11px] text-gray-300">{shadowTrades.length} Total Sim ({shadowTodayTrades.length} Today)</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] text-gray-400 block uppercase">
              {timeframeFilter === 'TODAY' ? 'Today Realized' : 'Total Simulated'}
            </span>
            <span className={`text-sm font-black ${(timeframeFilter === 'TODAY' ? shadowTodayPnL : shadowTotalPnL) >= 0 ? 'text-purple-300' : 'text-rose-400'}`}>
              {(timeframeFilter === 'TODAY' ? shadowTodayPnL : shadowTotalPnL) >= 0 ? '+' : ''}${(timeframeFilter === 'TODAY' ? shadowTodayPnL : shadowTotalPnL).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <div className={`p-3 rounded border flex items-center justify-between ${
          activeBook === 'LITE_V1' ? 'bg-amber-950/20 border-amber-500/50 ring-1 ring-amber-500/40' : 'bg-gray-900/40 border-gray-800'
        }`}>
          <div className="flex items-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-amber-400 shrink-0" />
            <div>
              <span className="text-[10px] text-gray-400 font-bold uppercase block">🟡 LITE_V1 Isolated Book</span>
              <span className="text-[11px] text-gray-300">{liteTrades.length} Total ({liteTodayTrades.length} Today)</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] text-gray-400 block uppercase">
              {timeframeFilter === 'TODAY' ? 'Today Realized' : 'Total Simulated'}
            </span>
            <span className={`text-sm font-black ${(timeframeFilter === 'TODAY' ? liteTodayPnL : liteTotalPnL) >= 0 ? 'text-amber-300' : 'text-rose-400'}`}>
              {(timeframeFilter === 'TODAY' ? liteTodayPnL : liteTotalPnL) >= 0 ? '+' : ''}${(timeframeFilter === 'TODAY' ? liteTodayPnL : liteTotalPnL).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      </div>

      {/* 3. TIMEFRAME SELECTOR (TODAY vs ALL TIME) */}
      <div className="flex items-center justify-between bg-[#0A0B0E] p-2.5 rounded-lg border border-gray-800">
        <div className="flex items-center space-x-2">
          <Clock className="w-4 h-4 text-blue-400" />
          <span className="text-xs font-bold text-gray-300 uppercase">Statement Period:</span>
          <div className="flex bg-gray-900 p-0.5 rounded border border-gray-800">
            <button
              onClick={() => setTimeframeFilter('TODAY')}
              className={`px-3 py-1 text-xs font-bold rounded transition-all cursor-pointer ${
                timeframeFilter === 'TODAY'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Today ({activeBook === 'LIVE_REAL' ? realTodayTrades.length : activeBook === 'SHADOW_SANDBOX' ? shadowTodayTrades.length : liteTodayTrades.length} Trades)
            </button>
            <button
              onClick={() => setTimeframeFilter('ALL_TIME')}
              className={`px-3 py-1 text-xs font-bold rounded transition-all cursor-pointer ${
                timeframeFilter === 'ALL_TIME'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              All Time ({currentBookTrades.length} Trades)
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setVerifiedOnly((v) => !v)}
            className={`px-2.5 py-1 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
              verifiedOnly
                ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                : 'bg-slate-900 text-slate-300 border-slate-700'
            }`}
            title="Verified = VERIFIED_SHADOW or BROKER_CONFIRMED; UNKNOWN-regime rows are excluded."
          >
            {verifiedOnly ? '✓ Verified only' : 'All rows'}
          </button>
          {excludedPnlRowCount > 0 && (
            <span className="text-[10px] text-amber-300 hidden sm:inline">
              {excludedPnlRowCount} excluded (unverified / UNKNOWN regime)
            </span>
          )}
        </div>
      </div>

      {/* 4. KEY ZERODHA-STYLE STAT CARDS (GROSS P&L, CHARGES, NET REALIZED, UNREALIZED, WIN-RATE) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Gross P&L */}
        <div className="bg-[#0B0F19] p-3.5 rounded-lg border border-gray-800">
          <span className="text-[10px] text-gray-400 uppercase font-bold block mb-1">
            Gross P&L {timeframeFilter === 'TODAY' ? '(Today)' : ''}
          </span>
          <div className={`text-lg sm:text-xl font-black ${grossPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {grossPnL >= 0 ? '+' : ''}${grossPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            {winningTrades.length} Wins / {losingTrades.length} Losses
          </span>
        </div>

        {/* Charges & Taxes */}
        <div className="bg-[#0B0F19] p-3.5 rounded-lg border border-gray-800">
          <span className="text-[10px] text-gray-400 uppercase font-bold block mb-1">
            Charges & Taxes
          </span>
          <div className="text-lg sm:text-xl font-black text-blue-400">
            ${totalCharges.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            STT, Brokerage & GST
          </span>
        </div>

        {/* Net Realised P&L */}
        <div className="bg-[#0B0F19] p-3.5 rounded-lg border border-gray-800">
          <span className="text-[10px] text-gray-400 uppercase font-bold block mb-1">
            Net Realised P&L {timeframeFilter === 'TODAY' ? '(Today)' : ''}
          </span>
          <div className={`text-lg sm:text-xl font-black ${netRealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {netRealizedPnL >= 0 ? '+' : ''}${netRealizedPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            After all costs & taxes
          </span>
        </div>

        {/* Unrealised P&L */}
        <div className="bg-[#0B0F19] p-3.5 rounded-lg border border-gray-800">
          <span className="text-[10px] text-gray-400 uppercase font-bold block mb-1">
            Unrealised P&L
          </span>
          <div className={`text-lg sm:text-xl font-black ${unrealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {unrealizedPnL >= 0 ? '+' : ''}${unrealizedPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            {activeBook === 'SHADOW_SANDBOX'
              ? activeOpenPositions.length + serverOpenPositions.length
              : activeBook === 'LITE_V1'
              ? (brainSnapshot?.liteBook?.openCount ?? 0)
              : activeOpenPositions.length} Open Positions
          </span>
        </div>

        {/* Win-Rate & Expectancy */}
        <div className="bg-[#0B0F19] p-3.5 rounded-lg border border-gray-800 col-span-2 lg:col-span-1">
          <span className="text-[10px] text-gray-400 uppercase font-bold block mb-1">
            Win-Rate {timeframeFilter === 'TODAY' ? '(Today)' : ''}
          </span>
          <div className="text-lg sm:text-xl font-black text-amber-400">
            {winRate.toFixed(1)}%
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            {activeDataset.length} Closed Trades
          </span>
        </div>
      </div>

      </>
      )}

      {activeSubview === 'TRADES' && (
      <>
      {/* 5. FILTER BAR & SEARCH (Segment, Outcome, Search, Export) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0B0F19] p-3 rounded-lg border border-gray-800">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segment Filter */}
          <div className="flex items-center space-x-1 bg-gray-900 px-2 py-1 rounded border border-gray-800">
            <span className="text-[10px] text-gray-400 uppercase font-bold mr-1">Segment:</span>
            <button
              onClick={() => setSegmentFilter('ALL')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${segmentFilter === 'ALL' ? 'bg-amber-500 text-black font-black' : 'text-gray-400 hover:text-white'}`}
            >
              All
            </button>
            <button
              onClick={() => setSegmentFilter('SPY')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${segmentFilter === 'SPY' ? 'bg-blue-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              SPY
            </button>
            <button
              onClick={() => setSegmentFilter('QQQ')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${segmentFilter === 'QQQ' ? 'bg-indigo-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              QQQ
            </button>
            <button
              onClick={() => setSegmentFilter('EQUITY_STOCKS')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${segmentFilter === 'EQUITY_STOCKS' ? 'bg-teal-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              Stocks
            </button>
          </div>

          {/* Outcome Filter */}
          <div className="flex items-center space-x-1 bg-gray-900 px-2 py-1 rounded border border-gray-800">
            <span className="text-[10px] text-gray-400 uppercase font-bold mr-1">P&L:</span>
            <button
              onClick={() => setOutcomeFilter('ALL')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${outcomeFilter === 'ALL' ? 'bg-amber-500 text-black font-black' : 'text-gray-400 hover:text-white'}`}
            >
              Combined
            </button>
            <button
              onClick={() => setOutcomeFilter('PROFIT')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${outcomeFilter === 'PROFIT' ? 'bg-emerald-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              Profit ({winningTrades.length})
            </button>
            <button
              onClick={() => setOutcomeFilter('LOSS')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${outcomeFilter === 'LOSS' ? 'bg-rose-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              Loss ({losingTrades.length})
            </button>
            <button
              onClick={() => setOutcomeFilter('BREAKEVEN')}
              className={`px-2 py-0.5 text-[10.5px] rounded ${outcomeFilter === 'BREAKEVEN' ? 'bg-blue-600 text-white font-black' : 'text-gray-400 hover:text-white'}`}
            >
              Breakeven ({breakevenTrades.length})
            </button>
          </div>

          {/* Search Box */}
          <div className="flex items-center space-x-1.5 bg-gray-900 px-2.5 py-1 rounded border border-gray-800">
            <Search className="w-3.5 h-3.5 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search symbol, e.g. INFY..."
              className="bg-transparent border-none outline-none text-xs text-white placeholder-gray-500 w-32 sm:w-44"
            />
          </div>
        </div>

        {/* Export Buttons (CSV / JSON) & One-Click Deep Analytics Report */}
        <div className="flex items-center space-x-2">
          {/* One-Click Deep Breakdown Button */}
          <button
            id="btn-pnl-open-breakdown-report"
            onClick={() => {
              const btn = document.getElementById('btn-open-analytics-report');
              if (btn) btn.click();
              else if (onTriggerFeedback) onTriggerFeedback('Opening Institutional PE/CE Breakdown Analytics Report...');
            }}
            className="px-3 py-1 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white border border-indigo-400 rounded font-black text-[10.5px] flex items-center space-x-1.5 cursor-pointer transition-all active:scale-95 shadow-md"
            title="Open Deep PE vs CE vs Equities Performance & Alpha Report"
          >
            <BarChart2 className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
            <span>📊 PE/CE Analytics</span>
          </button>

          <button
            onClick={() => handleExportPnL('CSV')}
            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 hover:text-white border border-gray-700 rounded font-bold text-[10.5px] flex items-center space-x-1 cursor-pointer transition-all active:scale-95"
            title="Download CSV Statement"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={() => handleExportPnL('JSON')}
            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 hover:text-white border border-gray-700 rounded font-bold text-[10.5px] flex items-center space-x-1 cursor-pointer transition-all active:scale-95"
            title="Download JSON Statement with Full Trade Metadata"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {/* 6. ZERODHA-STYLE DETAILED TRADES TABLE */}
      <div className="overflow-x-auto rounded-lg border border-gray-800">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-[#0B0F19] text-gray-400 border-b border-gray-800 text-[10.5px] uppercase font-bold tracking-wider">
              <th className="py-2.5 px-3">Symbol / Contract</th>
              <th className="py-2.5 px-3 text-right">Qty</th>
              <th className="py-2.5 px-3 text-right">Buy Avg</th>
              <th className="py-2.5 px-3 text-right">Buy Value</th>
              <th className="py-2.5 px-3 text-right">Sell Avg</th>
              <th className="py-2.5 px-3 text-right">Sell Value</th>
              <th className="py-2.5 px-3 text-right">Gross P&L</th>
              <th className="py-2.5 px-3 text-right">Taxes</th>
              <th className="py-2.5 px-3 text-right">Net Realised</th>
              <th className="py-2.5 px-3 text-right">Exit Reason</th>
              <th className="py-2.5 px-3 text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800/60 font-mono">
            {filteredTrades.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-8 text-center text-gray-400">
                  <Activity className="w-6 h-6 mx-auto mb-2 text-gray-600 animate-pulse" />
                  <p className="font-bold text-gray-300">
                    No trades matching filter in {activeBook === 'LIVE_REAL' ? 'Real Alpaca' : activeBook === 'SHADOW_SANDBOX' ? 'Shadow Quant' : 'LITE_V1 Isolated'} Book ({timeframeFilter === 'TODAY' ? 'Today' : 'All-Time'}).
                  </p>
                  <p className="text-[10px] text-gray-400 mt-1">
                    Execute trades in {activeBook === 'LIVE_REAL' ? '🔴 Live Mode' : activeBook === 'SHADOW_SANDBOX' ? '🟣 Shadow Mode' : '🟡 LITE Book (MARINEDRIVE_LITE_BOOK=1)'} or adjust filters to view records.
                  </p>
                </td>
              </tr>
            ) : (
              filteredTrades.map((t, idx) => {
                const buyValue = t.entryPrice * t.quantity;
                const sellValue = t.exitPrice * t.quantity;
                const isBreakeven = t.result === 'BREAKEVEN' || (Math.abs(t.realizedPnL) <= 10 && t.result !== 'WIN' && t.result !== 'LOSS');
                const isProfit = !isBreakeven && (t.result === 'WIN' || t.realizedPnL > 0);
                const pnlPct = buyValue > 0 ? (t.realizedPnL / buyValue) * 100 : 0;
                const itemGrossPnL = t.grossPnL !== undefined ? t.grossPnL : t.realizedPnL;

                return (
                  <tr key={t.id || idx} className="hover:bg-gray-900/60 transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-white flex items-center space-x-1.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${isBreakeven ? 'bg-blue-400' : isProfit ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                        <span>{t.symbol}</span>
                      </div>
                      <span className="text-[10px] text-gray-400 block">{t.strategyVersion || 'SNIPER_V1'}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-gray-200">{t.quantity}</td>
                    <td className="py-2.5 px-3 text-right text-gray-300">${t.entryPrice.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right text-gray-300">${buyValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="py-2.5 px-3 text-right text-gray-300">${t.exitPrice.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right text-gray-300">${sellValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="py-2.5 px-3 text-right font-bold">
                      <span className={isBreakeven ? 'text-blue-300' : itemGrossPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {itemGrossPnL >= 0 ? '+' : ''}${itemGrossPnL.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-blue-400">
                      ${(t.transactionCosts || 0).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold">
                      <span className={isBreakeven ? 'text-blue-300' : isProfit ? 'text-emerald-400' : 'text-rose-400'}>
                        {t.realizedPnL >= 0 ? '+' : ''}${t.realizedPnL.toFixed(2)}
                      </span>
                      <span className={`text-[10px] block ${isBreakeven ? 'text-blue-400' : isProfit ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        isBreakeven ? 'bg-blue-950/60 text-blue-300 border border-blue-800' : isProfit ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800' : 'bg-rose-950/60 text-rose-300 border border-rose-800'
                      }`}>
                        {t.exitReason || (isBreakeven ? 'BREAKEVEN_EXIT' : isProfit ? 'TARGET_HIT' : 'STOP_LOSS')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-gray-400 text-[10px]">
                      {t.closedAtTime || 'Today'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

    </div>
  );
};
