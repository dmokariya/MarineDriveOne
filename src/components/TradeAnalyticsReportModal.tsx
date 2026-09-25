import React, { useState, useMemo } from 'react';
import { 
  X, 
  BarChart3, 
  TrendingUp, 
  TrendingDown, 
  Award, 
  AlertTriangle, 
  Clock, 
  Percent, 
  DollarSign, 
  Download, 
  ShieldCheck,
  ChevronRight,
  Filter,
  Flame,
  Zap,
  Layers,
  ArrowUpRight,
  ArrowDownRight
} from 'lucide-react';
import { ActivePosition } from '../types';
import { QuantTradeRecord } from '../utils/quantMemory';
import { EmpiricalTradeOutcome } from '../utils/probabilityCalibrator';

interface TradeAnalyticsReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  tradeJournal: QuantTradeRecord[];
  empiricalOutcomes: EmpiricalTradeOutcome[];
  positions: ActivePosition[];
}

export type ReportAssetCategory = 'INDEX_OPTION_PE' | 'INDEX_OPTION_CE' | 'EQUITY_OPTION_PE' | 'EQUITY_OPTION_CE' | 'FUTURES' | 'CASH_EQUITY' | 'OTHER';

export interface CategoryPerformanceStats {
  category: ReportAssetCategory;
  label: string;
  badgeColor: string;
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  totalGrossPnlUSD: number;
  totalNetPnlUSD: number;
  totalCapitalInvestedUSD: number;
  avgReturnPct: number;
  overallRoiPct: number;
  avgWinningTradeUSD: number;
  avgLosingTradeUSD: number;
  profitFactor: number;
  totalCostsUSD: number;
  bestTrade: { symbol: string; netPnl: number; returnPct: number } | null;
  worstTrade: { symbol: string; netPnl: number; returnPct: number } | null;
}

export function categorizeSymbol(symbolStr: string): ReportAssetCategory {
  const sym = (symbolStr || '').toUpperCase().trim();
  const isIndex = ['SPY','QQQ','DIA','IWM','XLK','XLF'].some(etf => sym.includes(etf));
  
  if (sym.endsWith('CE') || sym.includes(' CE') || sym.includes('CE')) {
    return isIndex ? 'INDEX_OPTION_CE' : 'EQUITY_OPTION_CE';
  }
  if (sym.endsWith('PE') || sym.includes(' PE') || sym.includes('PE')) {
    return isIndex ? 'INDEX_OPTION_PE' : 'EQUITY_OPTION_PE';
  }
  if (sym.endsWith('FUT') || sym.includes(' FUT') || sym.includes('FUT')) {
    return 'FUTURES';
  }
  return 'CASH_EQUITY';
}

