import React, { useState, useEffect } from 'react';
import { ActivePosition, TradeOrder } from '../types';
import { SquareOffNotificationBanner } from './SquareOffNotificationBanner';
import { lookupLiveQuote, calculateRealtimePnL, evaluateCombinedStranglePortfolio } from '../utils/quoteLookup';
import { getQuantTradeJournal, isTodayTrade, QuantTradeRecord } from '../utils/quantMemory';
import { fetchServerOutcomeJournal, mergeJournalWithServerOutcomes } from '../utils/serverEvidenceJournal';
import { Briefcase, TrendingUp, TrendingDown, XCircle, RefreshCw, Clock, Zap, Shield } from 'lucide-react';
import { PositionsTable } from './positions/PositionsTable';
import { ClosedTradesTable } from './positions/ClosedTradesTable';
import { OrderHistoryTable } from './positions/OrderHistoryTable';
import { PositionDetailModal } from './PositionDetailModal';
import { isShadowBookPosition } from '../utils/positionBook';

interface PositionsTrackerProps {
  positions: ActivePosition[];
  orders: TradeOrder[];
  quotes: Record<string, any>;
  onExitPosition: (position: ActivePosition, customReason?: string) => void;
  onForceRemovePosition?: (position: ActivePosition) => void;
  onRefreshQuotes: () => void;
  isFetchingQuotes: boolean;
  onUpdatePositionParams?: (posId: string, updates: Partial<ActivePosition>) => void;
  onClearAllPositions?: () => void;
  onSyncZerodhaPositions?: () => void;
  isSyncingBroker?: boolean;
}

