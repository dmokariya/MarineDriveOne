import React, { useState, useEffect } from 'react';
import { LiveTradeSignal, AssetCategory } from '../types';
import {
  Zap, CheckCircle2, AlertCircle, RefreshCw, Clock,
  Sparkles, ShieldAlert, ShieldCheck
} from 'lucide-react';
import { DualStrangleStation } from './signals/DualStrangleStation';
import { SignalCardItem } from './signals/SignalCardItem';
import { SignalEvidenceSummary } from './SignalEvidenceSummary';

interface LiveSignalsViewProps {
  signals: LiveTradeSignal[];
  quotes?: Record<string, any>;
  spotIndices?: Record<string, number>;
  onExecuteSignalZerodha: (signal: LiveTradeSignal) => void;
  onExecuteSignalShadow?: (signal: LiveTradeSignal) => void;
  onFetchLiveQuotes?: () => void;
  isFetchingQuotes?: boolean;
  onUserActionFeedback?: (message: string) => void;
  openPositionSymbols?: string[];
  recentlyExitedSymbols?: Record<string, { exitPrice: number; reason: string; exitedAt: string }>;
  onViewPositionsTab?: () => void;
  selectedContractSymbol?: string;
  onClearContractFilter?: () => void;
  onOpenModalForSignal?: (signal: LiveTradeSignal) => void;
  onDiscardAndRefreshTrade?: (signalId: string, symbol: string) => void;
  isSideBySide?: boolean;
  tradingMode?: 'LIVE' | 'SHADOW';
}

