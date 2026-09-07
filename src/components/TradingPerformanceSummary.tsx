import React, { useState, useEffect } from 'react';
import { ActivePosition, TradeOrder, EvidenceVerificationStatus } from '../types';
import { getQuantTradeJournal, QuantTradeRecord, isTodayTrade } from '../utils/quantMemory';
import { TrendingUp, TrendingDown, Target, Award, ShieldCheck, Activity, Download, Layers, ShieldAlert, Cpu, Clock, Filter, CheckCircle2 } from 'lucide-react';
import { performanceEvidence } from '../utils/performanceEvidence.js';
import { useStableInterval } from '../hooks/useStableInterval.js';

interface TradingPerformanceSummaryProps {
  positions: ActivePosition[];
  orderHistory: TradeOrder[];
  onTriggerFeedback?: (msg: string) => void;
}

export const TradingPerformanceSummary: React.FC<TradingPerformanceSummaryProps> = ({
  positions,
  orderHistory,
  onTriggerFeedback
}) => {
  const [selectedBook, setSelectedBook] = useState<'ALL' | 'REAL_KITE' | 'SHADOW_QUANT'>('ALL');
  const [timeframe, setTimeframe] = useState<'TODAY' | 'ALL_TIME'>('TODAY');
  const [journal, setJournal] = useState<QuantTradeRecord[]>([]);
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  const refreshJournal = () => {
    setJournal(getQuantTradeJournal());
  };

  useEffect(() => {
    refreshJournal();
  }, [positions]);
  useStableInterval(refreshJournal, 2000);

  const liveTrades = journal.filter(t => t.tradingMode === 'LIVE');
  const shadowTrades = journal.filter(t => t.tradingMode === 'SHADOW' || !t.tradingMode);

  const activeByBook = selectedBook === 'REAL_KITE' 
    ? liveTrades 
    : selectedBook === 'SHADOW_QUANT' 
    ? shadowTrades 
    : journal;

  // Filter for verification status
  const filteredByVerification = verifiedOnly 
    ? activeByBook.filter(t => t.verificationStatus === 'BROKER_CONFIRMED') 
    : activeByBook;

  const displayedJournal = timeframe === 'TODAY' 
    ? filteredByVerification.filter(t => isTodayTrade(t)) 
    : filteredByVerification;

  const totalClosedTrades = displayedJournal.length;
  const evidence = performanceEvidence(displayedJournal);
  const winningTrades = displayedJournal.filter((t) => t.result === 'WIN' || t.realizedPnL > 0);
  const losingTrades = displayedJournal.filter((t) => t.result === 'LOSS' || t.realizedPnL < 0);
  const totalRealizedPnL = displayedJournal.reduce((acc, t) => acc + (t.realizedPnL || 0), 0);
  const totalGrossPnL = displayedJournal.reduce((acc, t) => acc + (t.grossPnL !== undefined ? t.grossPnL : t.realizedPnL || 0), 0);
  const totalTaxes = displayedJournal.reduce((acc, t) => acc + (t.transactionCosts || 0), 0);

  const realTodayTrades = liveTrades.filter(t => isTodayTrade(t));
  const shadowTodayTrades = shadowTrades.filter(t => isTodayTrade(t));
  const realKiteRealizedPnL = (timeframe === 'TODAY' ? realTodayTrades : liveTrades).reduce((acc, t) => acc + (t.realizedPnL || 0), 0);
  const shadowRealizedPnL = (timeframe === 'TODAY' ? shadowTodayTrades : shadowTrades).reduce((acc, t) => acc + (t.realizedPnL || 0), 0);

  const totalWinINR = winningTrades.reduce((acc, t) => acc + (t.realizedPnL || 0), 0);
  const totalLossINR = Math.abs(losingTrades.reduce((acc, t) => acc + (t.realizedPnL || 0), 0));

  const winRatePct = totalClosedTrades > 0
    ? +((winningTrades.length / totalClosedTrades) * 100).toFixed(1)
    : 0.0;

  const avgWinINR = winningTrades.length > 0
    ? +(totalWinINR / winningTrades.length).toFixed(2)
    : 0;

  const avgLossINR = losingTrades.length > 0
    ? +(totalLossINR / losingTrades.length).toFixed(2)
    : 0;

  const profitFactor = totalLossINR > 0
    ? +(totalWinINR / totalLossINR).toFixed(2)
    : (totalWinINR > 0 ? 99.9 : 0.0);

  const handleExportLogs = () => {
    try {
      const dataStr = JSON.stringify({
        exportedAt: new Date().toISOString(),
        timeframe,
        selectedBook,
        verifiedOnly,
        realKiteRealizedPnL,
        shadowRealizedPnL,
        totalTrades: displayedJournal.length,
        journalRecords: displayedJournal,
        orders: orderHistory,
        openPositions: positions.filter(p => p.status === 'OPEN')
      }, null, 2);

      const blob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `marinedrive-sniper-trade-logs-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      if (onTriggerFeedback) {
        onTriggerFeedback(`✓ Exported trade journal (${displayedJournal.length} trades${verifiedOnly ? ', verified only' : ''}).`);
      }
    } catch (e: any) {
      console.error('Export failed:', e);
    }
  };

  // Determine audit badge text
  const verifiedCount = displayedJournal.filter(t => t.verificationStatus === 'BROKER_CONFIRMED').length;
  const auditBadgeText = verifiedOnly 
    ? 'VERIFIED ONLY' 
    : (verifiedCount === totalClosedTrades && totalClosedTrades > 0 
      ? 'AUDITED · all verified' 
      : 'INCLUDES SHADOW / ESTIMATED');

  return (
    <div id="trading-performance-summary-panel" className="bg-[#111827] border border-[#1F2937] p-4 rounded-sm space-y-3 font-mono text-xs text-[#D1D5DB]">
      {/* Header with Book Selector, Verified Toggle, and Export Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2937] pb-2.5">
        <div className="flex items-center space-x-2">
          <Activity className="w-4 h-4 text-emerald-400" />
          <h3 className="font-bold text-white text-sm uppercase tracking-wider">
            Trading Performance & Realized P&L
          </h3>
          <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 rounded text-[10px] font-bold">
            {auditBadgeText}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Timeframe Selector */}
          <div className="flex items-center bg-[#0B0F19] p-0.5 rounded border border-gray-800 text-[10.5px]">
            <button
              onClick={() => setTimeframe('TODAY')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                timeframe === 'TODAY'
                  ? 'bg-blue-600 text-white font-black'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Today
            </button>
            <button
              onClick={() => setTimeframe('ALL_TIME')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                timeframe === 'ALL_TIME'
                  ? 'bg-blue-600 text-white font-black'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              All-Time
            </button>
          </div>

          {/* Segmented Book Switcher */}
          <div className="flex items-center bg-[#0B0F19] p-0.5 rounded border border-gray-800 text-[10.5px]">
            <button
              onClick={() => setSelectedBook('ALL')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                selectedBook === 'ALL'
                  ? 'bg-amber-500 text-black font-black'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Combined
            </button>
            <button
              onClick={() => setSelectedBook('REAL_KITE')}
              className={`px-2 py-1 rounded font-bold transition-all flex items-center space-x-1 ${
                selectedBook === 'REAL_KITE'
                  ? 'bg-rose-600 text-white font-black'
                  : 'text-rose-400 hover:text-white'
              }`}
            >
              <span>🔴 Real ({liveTrades.length})</span>
            </button>
            <button
              onClick={() => setSelectedBook('SHADOW_QUANT')}
              className={`px-2 py-1 rounded font-bold transition-all flex items-center space-x-1 ${
                selectedBook === 'SHADOW_QUANT'
                  ? 'bg-purple-600 text-white font-black'
                  : 'text-purple-400 hover:text-white'
              }`}
            >
              <span>🟣 Shadow ({shadowTrades.length})</span>
            </button>
          </div>

          {/* Verified Only Toggle */}
          <label className="flex items-center gap-1.5 px-2 py-1 bg-[#0B0F19] border border-gray-800 rounded text-[10.5px] cursor-pointer hover:bg-[#131A2E] transition-all">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="w-3.5 h-3.5 accent-emerald-500 rounded"
            />
            <span className="text-gray-300 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Verified Only
            </span>
          </label>

          {/* Export Trade Records Button */}
          <button
            onClick={handleExportLogs}
            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 hover:text-white border border-gray-700 rounded font-bold text-[10.5px] flex items-center space-x-1.5 transition-all shadow cursor-pointer active:scale-95"
            title="Download full JSON trade logs, fills, and journal for permanent audit records"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span>Export Logs</span>
          </button>
        </div>
      </div>

      {/* Dual Real vs Shadow Breakdown Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-[#0A0B0E] p-2 rounded border border-gray-800/80">
        <div className="flex items-center justify-between px-3 py-1.5 bg-rose-950/20 border border-rose-500/30 rounded">
          <span className="text-[11px] font-bold text-rose-300 flex items-center space-x-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-400 inline-block animate-pulse"></span>
            <span>🔴 Real Zerodha Kite ({timeframe === 'TODAY' ? 'Today' : 'Total'}):</span>
          </span>
          <span className={`text-xs font-black ${realKiteRealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {realKiteRealizedPnL >= 0 ? '+' : ''}${realKiteRealizedPnL.toFixed(2)} ({(timeframe === 'TODAY' ? realTodayTrades : liveTrades).length} Trades)
          </span>
        </div>

        <div className="flex items-center justify-between px-3 py-1.5 bg-purple-950/20 border border-purple-500/30 rounded">
          <span className="text-[11px] font-bold text-purple-300 flex items-center space-x-1.5">
            <Cpu className="w-3.5 h-3.5 text-purple-400" />
            <span>🟣 Shadow Quant ({timeframe === 'TODAY' ? 'Today' : 'Total'}):</span>
          </span>
          <span className={`text-xs font-black ${shadowRealizedPnL >= 0 ? 'text-purple-300' : 'text-rose-400'}`}>
            {shadowRealizedPnL >= 0 ? '+' : ''}${shadowRealizedPnL.toFixed(2)} ({(timeframe === 'TODAY' ? shadowTodayTrades : shadowTrades).length} Trades)
          </span>
        </div>
      </div>

      {/* 4 Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Net Realized P&L for Selected Book */}
        <div className={`p-3 rounded border ${
          totalRealizedPnL >= 0
            ? 'bg-[#091510] border-emerald-500/40'
            : 'bg-[#15090C] border-rose-500/40'
        }`}>
          <span className="text-[10px] text-gray-400 uppercase block font-bold flex items-center justify-between">
            <span>{selectedBook === 'REAL_KITE' ? 'Real Kite P&L' : selectedBook === 'SHADOW_QUANT' ? 'Shadow P&L' : 'Combined Realized'}</span>
            {totalRealizedPnL >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
            )}
          </span>
          <div className={`text-base font-black mt-1 ${
            totalRealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'
          }`}>
            {totalRealizedPnL >= 0 ? `+$${totalRealizedPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `-$${Math.abs(totalRealizedPnL).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            From {totalClosedTrades} closed {selectedBook === 'ALL' ? 'session' : selectedBook} trades
          </span>
        </div>

        {/* Win Rate */}
        <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded">
          <span className="text-[10px] text-gray-400 uppercase block font-bold flex items-center justify-between">
            <span>Quant Win Rate</span>
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
          </span>
          <div className="text-base font-black text-amber-400 mt-1">
            {winRatePct}%
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            {winningTrades.length} Wins / {losingTrades.length} Losses
          </span>
        </div>

        {/* Profit Factor */}
        <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded">
          <span className="text-[10px] text-gray-400 uppercase block font-bold flex items-center justify-between">
            <span>Profit Factor</span>
            <Award className="w-3.5 h-3.5 text-purple-400" />
          </span>
          <div className="text-base font-black text-purple-300 mt-1">
            {evidence.profitFactor === null ? 'N/A' : `${evidence.profitFactor.toFixed(2)}x`}
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            Payoff Ratio: {evidence.payoff?.toFixed(2) ?? 'N/A'}
          </span>
        </div>

        {/* Total Executed Orders */}
        <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded">
          <span className="text-[10px] text-gray-400 uppercase block font-bold flex items-center justify-between">
            <span>Executed Orders</span>
            <Target className="w-3.5 h-3.5 text-cyan-400" />
          </span>
          <div className="text-base font-black text-cyan-300 mt-1">
            {orderHistory.length} Orders
          </div>
          <span className="text-[10px] text-gray-400 block mt-0.5">
            {positions.filter(p => p.status === 'OPEN').length} active positions
          </span>
        </div>
      </div>

      {/* Win/Loss Metric Bar */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] p-2.5 rounded flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center space-x-4">
          <span className="text-gray-300">
            Avg Winning Trade: <strong className="text-emerald-400">+${avgWinINR.toLocaleString('en-US')}</strong>
          </span>
          <span className="text-gray-300">
            Avg Losing Trade: <strong className="text-rose-400">-${avgLossINR.toLocaleString('en-US')}</strong>
          </span>
        </div>

        <div className="text-gray-400 text-[10px]">
          Sharpe: <strong className="text-amber-300">N/A — no periodic account returns</strong> • Closed-P&L drawdown: <strong className="text-emerald-400">{evidence.drawdownINR === null ? 'N/A' : `$${evidence.drawdownINR.toFixed(2)}`}</strong>
          <span className="block text-gray-400">N={evidence.count}. {evidence.scope}</span>
        </div>
      </div>
    </div>
  );
};