export const PositionsTracker: React.FC<PositionsTrackerProps> = ({
  positions,
  orders,
  quotes,
  onExitPosition,
  onForceRemovePosition,
  onRefreshQuotes,
  isFetchingQuotes,
  onUpdatePositionParams,
  onClearAllPositions,
  onSyncZerodhaPositions,
  isSyncingBroker = false
}) => {
  const [activeTab, setActiveTab] = useState<'POSITIONS' | 'ORDER_HISTORY'>('POSITIONS');
  const [bookFilter, setBookFilter] = useState<'ALL' | 'REAL_KITE' | 'SHADOW_QUANT'>('ALL');
  const [globalTimeStopEnabled, setGlobalTimeStopEnabled] = useState(true);
  const [globalTrailingStopEnabled, setGlobalTrailingStopEnabled] = useState(true);
  const [showClosedToday, setShowClosedToday] = useState(true);
  const [journalRecords, setJournalRecords] = useState<QuantTradeRecord[]>(() => getQuantTradeJournal());
  const [selectedPosition, setSelectedPosition] = useState<ActivePosition | null>(null);

  // Re-sync the durable trade journal periodically, merging server evidence
  // outcomes (the server executor's closed Shadow trades) into the browser journal.
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      const server = await fetchServerOutcomeJournal();
      if (cancelled) return;
      setJournalRecords(mergeJournalWithServerOutcomes(getQuantTradeJournal(), server));
    };
    void sync();
    const timer = setInterval(() => { void sync(); }, 10_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Filter open positions based on book filter
  const allOpenPositions = positions.filter((p) => p.status === 'OPEN');
  const openPositions = allOpenPositions.filter((p) => {
    if (bookFilter === 'REAL_KITE') return p.mode === 'LIVE' || (!p.isPaper && p.orderId && !p.orderId.startsWith('SHADOW-'));
    if (bookFilter === 'SHADOW_QUANT') return isShadowBookPosition(p);
    return true;
  });

  // Calculate Today's Closed Trades from the authoritative Journal
  const todayJournalTrades = journalRecords.filter((t) => isTodayTrade(t));
  const todayTradesForBook = todayJournalTrades.filter((t) => {
    if (bookFilter === 'REAL_KITE') return t.tradingMode === 'LIVE';
    if (bookFilter === 'SHADOW_QUANT') return t.tradingMode === 'SHADOW';
    return true;
  });

  // Calculate live portfolio stats using robust quote resolution
  let totalInvestedVal = 0;
  let totalUnrealizedPnL = 0;

  openPositions.forEach((pos) => {
    const q = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
    const livePrice = q && q.lastPrice > 0 ? q.lastPrice : pos.currentPrice;
    const posVal = pos.entryPrice * pos.quantity;
    totalInvestedVal += posVal;

    const { pnlVal } = calculateRealtimePnL(pos.entryPrice, livePrice, pos.quantity, pos.direction);
    totalUnrealizedPnL += pnlVal;
  });

  const totalRealizedPnL = todayTradesForBook.reduce((acc, t) => acc + (t.realizedPnL || 0), 0);
  const totalGrossPnL = todayTradesForBook.reduce((acc, t) => acc + (t.grossPnL || 0), 0);
  const totalCostsToday = todayTradesForBook.reduce((acc, t) => acc + (t.transactionCosts || 0), 0);
  const totalSlippageToday = todayTradesForBook.reduce((acc, t) => acc + (t.slippageIncurred || 0), 0);
  const totalFeesAndSlippage = totalCostsToday + totalSlippageToday;
  const totalCapitalInvestedToday = todayTradesForBook.reduce((acc, t) => acc + (t.entryPrice * (t.quantity || 0)), 0);
  const returnOnCapitalPct = totalCapitalInvestedToday > 0 ? (totalRealizedPnL / totalCapitalInvestedToday) * 100 : 0;

  // Simulation test handlers for user to test TSL and Time Stop in real-time
  const handleSimulatePriceChange = (pos: ActivePosition, pctChange: number) => {
    const currentPx = pos.currentPrice > 0 ? pos.currentPrice : pos.entryPrice;
    const newPrice = +(currentPx * (1 + pctChange / 100)).toFixed(2);
    const newHighest = Math.max(pos.highestPriceReached || pos.entryPrice, newPrice);
    const newLowest = Math.min(pos.lowestPriceReached || pos.entryPrice, newPrice);
    const trailPct = pos.trailingDistancePct ?? 5.0;
    const computedTSL = +(newHighest * (1 - trailPct / 100)).toFixed(2);
    const currentTSL = pos.trailingStopLossPrice ?? +(pos.entryPrice * (1 - trailPct / 100)).toFixed(2);
    const updatedTSL = Math.max(currentTSL, computedTSL);

    if (onUpdatePositionParams) {
      onUpdatePositionParams(pos.id, {
        currentPrice: newPrice,
        highestPriceReached: newHighest,
        lowestPriceReached: newLowest,
        trailingStopLossPrice: updatedTSL
      });
    }
  };

  const handleSimulateTimePassage = (pos: ActivePosition, minsToAdd: number) => {
    const currentMins = pos.holdingTimeMins || 0;
    const newMins = currentMins + minsToAdd;
    if (onUpdatePositionParams) {
      onUpdatePositionParams(pos.id, {
        holdingTimeMins: newMins,
        openedAtMs: Date.now() - (newMins * 60000)
      });
    }
  };

  const handleExitAllPositions = (reason: string) => {
    openPositions.forEach((pos) => {
      onExitPosition(pos, reason);
    });
  };

  const handleConvertAllToDelivery = () => {
    if (onUpdatePositionParams) {
      openPositions.forEach((pos) => {
        onUpdatePositionParams(pos.id, { product: 'NRML' });
      });
    }
  };

  return (
    <div className="bg-[#111827] border border-[#1F2937] rounded-sm p-4 md:p-5 space-y-4 shadow-xl font-mono text-xs">
      {/* 3:25 PM Auto Square-off Notification System */}
      <SquareOffNotificationBanner
        openPositions={openPositions}
        onExitAllPositions={handleExitAllPositions}
        onConvertAllToDelivery={handleConvertAllToDelivery}
      />

      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1F2937] pb-3">
        <div className="flex items-center space-x-3">
          <div className="p-2 rounded bg-blue-500/10 border border-blue-500/30 text-blue-400">
            <Briefcase className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center space-x-2">
              <span>Alpaca Live Positions & Shadow Desk</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                ACTIVE
              </span>
            </h2>
            <p className="text-[10px] text-gray-400">
              Live Alpaca tick feeds • Dynamic Unrealized P&L ($, %, R) • MFE & MAE • Continuous SL/Target tracking
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {onSyncZerodhaPositions && (
            <button
              onClick={onSyncZerodhaPositions}
              disabled={isSyncingBroker}
              className="px-2.5 py-1.5 bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-500/40 rounded text-[11px] text-emerald-300 flex items-center space-x-1.5 transition-colors font-bold"
              title="Query Alpaca API for live open positions and orders"
            >
              <Zap className={`w-3.5 h-3.5 text-emerald-400 ${isSyncingBroker ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isSyncingBroker ? 'SYNCING...' : 'SYNC WITH ALPACA'}</span>
            </button>
          )}

          {openPositions.length > 0 && onClearAllPositions && (
            <button
              onClick={() => {
                if (window.confirm('Clear all local positions from the tracking desk? This resets local simulated positions.')) {
                  onClearAllPositions();
                }
              }}
              className="px-2.5 py-1.5 bg-red-950/40 hover:bg-red-900/60 border border-red-500/40 rounded text-[11px] text-red-300 flex items-center space-x-1.5 transition-colors"
              title="Clear all positions from tracking desk"
            >
              <XCircle className="w-3.5 h-3.5 text-red-400" />
              <span className="hidden sm:inline">RESET DESK</span>
            </button>
          )}

          <button
            onClick={onRefreshQuotes}
            disabled={isFetchingQuotes}
            className="px-2.5 py-1.5 bg-[#0A0B0E] hover:bg-[#1F2937] border border-[#1F2937] rounded text-[11px] text-gray-300 flex items-center space-x-1.5 transition-colors"
            title="Refresh Live Prices"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${isFetchingQuotes ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">REFRESH LTP</span>
          </button>

          <div className="flex bg-[#0A0B0E] border border-[#1F2937] p-0.5 rounded">
            <button
              onClick={() => setActiveTab('POSITIONS')}
              className={`px-3 py-1 text-[10px] font-bold rounded uppercase transition-colors ${
                activeTab === 'POSITIONS' ? 'bg-[#3B82F6] text-white shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              Positions ({allOpenPositions.length})
            </button>
            <button
              onClick={() => setActiveTab('ORDER_HISTORY')}
              className={`px-3 py-1 text-[10px] font-bold rounded uppercase transition-colors ${
                activeTab === 'ORDER_HISTORY' ? 'bg-[#3B82F6] text-white shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              Order History ({orders.length})
            </button>
          </div>
        </div>
      </div>

      {/* Book Segment Filter (Real Kite vs Shadow Book) */}
      {activeTab === 'POSITIONS' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B0F19] p-2 rounded border border-gray-800">
          <div className="flex items-center space-x-1.5">
            <span className="text-[10px] text-gray-400 font-bold uppercase mr-1">Book View:</span>
            <button
              onClick={() => setBookFilter('ALL')}
              className={`px-2.5 py-1 text-[10.5px] font-bold rounded transition-all ${
                bookFilter === 'ALL'
                  ? 'bg-amber-500 text-black font-black'
                  : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}
            >
              All Open ({allOpenPositions.length})
            </button>
            <button
              onClick={() => setBookFilter('REAL_KITE')}
              className={`px-2.5 py-1 text-[10.5px] font-bold rounded transition-all flex items-center space-x-1 ${
                bookFilter === 'REAL_KITE'
                  ? 'bg-emerald-600 text-white font-black ring-1 ring-emerald-400'
                  : 'bg-gray-900 text-emerald-400 hover:text-white border border-gray-800'
              }`}
            >
              <span>🔴 Real Alpaca Book ({allOpenPositions.filter(p => p.mode === 'LIVE' || (!p.isPaper && p.orderId && !p.orderId.startsWith('SHADOW-'))).length})</span>
            </button>
            <button
              onClick={() => setBookFilter('SHADOW_QUANT')}
              className={`px-2.5 py-1 text-[10.5px] font-bold rounded transition-all flex items-center space-x-1 ${
                bookFilter === 'SHADOW_QUANT'
                  ? 'bg-purple-600 text-white font-black ring-1 ring-purple-400'
                  : 'bg-gray-900 text-purple-400 hover:text-white border border-gray-800'
              }`}
            >
              <span>🟣 Shadow Book ({allOpenPositions.filter(p => isShadowBookPosition(p)).length})</span>
            </button>
          </div>

          <span className="text-[10px] text-gray-400">
            {bookFilter === 'REAL_KITE' ? 'Displaying active broker orders with live broker margin' : bookFilter === 'SHADOW_QUANT' ? 'Displaying sandboxed quant exploration trades' : 'Showing combined portfolio positions'}
          </span>
        </div>
      )}

      {/* Algo Automation Controls Bar */}
      <div className="bg-[#0A0B0E] border border-blue-900/40 p-3 rounded space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1F2937] pb-2">
          <div className="flex items-center space-x-2">
            <Zap className="w-4 h-4 text-amber-400 animate-pulse" />
            <span className="font-bold text-white uppercase text-[11px]">Real-Time Risk Guardian & Trailing Stop Workers</span>
          </div>
          <span className="text-[9px] text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
            ● ALPACA QUOTE FEED LIVE
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[10px]">
          {/* Toggle 1: Time-Stop Auto Exit Worker */}
          <div className="flex items-center justify-between bg-[#111827] p-2 rounded border border-[#1F2937]">
            <div className="flex items-center space-x-2">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <div>
                <span className="font-bold text-gray-200 block">Auto Time-Stop Worker (12 Mins)</span>
                <span className="text-[8.5px] text-gray-400">Exits stagnant positions (-1% to +1% PnL) after 12 minutes; requires exit quote evidence</span>
              </div>
            </div>
            <button
              onClick={() => setGlobalTimeStopEnabled(!globalTimeStopEnabled)}
              className={`px-2 py-1 rounded text-[9px] font-bold border transition-colors ${
                globalTimeStopEnabled
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                  : 'bg-gray-800 text-gray-400 border-gray-700'
              }`}
            >
              {globalTimeStopEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          {/* Toggle 2: Dynamic Trailing Stop Loss */}
          <div className="flex items-center justify-between bg-[#111827] p-2 rounded border border-[#1F2937]">
            <div className="flex items-center space-x-2">
              <Shield className="w-3.5 h-3.5 text-purple-400" />
              <div>
                <span className="font-bold text-gray-200 block">Dynamic Trailing Stop-Loss (5% TSL)</span>
                <span className="text-[8.5px] text-gray-400">Ratchets SL upward behind peak price to lock in profits</span>
              </div>
            </div>
            <button
              onClick={() => setGlobalTrailingStopEnabled(!globalTrailingStopEnabled)}
              className={`px-2 py-1 rounded text-[9px] font-bold border transition-colors ${
                globalTrailingStopEnabled
                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                  : 'bg-gray-800 text-gray-400 border-gray-700'
              }`}
            >
              {globalTrailingStopEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>
        </div>
      </div>

      {/* Portfolio Summary Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#0A0B0E] p-3 rounded border border-[#1F2937]">
        <div>
          <span className="text-[9.5px] text-gray-500 uppercase block">OPEN POSITIONS</span>
          <span className="text-sm font-bold text-white">{openPositions.length} Contracts</span>
          <span className="text-[9px] text-gray-400 block mt-0.5">
            {openPositions.filter(p => p.mode === 'LIVE').length} Live / {openPositions.filter(p => isShadowBookPosition(p)).length} Shadow
          </span>
        </div>
        <div>
          <span className="text-[9.5px] text-gray-500 uppercase block">CAPITAL IN RUNNING TRADES</span>
          <span className="text-sm font-bold text-gray-200">${totalInvestedVal.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
          <span className="text-[9px] text-gray-400 block mt-0.5">
            Across {openPositions.length} open position{openPositions.length !== 1 ? 's' : ''} · closed today ${totalCapitalInvestedToday.toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
        </div>
        <div>
          <span className="text-[9.5px] text-gray-500 uppercase block">UNREALIZED P&L</span>
          <span
            className={`text-sm font-bold flex items-center space-x-1 ${
              totalUnrealizedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {totalUnrealizedPnL >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
            <span>{totalUnrealizedPnL >= 0 ? '+' : ''}${totalUnrealizedPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </span>
          <span className="text-[9px] text-gray-400 block mt-0.5">
            Mark-to-Market
          </span>
        </div>
        <div>
          <span className="text-[9.5px] text-gray-500 uppercase block">REALIZED P&L (TODAY)</span>
          <span
            className={`text-sm font-bold ${
              totalRealizedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {totalRealizedPnL >= 0 ? '+' : ''}${totalRealizedPnL.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          <span className="text-[9px] text-gray-400 block mt-0.5">
            {todayTradesForBook.length} closed trade{todayTradesForBook.length !== 1 ? 's' : ''} today
          </span>
        </div>
      </div>

      {/* Return-on-capital and cost reality strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-[#0A0B0E] px-3 py-2 rounded border border-[#1F2937] text-[11px] font-mono">
        <span className="text-gray-400">RETURN ON CAPITAL:</span>
        <span className={`font-black ${returnOnCapitalPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
          {returnOnCapitalPct >= 0 ? '+' : ''}{returnOnCapitalPct.toFixed(2)}%
        </span>
        <span className="text-gray-600">|</span>
        <span className="text-gray-400">GROSS P&L:</span>
        <span className={`font-bold ${totalGrossPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
          {totalGrossPnL >= 0 ? '+' : ''}${totalGrossPnL.toFixed(2)}
        </span>
        <span className="text-gray-600">|</span>
        <span className="text-gray-400">FEES:</span>
        <span className="text-blue-400">${totalCostsToday.toFixed(2)}</span>
        <span className="text-gray-600">|</span>
        <span className="text-gray-400">SLIPPAGE:</span>
        <span className="text-amber-400">${totalSlippageToday.toFixed(2)}</span>
        <span className="text-gray-600">|</span>
        <span className="text-gray-400">NET (AFTER COSTS):</span>
        <span className={`font-bold ${totalRealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
          {totalRealizedPnL >= 0 ? '+' : ''}${totalRealizedPnL.toFixed(2)}
        </span>
        {totalFeesAndSlippage > 0 && (
          <span className="text-[9px] text-gray-500 ml-auto">
            {totalFeesAndSlippage.toFixed(2)} removed from gross by fees+slippage
          </span>
        )}
      </div>

      {/* Content Tab 1: POSITIONS */}
      {activeTab === 'POSITIONS' && (
        <div>
          {/* Multi-Leg / Combined Strangle Portfolio Summary Card */}
          {(() => {
            const strangleGroups = evaluateCombinedStranglePortfolio(openPositions);
            const groupKeys = Object.keys(strangleGroups);
            if (groupKeys.length === 0) return null;

            return (
              <div className="mb-4 space-y-2">
                {groupKeys.map((gId) => {
                  const g = strangleGroups[gId];
                  return (
                    <div key={gId} className="bg-gradient-to-r from-[#0d1527] to-[#121028] border border-cyan-500/40 rounded-lg p-3 text-xs shadow-lg">
                      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-cyan-500/20 pb-2 mb-2">
                        <div className="flex items-center space-x-2">
                          <span className="bg-cyan-500/20 text-cyan-300 font-black px-2 py-0.5 rounded text-[10px] border border-cyan-500/40">
                            ⚡ COMBINED DUAL-STRANGLE
                          </span>
                          <span className="font-bold text-white tracking-wide">{g.underlying} Combo ({gId})</span>
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${g.isAtomicBothLegsFilled ? 'bg-emerald-900/60 text-emerald-300 border border-emerald-500/30' : 'bg-amber-900/60 text-amber-300 border border-amber-500/30'}`}>
                            {g.isAtomicBothLegsFilled ? '✓ ATOMIC 2-LEG FILLED' : '⚠️ PARTIAL LEG FILL'}
                          </span>
                        </div>

                        <div className="flex items-center space-x-3 text-[11px] font-mono">
                          <div>
                            <span className="text-gray-400 text-[9.5px]">COMBINED PREMIUM: </span>
                            <span className="text-white font-bold">${g.combinedCurrentPremium.toFixed(2)}</span>
                            <span className="text-gray-500 text-[9px]"> (Entry: ${g.combinedEntryPremium.toFixed(2)})</span>
                          </div>
                          <div>
                            <span className="text-gray-400 text-[9.5px]">COMBINED NET P&L: </span>
                            <span className={`font-black ${g.combinedNetPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {g.combinedNetPnL >= 0 ? '+' : ''}${g.combinedNetPnL.toFixed(2)} ({g.combinedPnLPct >= 0 ? '+' : ''}{g.combinedPnLPct.toFixed(1)}%)
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[10px]">
                        <div className="bg-black/30 p-2 rounded border border-gray-800 flex justify-between items-center">
                          <span className="text-gray-400">CALL LEG:</span>
                          <span className="text-white font-bold">{g.callLeg ? `${g.callLeg.symbol} ($${g.callLeg.currentPrice.toFixed(2)})` : 'Missing'}</span>
                          <span className={g.callLeg && g.callLeg.pnl >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {g.callLeg ? `${g.callLeg.pnl >= 0 ? '+' : ''}$${g.callLeg.pnl.toFixed(1)}` : '0'}
                          </span>
                        </div>
                        <div className="bg-black/30 p-2 rounded border border-gray-800 flex justify-between items-center">
                          <span className="text-gray-400">PUT LEG:</span>
                          <span className="text-white font-bold">{g.putLeg ? `${g.putLeg.symbol} ($${g.putLeg.currentPrice.toFixed(2)})` : 'Missing'}</span>
                          <span className={g.putLeg && g.putLeg.pnl >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {g.putLeg ? `${g.putLeg.pnl >= 0 ? '+' : ''}$${g.putLeg.pnl.toFixed(1)}` : '0'}
                          </span>
                        </div>
                        <div className="bg-black/30 p-2 rounded border border-gray-800 flex justify-between items-center">
                          <span className="text-gray-400">BREAK-EVEN MOVE REQUIRED:</span>
                          <span className="text-cyan-300 font-bold">±{g.totalBreakEvenMoveRequiredPct}% Underlying Move</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* Open Positions Table */}
          <PositionsTable
            openPositions={openPositions}
            quotes={quotes}
            onExitPosition={onExitPosition}
            onForceRemovePosition={onForceRemovePosition}
            handleSimulatePriceChange={handleSimulatePriceChange}
            handleSimulateTimePassage={handleSimulateTimePassage}
            onSelectPosition={setSelectedPosition}
          />

          {/* Today's Closed Trades Ledger */}
          <ClosedTradesTable
            todayTradesForBook={todayTradesForBook}
            totalGrossPnL={totalGrossPnL}
            totalCostsToday={totalCostsToday}
            totalRealizedPnL={totalRealizedPnL}
            totalSlippageToday={totalSlippageToday}
            totalCapitalInvestedToday={totalCapitalInvestedToday}
            showClosedToday={showClosedToday}
            setShowClosedToday={setShowClosedToday}
            bookFilter={bookFilter}
          />
        </div>
      )}

      {/* Content Tab 2: ORDER HISTORY */}
      {activeTab === 'ORDER_HISTORY' && (
        <OrderHistoryTable
          orders={orders}
          quotes={quotes}
        />
      )}

      {/* Read-only position detail modal (opened by clicking a trade row) */}
      <PositionDetailModal
        position={selectedPosition}
        onClose={() => setSelectedPosition(null)}
      />
    </div>
  );
};