export const LiveSignalsView: React.FC<LiveSignalsViewProps> = ({
  signals,
  quotes = {},
  spotIndices = {},
  onExecuteSignalZerodha,
  onExecuteSignalShadow,
  onFetchLiveQuotes,
  isFetchingQuotes,
  onUserActionFeedback,
  openPositionSymbols = [],
  recentlyExitedSymbols = {},
  onViewPositionsTab,
  selectedContractSymbol,
  onClearContractFilter,
  onOpenModalForSignal,
  onDiscardAndRefreshTrade,
  isSideBySide = false,
  tradingMode = 'SHADOW'
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | AssetCategory>('ALL');
  const [signalTab, setSignalTab] = useState<'ACTIONABLE' | 'MUST_TAKE' | 'EXPIRED' | 'HIGH_RISK_REJECTED'>('ACTIONABLE');

  // Spot Edit States per Signal
  const [editedQuantities, setEditedQuantities] = useState<Record<string, number>>({});
  const [editedOrderTypes, setEditedOrderTypes] = useState<Record<string, 'MARKET' | 'LIMIT'>>({});
  const [editedPrices, setEditedPrices] = useState<Record<string, number>>({});
  
  // Slippage Guard Config State
  const [slippageGuardEnabled, setSlippageGuardEnabled] = useState<boolean>(true);
  const [slippageBufferPct, setSlippageBufferPct] = useState<number>(0.5);

  // Collapsible Details Drawer State per Card
  const [expandedSignalIds, setExpandedSignalIds] = useState<Record<string, boolean>>({});

  // Option Trade Action Mode per Signal: 'BUY' (Long Option) vs 'SELL' (Short / Write Option)
  const [tradeActionModes, setTradeActionModes] = useState<Record<string, 'BUY' | 'SELL'>>({});
  
  // Dual Opposite Strangle / Straddle Station State
  const [showDualStrangleStation, setShowDualStrangleStation] = useState<boolean>(true);
  const [dualStrangleIndex, setDualStrangleIndex] = useState<'NIFTY' | 'BANKNIFTY'>('NIFTY');

  // Current time counter state to update countdowns smoothly every 1 second
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTimeMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const toggleCardExpansion = (id: string) => {
    setExpandedSignalIds((prev) => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const isSignalActive = (sig: LiveTradeSignal) => {
    const now = currentTimeMs;
    const generatedAtMs = sig.generatedAtMs || (now - 180000);
    const validDurationMs = (sig.validDurationMins || 15) * 60000;
    const expiresAtMs = sig.expiresAtMs || (generatedAtMs + validDurationMs);
    const isExpired = now >= expiresAtMs || sig.status === 'DISCARDED';
    return !isExpired && !sig.isBadTradeWarning;
  };

  const isSignalExpiredOrDiscarded = (sig: LiveTradeSignal) => {
    const now = currentTimeMs;
    const generatedAtMs = sig.generatedAtMs || (now - 180000);
    const validDurationMs = (sig.validDurationMins || 15) * 60000;
    const expiresAtMs = sig.expiresAtMs || (generatedAtMs + validDurationMs);
    return (now >= expiresAtMs || sig.status === 'DISCARDED') && !sig.isBadTradeWarning;
  };

  // Counts for the tabs
  const actionableCount = signals.filter(isSignalActive).length;
  const mustTakeCount = signals.filter((s) => isSignalActive(s) && s.isMustTakeTrade).length;
  const expiredCount = signals.filter(isSignalExpiredOrDiscarded).length;
  const rejectedCount = signals.filter((s) => s.isBadTradeWarning).length;

  // Filter signals: Apply category and signalTab filter
  const rawFiltered = signals.filter((sig) => {
    // 1. Category Filter
    if (selectedCategory !== 'ALL' && sig.category !== selectedCategory) {
      return false;
    }

    // 2. Tab Filter (Actionable vs Must Take vs Expired vs Rejected)
    if (signalTab === 'ACTIONABLE') {
      return isSignalActive(sig);
    }
    if (signalTab === 'MUST_TAKE') {
      return isSignalActive(sig) && sig.isMustTakeTrade;
    }
    if (signalTab === 'EXPIRED') {
      return isSignalExpiredOrDiscarded(sig);
    }
    if (signalTab === 'HIGH_RISK_REJECTED') {
      return sig.isBadTradeWarning;
    }
    return true;
  });

  const activeSelectedClean = selectedContractSymbol ? selectedContractSymbol.trim().toUpperCase() : '';

  const filteredSignals = [...rawFiltered].sort((a, b) => {
    if (!activeSelectedClean) return 0;
    const aMatch = a.symbol.toUpperCase() === activeSelectedClean || activeSelectedClean.includes(a.symbol.toUpperCase());
    const bMatch = b.symbol.toUpperCase() === activeSelectedClean || activeSelectedClean.includes(b.symbol.toUpperCase());
    if (aMatch && !bMatch) return -1;
    if (!aMatch && bMatch) return 1;
    return 0;
  });

  const getLotSize = (symbol: string) => {
    if (symbol.includes('BANKNIFTY')) return 15;
    if (symbol.includes('FINNIFTY')) return 40;
    if (symbol.includes('NIFTY')) return 65; // Updated official NIFTY lot size: 65
    return 1;
  };

  const handleTriggerFeedback = (msg: string) => {
    if (onUserActionFeedback) {
      onUserActionFeedback(msg);
    }
  };

  return (
    <div id="quant-signals-feed" className="bg-[#111827] border border-[#1F2937] p-4 md:p-5 rounded-sm space-y-4 font-mono text-xs text-[#D1D5DB]">
      <SignalEvidenceSummary signals={signals} />
      {/* View Header & Category Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2937] pb-3">
        <div className="flex items-center space-x-2">
          <Zap className="w-4 h-4 text-[#F59E0B]" />
          <h3 className="font-bold text-white text-sm uppercase tracking-wider">
            Quant Signals & Trade Timing Engine
          </h3>
          <span className="px-2 py-0.5 bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30 rounded text-[10px] font-bold animate-pulse">
            LIVE TIMED FEED
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Global Slippage Guard Setting */}
          <div className="flex items-center space-x-1.5 bg-[#0A0B0E] border border-blue-500/40 px-2.5 py-1 rounded text-[11px]">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-gray-400 font-bold">Slippage Guard:</span>
            <select
              value={slippageGuardEnabled ? slippageBufferPct : 0}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                if (val === 0) {
                  setSlippageGuardEnabled(false);
                  handleTriggerFeedback('Disabled Slippage Guard (Market orders will not be converted to limit)');
                } else {
                  setSlippageGuardEnabled(true);
                  setSlippageBufferPct(val);
                  handleTriggerFeedback(`Set Slippage Guard buffer to ${val}%`);
                }
              }}
              className="bg-[#111827] text-white font-bold rounded px-1.5 py-0.5 border border-gray-700 focus:outline-none text-[10.5px]"
            >
              <option value="0.25">0.25% Buffer</option>
              <option value="0.5">0.50% (Recommended)</option>
              <option value="1.0">1.00% Buffer</option>
              <option value="0">Off (Raw Market)</option>
            </select>
          </div>

          {onFetchLiveQuotes && (
            <button
              onClick={() => {
                handleTriggerFeedback('Requesting real-time quote refresh from Zerodha Kite API...');
                onFetchLiveQuotes();
              }}
              disabled={isFetchingQuotes}
              className="flex items-center space-x-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded text-[11px] border border-emerald-400/30 shadow transition-all"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingQuotes ? 'animate-spin' : ''}`} />
              <span>FETCH LIVE QUOTES</span>
            </button>
          )}

          {/* Filter Pills */}
          <div className="flex flex-wrap bg-[#0A0B0E] border border-[#1F2937] p-1 rounded font-mono text-[11px] gap-0.5">
            {(['ALL', 'NIFTY_FNO', 'BANKNIFTY_FNO', 'FINNIFTY_FNO', 'STOCK_FNO', 'EQUITY_INTRADAY'] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  setSelectedCategory(cat);
                  handleTriggerFeedback(`Filtered signals view by category: ${cat.replace('_', ' ')}`);
                }}
                className={`px-2 py-1 rounded transition-colors font-bold ${
                  selectedCategory === cat ? 'bg-[#3B82F6] text-white' : 'text-gray-300 hover:text-white'
                }`}
              >
                {cat === 'ALL'
                  ? 'ALL'
                  : cat === 'NIFTY_FNO'
                  ? 'NIFTY'
                  : cat === 'BANKNIFTY_FNO'
                  ? 'BANKNIFTY'
                  : cat === 'FINNIFTY_FNO'
                  ? 'FINNIFTY'
                  : cat === 'STOCK_FNO'
                  ? 'STOCK F&O'
                  : 'EQUITY'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Signal View Selection Bar: Actionable vs Must-Take vs Expired vs Rejected */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0A0B0E] p-2 rounded border border-[#1F2937]">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
          <button
            onClick={() => {
              setSignalTab('ACTIONABLE');
              handleTriggerFeedback('Switched to Actionable Approved Signals Feed');
            }}
            className={`px-3 py-1.5 rounded flex items-center space-x-1.5 transition-all ${
              signalTab === 'ACTIONABLE'
                ? 'bg-emerald-600 text-white shadow font-black border border-emerald-400/40'
                : 'text-gray-400 hover:text-white hover:bg-gray-800'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
            <span>ACTIONABLE SETUPS</span>
            <span className={`px-1.5 py-0.2 rounded text-[10px] ${signalTab === 'ACTIONABLE' ? 'bg-emerald-800 text-emerald-100' : 'bg-gray-800 text-gray-400'}`}>
              {actionableCount}
            </span>
          </button>

          <button
            onClick={() => {
              setSignalTab('MUST_TAKE');
              handleTriggerFeedback('Filtered by Qualified Institutional Setups (Confluence Score ≥ 75)');
            }}
            className={`px-3 py-1.5 rounded flex items-center space-x-1.5 transition-all ${
              signalTab === 'MUST_TAKE'
                ? 'bg-gradient-to-r from-amber-600 to-yellow-600 text-white shadow font-black border border-amber-300/60 ring-1 ring-amber-400/30'
                : 'text-gray-400 hover:text-white hover:bg-gray-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
            <span>QUALIFIED SETUPS (≥75)</span>
            <span className={`px-1.5 py-0.2 rounded text-[10px] ${signalTab === 'MUST_TAKE' ? 'bg-amber-800 text-amber-100' : 'bg-gray-800 text-gray-400'}`}>
              {mustTakeCount}
            </span>
          </button>

          {expiredCount > 0 && (
            <button
              onClick={() => {
                setSignalTab('EXPIRED');
                handleTriggerFeedback('Viewing Expired / Discarded Setups');
              }}
              className={`px-3 py-1.5 rounded flex items-center space-x-1.5 transition-all ${
                signalTab === 'EXPIRED'
                  ? 'bg-gray-700 text-white shadow font-black border border-gray-500'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-gray-400" />
              <span>EXPIRED / DISCARDED</span>
              <span className="px-1.5 py-0.2 rounded text-[10px] bg-gray-800 text-gray-300">
                {expiredCount}
              </span>
            </button>
          )}
        </div>

        {/* Dedicated Separate Button for Rejected / Bad Trades */}
        <button
          onClick={() => {
            const nextTab = signalTab === 'HIGH_RISK_REJECTED' ? 'ACTIONABLE' : 'HIGH_RISK_REJECTED';
            setSignalTab(nextTab);
            handleTriggerFeedback(
              nextTab === 'HIGH_RISK_REJECTED'
                ? 'Opened Rejected / High-Risk Trades archive'
                : 'Returned to Actionable Setups'
            );
          }}
          className={`px-3 py-1.5 rounded flex items-center space-x-1.5 transition-all text-xs font-bold ${
            signalTab === 'HIGH_RISK_REJECTED'
              ? 'bg-rose-700 text-white border-2 border-rose-400 shadow-lg font-black'
              : 'bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800/60'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          <span>⚠️ HIGH RISK / REJECTED TRADES</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] bg-rose-800 text-rose-100 font-black">
            {rejectedCount}
          </span>
        </button>
      </div>

      {/* Warning Banner when viewing the Rejected Trades Archive */}
      {signalTab === 'HIGH_RISK_REJECTED' && (
        <div className="bg-rose-950/80 border-2 border-rose-500/80 p-3 rounded text-rose-100 space-y-1.5 shadow-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
              <h4 className="font-black text-xs uppercase tracking-wider text-rose-200">
                ⚠️ QUANT FILTER ARCHIVE: REJECTED / LOW-PROBABILITY TRADES ({rejectedCount})
              </h4>
            </div>
            <button
              onClick={() => setSignalTab('ACTIONABLE')}
              className="text-[10px] bg-rose-900 hover:bg-rose-800 text-white px-2.5 py-1 rounded font-extrabold border border-rose-500 transition-colors"
            >
              ← BACK TO ACTIONABLE SETUPS
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-rose-200">
            These contracts failed our statistical edge criteria (Low Delta &lt; +0.35, high daily Theta decay &gt; 15%/day, negative Expected Value, or opposing market trend). They are <strong>strictly excluded</strong> from the default trade feed and <strong>will NEVER be executed by the Auto-Trader</strong>. Shown here for risk analysis only.
          </p>
        </div>
      )}

      {/* Selected Contract Focus Alert */}
      {selectedContractSymbol && (
        <div className="bg-blue-950/70 border border-blue-500/50 p-2.5 rounded flex items-center justify-between text-blue-200 text-xs">
          <div className="flex items-center space-x-2">
            <Zap className="w-4 h-4 text-blue-400 shrink-0" />
            <span>
              Focused on Contract: <strong className="text-white font-extrabold">{selectedContractSymbol}</strong>
            </span>
          </div>
          {onClearContractFilter && (
            <button
              onClick={() => {
                onClearContractFilter();
                handleTriggerFeedback('Cleared contract filter, displaying all available trade setups.');
              }}
              className="text-[10.5px] bg-blue-900/80 hover:bg-blue-800 text-blue-100 px-2 py-1 rounded border border-blue-400/40 font-bold transition-colors"
            >
              SHOW ALL SIGNALS
            </button>
          )}
        </div>
      )}

      {/* ⚡ DUAL OPPOSITE STRANGLE / STRADDLE BREAKOUT STATION */}
      {showDualStrangleStation && (
        <DualStrangleStation
          dualStrangleIndex={dualStrangleIndex}
          setDualStrangleIndex={setDualStrangleIndex}
          quotes={quotes}
          spotPrice={dualStrangleIndex === 'NIFTY'
            ? (spotIndices['NIFTY 50'] || spotIndices['NIFTY'])
            : (spotIndices['NIFTY BANK'] || spotIndices['BANKNIFTY'])}
          onExecuteSignalZerodha={onExecuteSignalZerodha}
          onExecuteSignalShadow={onExecuteSignalShadow}
          handleTriggerFeedback={handleTriggerFeedback}
        />
      )}

      {/* Grid of Quant Signals - Single Trade Stacked Layout with Scrollable Feed */}
      {filteredSignals.length === 0 ? (
        <div className="text-center py-10 bg-[#0A0B0E] border border-dashed border-[#1F2937] rounded p-6">
          <AlertCircle className="w-8 h-8 text-gray-500 mx-auto mb-2" />
          <p className="text-gray-400 text-sm">No signals matching filter. Click 'RE-SCAN' to generate fresh trade setups.</p>
        </div>
      ) : (
        <div className="space-y-4 max-w-5xl mx-auto">
          {filteredSignals.map((signal) => (
            <SignalCardItem
              key={signal.id}
              signal={signal}
              quotes={quotes}
              currentTimeMs={currentTimeMs}
              openPositionSymbols={openPositionSymbols}
              recentlyExitedSymbols={recentlyExitedSymbols}
              editedQuantities={editedQuantities}
              setEditedQuantities={setEditedQuantities}
              editedOrderTypes={editedOrderTypes}
              editedPrices={editedPrices}
              tradeActionModes={tradeActionModes}
              setTradeActionModes={setTradeActionModes}
              expandedSignalIds={expandedSignalIds}
              toggleCardExpansion={toggleCardExpansion}
              slippageGuardEnabled={slippageGuardEnabled}
              slippageBufferPct={slippageBufferPct}
              tradingMode={tradingMode}
              onExecuteSignalZerodha={onExecuteSignalZerodha}
              onExecuteSignalShadow={onExecuteSignalShadow}
              onViewPositionsTab={onViewPositionsTab}
              onOpenModalForSignal={onOpenModalForSignal}
              onDiscardAndRefreshTrade={onDiscardAndRefreshTrade}
              handleTriggerFeedback={handleTriggerFeedback}
              getLotSize={getLotSize}
            />
          ))}
        </div>
      )}
    </div>
  );
};