const CATEGORY_META: Record<ReportAssetCategory, { label: string; badgeColor: string }> = {
  INDEX_OPTION_PE: { label: 'Index Put Options (PE)', badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  INDEX_OPTION_CE: { label: 'Index Call Options (CE)', badgeColor: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' },
  EQUITY_OPTION_PE: { label: 'Stock Put Options (PE)', badgeColor: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
  EQUITY_OPTION_CE: { label: 'Stock Call Options (CE)', badgeColor: 'bg-blue-500/20 text-blue-300 border-blue-500/40' },
  FUTURES: { label: 'Index & Stock Futures', badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  CASH_EQUITY: { label: 'Cash Equities (Intraday)', badgeColor: 'bg-slate-700 text-slate-300 border-slate-600' },
  OTHER: { label: 'Other Instruments', badgeColor: 'bg-gray-800 text-gray-400 border-gray-700' }
};

export const TradeAnalyticsReportModal: React.FC<TradeAnalyticsReportModalProps> = ({
  isOpen,
  onClose,
  tradeJournal,
  empiricalOutcomes,
  positions
}) => {
  const [timeFilter, setTimeFilter] = useState<'ALL' | 'LAST_24H' | 'LAST_4H' | 'SHADOW' | 'LIVE'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<ReportAssetCategory | 'ALL'>('ALL');
  // In-screen subviews: overview vs the long per-trade log. The subview only
  // changes what is on screen — the time/category filters and the underlying
  // report data are shared, so a subview can never change what is being reported.
  const [activeSubview, setActiveSubview] = useState<'OVERVIEW' | 'DETAIL'>('OVERVIEW');

  // Normalize all trades from journal & empirical outcomes into a uniform analysis model
  const unifiedTrades = useMemo(() => {
    const tradeMap = new Map<string, {
      id: string;
      symbol: string;
      category: ReportAssetCategory;
      entryPrice: number;
      exitPrice: number;
      quantity: number;
      netPnl: number;
      grossPnl: number;
      costs: number;
      capitalInvested: number;
      returnPct: number;
      result: 'WIN' | 'LOSS' | 'BREAKEVEN';
      tradingMode: 'LIVE' | 'SHADOW';
      timestamp: number;
      marketRegime?: string;
      strategy?: string;
    }>();

    // Ingest empirical outcomes
    empiricalOutcomes.forEach((out) => {
      const sym = out.symbol;
      const netPnl = Number(out.netPnlUSD || 0);
      const grossPnl = Number(out.grossPnlUSD || netPnl);
      const costs = Number(out.costsUSD || (grossPnl - netPnl));
      const entryPrice = Number(out.entryPrice || 0);
      const exitPrice = Number(out.exitPrice || 0);
      const qty = Number(out.quantity || 1);
      const capital = entryPrice > 0 && qty > 0 ? entryPrice * qty : 0;
      const returnPct = capital > 0 ? (netPnl / capital) * 100 : 0;
      const res = netPnl > 0 ? 'WIN' : (netPnl < 0 ? 'LOSS' : 'BREAKEVEN');
      const cat = categorizeSymbol(sym);
      const ts = out.timestampMs || Date.now();

      tradeMap.set(out.id, {
        id: out.id,
        symbol: sym,
        category: cat,
        entryPrice,
        exitPrice,
        quantity: qty,
        netPnl,
        grossPnl,
        costs,
        capitalInvested: capital,
        returnPct,
        result: res,
        tradingMode: out.tradingMode || 'SHADOW',
        timestamp: ts,
        marketRegime: out.marketRegime,
        strategy: out.strategyVersion
      });
    });

    // Ingest trade journal records
    tradeJournal.forEach((t) => {
      if (!t.symbol) return;
      const id = t.id || `${t.symbol}_${t.closedAtMs || Date.now()}`;
      if (tradeMap.has(id)) return; // Deduplicate

      const netPnl = Number(t.realizedPnL || 0);
      const grossPnl = Number(t.grossPnL || netPnl);
      const costs = Number(t.transactionCosts || Math.max(0, grossPnl - netPnl));
      const entryPrice = Number(t.entryPrice || 0);
      const exitPrice = Number(t.exitPrice || 0);
      const qty = Number(t.quantity || 1);
      const capital = entryPrice > 0 && qty > 0 ? entryPrice * qty : 0;
      const returnPct = capital > 0 ? (netPnl / capital) * 100 : (t.realizedPnLPct || 0);
      const res = t.result || (netPnl > 0 ? 'WIN' : (netPnl < 0 ? 'LOSS' : 'BREAKEVEN'));
      const cat = categorizeSymbol(t.symbol);
      const ts = t.closedAtMs || (t.openedAtTime ? new Date(t.openedAtTime).getTime() : Date.now());

      tradeMap.set(id, {
        id,
        symbol: t.symbol,
        category: cat,
        entryPrice,
        exitPrice,
        quantity: qty,
        netPnl,
        grossPnl,
        costs,
        capitalInvested: capital,
        returnPct,
        result: res,
        tradingMode: t.tradingMode || 'SHADOW',
        timestamp: ts,
        strategy: t.strategyVersion
      });
    });

    return Array.from(tradeMap.values());
  }, [empiricalOutcomes, tradeJournal]);

  // Filter trades based on time window / mode
  const filteredTrades = useMemo(() => {
    const now = Date.now();
    return unifiedTrades.filter((t) => {
      if (timeFilter === 'LAST_4H' && now - t.timestamp > 4 * 3600 * 1000) return false;
      if (timeFilter === 'LAST_24H' && now - t.timestamp > 24 * 3600 * 1000) return false;
      if (timeFilter === 'SHADOW' && t.tradingMode !== 'SHADOW') return false;
      if (timeFilter === 'LIVE' && t.tradingMode !== 'LIVE') return false;
      if (selectedCategory !== 'ALL' && t.category !== selectedCategory) return false;
      return true;
    }).sort((a, b) => b.timestamp - a.timestamp);
  }, [unifiedTrades, timeFilter, selectedCategory]);

  // Aggregate Category Breakdown Stats
  const categoryStats = useMemo(() => {
    const map: Record<ReportAssetCategory, CategoryPerformanceStats> = {
      INDEX_OPTION_PE: { category: 'INDEX_OPTION_PE', label: CATEGORY_META.INDEX_OPTION_PE.label, badgeColor: CATEGORY_META.INDEX_OPTION_PE.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      INDEX_OPTION_CE: { category: 'INDEX_OPTION_CE', label: CATEGORY_META.INDEX_OPTION_CE.label, badgeColor: CATEGORY_META.INDEX_OPTION_CE.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      EQUITY_OPTION_PE: { category: 'EQUITY_OPTION_PE', label: CATEGORY_META.EQUITY_OPTION_PE.label, badgeColor: CATEGORY_META.EQUITY_OPTION_PE.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      EQUITY_OPTION_CE: { category: 'EQUITY_OPTION_CE', label: CATEGORY_META.EQUITY_OPTION_CE.label, badgeColor: CATEGORY_META.EQUITY_OPTION_CE.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      FUTURES: { category: 'FUTURES', label: CATEGORY_META.FUTURES.label, badgeColor: CATEGORY_META.FUTURES.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      CASH_EQUITY: { category: 'CASH_EQUITY', label: CATEGORY_META.CASH_EQUITY.label, badgeColor: CATEGORY_META.CASH_EQUITY.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null },
      OTHER: { category: 'OTHER', label: CATEGORY_META.OTHER.label, badgeColor: CATEGORY_META.OTHER.badgeColor, totalTrades: 0, wins: 0, losses: 0, breakevens: 0, winRatePct: 0, totalGrossPnlUSD: 0, totalNetPnlUSD: 0, totalCapitalInvestedUSD: 0, avgReturnPct: 0, overallRoiPct: 0, avgWinningTradeUSD: 0, avgLosingTradeUSD: 0, profitFactor: 0, totalCostsUSD: 0, bestTrade: null, worstTrade: null }
    };

    const returnsMap: Record<ReportAssetCategory, number[]> = {
      INDEX_OPTION_PE: [],
      INDEX_OPTION_CE: [],
      EQUITY_OPTION_PE: [],
      EQUITY_OPTION_CE: [],
      FUTURES: [],
      CASH_EQUITY: [],
      OTHER: []
    };

    const winsSumMap: Record<ReportAssetCategory, number> = { INDEX_OPTION_PE: 0, INDEX_OPTION_CE: 0, EQUITY_OPTION_PE: 0, EQUITY_OPTION_CE: 0, FUTURES: 0, CASH_EQUITY: 0, OTHER: 0 };
    const lossSumMap: Record<ReportAssetCategory, number> = { INDEX_OPTION_PE: 0, INDEX_OPTION_CE: 0, EQUITY_OPTION_PE: 0, EQUITY_OPTION_CE: 0, FUTURES: 0, CASH_EQUITY: 0, OTHER: 0 };

    filteredTrades.forEach((t) => {
      const s = map[t.category];
      if (!s) return;
      s.totalTrades++;
      if (t.result === 'WIN') {
        s.wins++;
        winsSumMap[t.category] += t.netPnl;
      } else if (t.result === 'LOSS') {
        s.losses++;
        lossSumMap[t.category] += Math.abs(t.netPnl);
      } else {
        s.breakevens++;
      }

      s.totalNetPnlUSD += t.netPnl;
      s.totalGrossPnlUSD += t.grossPnl;
      s.totalCostsUSD += t.costs;
      s.totalCapitalInvestedUSD += t.capitalInvested;

      if (t.returnPct !== 0) {
        returnsMap[t.category].push(t.returnPct);
      }

      if (!s.bestTrade || t.netPnl > s.bestTrade.netPnl) {
        s.bestTrade = { symbol: t.symbol, netPnl: t.netPnl, returnPct: t.returnPct };
      }
      if (!s.worstTrade || t.netPnl < s.worstTrade.netPnl) {
        s.worstTrade = { symbol: t.symbol, netPnl: t.netPnl, returnPct: t.returnPct };
      }
    });

    // Compute derived metrics
    Object.keys(map).forEach((k) => {
      const cat = k as ReportAssetCategory;
      const s = map[cat];
      s.winRatePct = s.totalTrades > 0 ? (s.wins / s.totalTrades) * 100 : 0;
      s.avgReturnPct = returnsMap[cat].length > 0 ? (returnsMap[cat].reduce((a, b) => a + b, 0) / returnsMap[cat].length) : 0;
      s.overallRoiPct = s.totalCapitalInvestedUSD > 0 ? (s.totalNetPnlUSD / s.totalCapitalInvestedUSD) * 100 : 0;
      s.avgWinningTradeUSD = s.wins > 0 ? winsSumMap[cat] / s.wins : 0;
      s.avgLosingTradeUSD = s.losses > 0 ? lossSumMap[cat] / s.losses : 0;
      s.profitFactor = lossSumMap[cat] > 0 ? winsSumMap[cat] / lossSumMap[cat] : (winsSumMap[cat] > 0 ? 99.9 : 0);
    });

    return Object.values(map).filter((s) => s.totalTrades > 0).sort((a, b) => b.totalNetPnlUSD - a.totalNetPnlUSD);
  }, [filteredTrades]);

  // Overall Global Summary
  const overallSummary = useMemo(() => {
    let totalTrades = 0;
    let wins = 0;
    let losses = 0;
    let totalNetPnl = 0;
    let totalGrossPnl = 0;
    let totalCosts = 0;
    let totalCapital = 0;
    let winPnlSum = 0;
    let lossPnlSum = 0;

    filteredTrades.forEach((t) => {
      totalTrades++;
      if (t.result === 'WIN') {
        wins++;
        winPnlSum += t.netPnl;
      } else if (t.result === 'LOSS') {
        losses++;
        lossPnlSum += Math.abs(t.netPnl);
      }
      totalNetPnl += t.netPnl;
      totalGrossPnl += t.grossPnl;
      totalCosts += t.costs;
      totalCapital += t.capitalInvested;
    });

    const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
    const profitFactor = lossPnlSum > 0 ? winPnlSum / lossPnlSum : (winPnlSum > 0 ? 99.9 : 0);
    const overallRoi = totalCapital > 0 ? (totalNetPnl / totalCapital) * 100 : 0;

    // Identify Winner
    const topWinner = categoryStats.length > 0 ? categoryStats[0] : null;

    return {
      totalTrades,
      wins,
      losses,
      winRate,
      totalNetPnl,
      totalGrossPnl,
      totalCosts,
      totalCapital,
      profitFactor,
      overallRoi,
      topWinner
    };
  }, [filteredTrades, categoryStats]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="bg-[#0B0F17] border border-gray-800 w-full max-w-5xl max-h-[92vh] rounded-xl shadow-2xl flex flex-col overflow-hidden text-gray-100">
        
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-gray-800 bg-[#0F1420] flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-indigo-500/20 to-purple-500/20 border border-indigo-500/40 flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base font-black tracking-wide text-white">
                  Institutional Trade Analytics & Regime Breakdown
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/40 px-2 py-0.5 rounded">
                  Deep Intelligence
                </span>
              </div>
              <p className="text-xs text-gray-400">
                Quantitative performance matrix across Index Options (PE vs CE), Stock Options & Equities
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-white bg-gray-800/80 hover:bg-gray-700 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filters Bar */}
        <div className="px-5 py-2.5 bg-[#0D121D] border-b border-gray-800/80 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center space-x-2">
            <Filter className="w-3.5 h-3.5 text-gray-400" />
            <span className="text-gray-400 font-semibold">Time Horizon:</span>
            <div className="flex items-center space-x-1 bg-gray-900/80 p-0.5 rounded-lg border border-gray-800">
              {(['ALL', 'LAST_4H', 'LAST_24H', 'SHADOW', 'LIVE'] as const).map((filter) => (
                <button
                  key={filter}
                  onClick={() => setTimeFilter(filter)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all ${
                    timeFilter === filter
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {filter === 'ALL' ? 'All Time' : filter === 'LAST_4H' ? 'Last 4 Hours' : filter === 'LAST_24H' ? 'Last 24h' : filter === 'SHADOW' ? 'Shadow Mode' : 'Live Alpaca'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <span className="text-gray-400 font-semibold">Asset Category:</span>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as any)}
              className="bg-gray-900 border border-gray-800 rounded px-2.5 py-1 text-xs text-gray-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Categories ({unifiedTrades.length} Trades)</option>
              <option value="INDEX_OPTION_PE">Index Put Options (PE)</option>
              <option value="INDEX_OPTION_CE">Index Call Options (CE)</option>
              <option value="EQUITY_OPTION_PE">Stock Put Options (PE)</option>
              <option value="EQUITY_OPTION_CE">Stock Call Options (CE)</option>
              <option value="FUTURES">Futures</option>
              <option value="CASH_EQUITY">Cash Equities</option>
            </select>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 custom-scrollbar">

          {/* In-screen subview selector — same report, same filters, two views */}
          <div className="flex items-center gap-1 bg-[#0A0B0E] p-1 rounded-lg border border-gray-800 w-fit" role="tablist" aria-label="Report sections">
            {([
              { key: 'OVERVIEW' as const, label: 'Overview', hint: 'Executive insights, metrics and category comparison' },
              { key: 'DETAIL' as const, label: 'Trade Log', hint: 'Per-trade execution log and quant recommendations' }
            ]).map((s) => (
              <button
                key={s.key}
                role="tab"
                aria-selected={activeSubview === s.key}
                title={s.hint}
                onClick={() => setActiveSubview(s.key)}
                className={`px-3.5 py-1.5 rounded-md font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${
                  activeSubview === s.key
                    ? 'bg-indigo-600 text-white shadow-lg ring-2 ring-indigo-400'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {activeSubview === 'OVERVIEW' && (
          <>
          {/* Key Executive Insights Banner */}
          {overallSummary.topWinner && (
            <div className="bg-gradient-to-r from-emerald-950/40 via-[#0E1B26] to-[#0F1420] border border-emerald-500/30 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-lg">
              <div className="flex items-center space-x-3.5">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
                  <Award className="w-6 h-6 text-emerald-400" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <span className="text-[11px] font-black tracking-wider uppercase text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                      🏆 Dominant Winning Category
                    </span>
                    <span className="text-xs font-bold text-gray-300">
                      {overallSummary.topWinner.label}
                    </span>
                  </div>
                  <p className="text-xs text-gray-300 mt-1">
                    Generated <span className="text-emerald-400 font-black">+${Math.round(overallSummary.topWinner.totalNetPnlUSD).toLocaleString()}</span> net profit across {overallSummary.topWinner.totalTrades} trades with a <span className="text-emerald-300 font-bold">{overallSummary.topWinner.winRatePct.toFixed(1)}% Win Rate</span> and avg return of <span className="text-emerald-300 font-bold">+{overallSummary.topWinner.avgReturnPct.toFixed(1)}%</span>.
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-3 shrink-0 bg-black/40 px-3.5 py-2 rounded-lg border border-gray-800">
                <div className="text-right">
                  <div className="text-[10px] text-gray-400 uppercase font-semibold">Profit Factor</div>
                  <div className="text-base font-black text-purple-400">
                    {overallSummary.topWinner.profitFactor > 50 ? '∞ (Zero Loss)' : overallSummary.topWinner.profitFactor.toFixed(2)}
                  </div>
                </div>
                <div className="w-px h-7 bg-gray-800" />
                <div className="text-right">
                  <div className="text-[10px] text-gray-400 uppercase font-semibold">Best Trade</div>
                  <div className="text-xs font-black text-emerald-400">
                    {overallSummary.topWinner.bestTrade ? `+$${Math.round(overallSummary.topWinner.bestTrade.netPnl)}` : 'N/A'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* High-Level Overview Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[#0F1420] border border-gray-800 rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold">
                <span>Net Total Realized PnL</span>
                <DollarSign className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="mt-2">
                <div className={`text-xl font-black ${overallSummary.totalNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {overallSummary.totalNetPnl >= 0 ? '+' : ''}${Math.round(overallSummary.totalNetPnl).toLocaleString()}
                </div>
                <div className="text-[11px] text-gray-400 mt-0.5">
                  Gross: ${Math.round(overallSummary.totalGrossPnl).toLocaleString()} • Taxes: ${Math.round(overallSummary.totalCosts).toLocaleString()}
                </div>
              </div>
            </div>

            <div className="bg-[#0F1420] border border-gray-800 rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold">
                <span>Overall Win Rate</span>
                <Percent className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="mt-2">
                <div className="text-xl font-black text-white">
                  {overallSummary.winRate.toFixed(1)}%
                </div>
                <div className="text-[11px] text-gray-400 mt-0.5">
                  {overallSummary.wins} Wins • {overallSummary.losses} Losses ({overallSummary.totalTrades} Total)
                </div>
              </div>
            </div>

            <div className="bg-[#0F1420] border border-gray-800 rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold">
                <span>Profit Factor</span>
                <TrendingUp className="w-4 h-4 text-purple-400" />
              </div>
              <div className="mt-2">
                <div className="text-xl font-black text-purple-400">
                  {overallSummary.profitFactor > 50 ? '∞' : overallSummary.profitFactor.toFixed(2)}
                </div>
                <div className="text-[11px] text-gray-400 mt-0.5">
                  Gross Wins ÷ Gross Losses
                </div>
              </div>
            </div>

            <div className="bg-[#0F1420] border border-gray-800 rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-gray-400 text-xs font-semibold">
                <span>Total Capital ROI</span>
                <Zap className="w-4 h-4 text-amber-400" />
              </div>
              <div className="mt-2">
                <div className={`text-xl font-black ${overallSummary.overallRoi >= 0 ? 'text-amber-400' : 'text-rose-400'}`}>
                  {overallSummary.overallRoi >= 0 ? '+' : ''}{overallSummary.overallRoi.toFixed(2)}%
                </div>
                <div className="text-[11px] text-gray-400 mt-0.5">
                  Across ${Math.round(overallSummary.totalCapital).toLocaleString()} deployed
                </div>
              </div>
            </div>
          </div>

          {/* Detailed Category Comparison Table */}
          <div className="bg-[#0F1420] border border-gray-800 rounded-xl overflow-hidden shadow-md">
            <div className="px-4 py-3 border-b border-gray-800 bg-[#121826] flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Layers className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Category Performance Matrix: PE vs CE vs Equities
                </h3>
              </div>
              <span className="text-[11px] text-gray-400">
                Sorted by Net Profitability
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A0D14] text-gray-400 text-[11px] uppercase border-b border-gray-800">
                    <th className="py-2.5 px-4 font-bold">Instrument Class</th>
                    <th className="py-2.5 px-3 font-bold text-center">Trades</th>
                    <th className="py-2.5 px-3 font-bold text-center">Win Rate</th>
                    <th className="py-2.5 px-3 font-bold text-right">Net PnL (USD)</th>
                    <th className="py-2.5 px-3 font-bold text-right">Avg Return %</th>
                    <th className="py-2.5 px-3 font-bold text-right">Profit Factor</th>
                    <th className="py-2.5 px-3 font-bold text-right">Friction (Taxes)</th>
                    <th className="py-2.5 px-4 font-bold text-right">Top Trade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60 font-medium">
                  {categoryStats.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-gray-500">
                        No trade evidence records matching current filter horizon.
                      </td>
                    </tr>
                  ) : (
                    categoryStats.map((cat) => {
                      const isPositive = cat.totalNetPnlUSD >= 0;
                      return (
                        <tr key={cat.category} className="hover:bg-gray-800/30 transition-colors">
                          <td className="py-3 px-4">
                            <span className={`inline-block px-2.5 py-1 rounded text-xs font-bold border ${cat.badgeColor}`}>
                              {cat.label}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center text-gray-300">
                            <span className="font-bold text-white">{cat.totalTrades}</span>
                            <span className="text-[10px] text-gray-500 block">({cat.wins}W / {cat.losses}L)</span>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className={`font-black ${cat.winRatePct >= 50 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {cat.winRatePct.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className={`font-black text-sm ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {isPositive ? '+' : ''}${Math.round(cat.totalNetPnlUSD).toLocaleString()}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className={`font-bold ${cat.avgReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>
                              {cat.avgReturnPct >= 0 ? '+' : ''}{cat.avgReturnPct.toFixed(2)}%
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right text-purple-300 font-bold">
                            {cat.profitFactor > 50 ? '∞' : cat.profitFactor.toFixed(2)}
                          </td>
                          <td className="py-3 px-3 text-right text-gray-400 font-mono">
                            ${Math.round(cat.totalCostsUSD)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {cat.bestTrade ? (
                              <div>
                                <span className="text-white font-bold block text-[11px] truncate max-w-[130px] ml-auto">
                                  {cat.bestTrade.symbol}
                                </span>
                                <span className="text-emerald-400 text-[10px] font-bold">
                                  +${Math.round(cat.bestTrade.netPnl)} ({cat.bestTrade.returnPct >= 0 ? '+' : ''}{cat.bestTrade.returnPct.toFixed(1)}%)
                                </span>
                              </div>
                            ) : (
                              <span className="text-gray-500">N/A</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          </>
          )}

          {activeSubview === 'DETAIL' && (
          <>
          {/* Recent Trade History Log */}
          <div className="bg-[#0F1420] border border-gray-800 rounded-xl overflow-hidden shadow-md">
            <div className="px-4 py-3 border-b border-gray-800 bg-[#121826] flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Clock className="w-4 h-4 text-cyan-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Detailed Trade Execution Log ({filteredTrades.length} Records)
                </h3>
              </div>
              <span className="text-[11px] text-gray-400">
                Real-time verified orders & outcomes
              </span>
            </div>

            <div className="overflow-x-auto max-h-60 custom-scrollbar">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A0D14] text-gray-400 text-[10px] uppercase border-b border-gray-800 sticky top-0 z-10">
                    <th className="py-2 px-3 font-bold">Contract / Symbol</th>
                    <th className="py-2 px-2.5 font-bold">Category</th>
                    <th className="py-2 px-2.5 font-bold text-center">Result</th>
                    <th className="py-2 px-2.5 font-bold text-right">Entry / Exit</th>
                    <th className="py-2 px-2.5 font-bold text-right">Net PnL (USD)</th>
                    <th className="py-2 px-2.5 font-bold text-right">Return %</th>
                    <th className="py-2 px-3 font-bold text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/40 text-[11px]">
                  {filteredTrades.slice(0, 30).map((t, idx) => {
                    const isWin = t.result === 'WIN';
                    return (
                      <tr key={t.id || idx} className="hover:bg-gray-800/20">
                        <td className="py-2 px-3 font-bold text-white">
                          {t.symbol}
                        </td>
                        <td className="py-2 px-2.5">
                          <span className="text-[10px] text-gray-400 bg-gray-900 px-1.5 py-0.5 rounded border border-gray-800">
                            {CATEGORY_META[t.category]?.label.split(' ')[0] || t.category}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-center">
                          <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-black ${
                            isWin ? 'bg-emerald-500/20 text-emerald-300' : (t.result === 'LOSS' ? 'bg-rose-500/20 text-rose-300' : 'bg-gray-800 text-gray-300')
                          }`}>
                            {t.result}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono text-gray-300">
                          {t.entryPrice.toFixed(1)} $\rightarrow$ {t.exitPrice > 0 ? t.exitPrice.toFixed(1) : '-'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold">
                          <span className={t.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {t.netPnl >= 0 ? '+' : ''}${Math.round(t.netPnl).toLocaleString()}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold font-mono">
                          <span className={t.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {t.returnPct >= 0 ? '+' : ''}{t.returnPct.toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-gray-400 font-mono text-[10px]">
                          {t.timestamp ? new Date(t.timestamp).toLocaleTimeString() : 'N/A'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Actionable Quant Recommendations */}
          <div className="bg-[#0D131F] border border-indigo-500/30 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center space-x-2 text-indigo-400 text-xs font-black uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4" />
              <span>Algorithmic Optimization Takeaways</span>
            </div>
            <ul className="space-y-1.5 text-xs text-gray-300 list-disc list-inside">
              {categoryStats.length === 0 ? (
                <li>No closed trades match the current filter, so no optimization takeaways are claimed.</li>
              ) : (
                <>
                  <li>
                    <strong className="text-white">Top Category by Net P&L:</strong> {categoryStats[0].label} produced {categoryStats[0].totalNetPnlUSD >= 0 ? '+' : ''}${categoryStats[0].totalNetPnlUSD.toFixed(2)} net over {categoryStats[0].totalTrades} trade{categoryStats[0].totalTrades === 1 ? '' : 's'} (win rate {categoryStats[0].winRatePct.toFixed(1)}%, ROI {categoryStats[0].overallRoiPct.toFixed(1)}%).
                  </li>
                  <li>
                    <strong className="text-white">Weakest Category by Net P&L:</strong> {categoryStats[categoryStats.length - 1].label} produced {categoryStats[categoryStats.length - 1].totalNetPnlUSD >= 0 ? '+' : ''}${categoryStats[categoryStats.length - 1].totalNetPnlUSD.toFixed(2)} over {categoryStats[categoryStats.length - 1].totalTrades} trade{categoryStats[categoryStats.length - 1].totalTrades === 1 ? '' : 's'}. Review it against the strongest category before changing the universe.
                  </li>
                  <li>
                    <strong className="text-white">Friction Check:</strong> costs of ${overallSummary.totalCosts.toFixed(2)} against gross {overallSummary.totalGrossPnl >= 0 ? '+' : ''}${overallSummary.totalGrossPnl.toFixed(2)}; net is {overallSummary.totalNetPnl >= 0 ? '+' : ''}${overallSummary.totalNetPnl.toFixed(2)} across {overallSummary.totalTrades} filtered trade{overallSummary.totalTrades === 1 ? '' : 's'}.
                  </li>
                </>
              )}
            </ul>
          </div>
          </>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 border-t border-gray-800 bg-[#0F1420] flex items-center justify-between text-xs">
          <div className="text-gray-400">
            Computed dynamically from SQLite & cloud-reconciled trade journals.
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition-all shadow-md"
          >
            Close Analytics Report
          </button>
        </div>

      </div>
    </div>
  );
};
