import React, { useMemo } from 'react';
import { InactivityWatchdog } from '../components/InactivityWatchdog.js';
import { QuickSelectRibbon } from '../components/QuickSelectRibbon.js';
import { ContractCatalog } from '../components/ContractCatalog.js';
import { LiveSignalsView } from '../components/LiveSignalsView.js';
import { LiveTradeSignal, ActivePosition, TradeableContract } from '../types.js';
import { getOrCreateSignalForSymbol, scanGoldenFunnelUniverse } from '../utils/quantEngine.js';
import { getDynamicTradeableContractsMemo } from '../data/contracts.js';

interface SniperHubScreenProps {
  liveSignals: LiveTradeSignal[];
  setLiveSignals: React.Dispatch<React.SetStateAction<LiveTradeSignal[]>>;
  positions: ActivePosition[];
  quotes: Record<string, any>;
  spotIndices: Record<string, number>;
  selectedContractSymbol: string;
  setSelectedContractSymbol: (sym: string) => void;
  scannerFilter: string;
  setScannerFilter: (filter: 'ALL' | 'ALPHA_PICK' | 'TOP_3' | 'TOP_12' | 'SPY' | 'QQQ' | 'STOCKS') => void;
  hubLayoutMode: 'SIDE_BY_SIDE' | 'TABS' | 'STACKED';
  setHubLayoutMode: (mode: 'SIDE_BY_SIDE' | 'TABS' | 'STACKED') => void;
  hubSubTab: 'UNIVERSE' | 'SIGNALS';
  setHubSubTab: (tab: 'UNIVERSE' | 'SIGNALS') => void;
  tradingMode: 'LIVE' | 'SHADOW';
  lastTradeTimestampMs?: number;
  isAiScanning: boolean;
  isFetchingQuotes: boolean;
  recentlyExitedSymbols: Record<string, { exitPrice: number; reason: string; exitedAt: string }>;
  triggerUserFeedback: (msg: string) => void;
  handleAiReadSignals: (symbol: string, cat?: string) => Promise<void>;
  handleFetchLiveQuotes: (silent?: boolean) => Promise<void>;
  handleExecuteSignal: (signal: LiveTradeSignal) => void;
  handleExecuteSignalShadow: (signal: LiveTradeSignal) => void;
  setSelectedModalSignal: (signal: LiveTradeSignal | null) => void;
  setIsTradeDetailsModalOpen: (open: boolean) => void;
  handleDiscardAndRefreshTrade: (signalId: string, symbol: string) => void;
  setActiveTab: (tab: any) => void;
}

export const SniperHubScreen: React.FC<SniperHubScreenProps> = ({
  liveSignals = [],
  setLiveSignals,
  positions = [],
  quotes = {},
  spotIndices = {},
  selectedContractSymbol,
  setSelectedContractSymbol,
  scannerFilter,
  setScannerFilter,
  hubLayoutMode,
  setHubLayoutMode,
  hubSubTab,
  setHubSubTab,
  tradingMode,
  lastTradeTimestampMs,
  isAiScanning,
  isFetchingQuotes,
  recentlyExitedSymbols = {},
  triggerUserFeedback,
  handleAiReadSignals,
  handleFetchLiveQuotes,
  handleExecuteSignal,
  handleExecuteSignalShadow,
  setSelectedModalSignal,
  setIsTradeDetailsModalOpen,
  handleDiscardAndRefreshTrade,
  setActiveTab,
}) => {
  const filteredSignals = useMemo(() => liveSignals.filter((sig) => {
    if (scannerFilter === 'ALPHA_PICK') return sig.funnelRank === 1;
    if (scannerFilter === 'TOP_3') return sig.funnelRank && sig.funnelRank <= 3;
    if (scannerFilter === 'TOP_12') return sig.funnelRank && sig.funnelRank <= 12;
    if (scannerFilter === 'SPY') return sig.symbol.includes('SPY') && !sig.symbol.includes('QQQ') && !sig.symbol.includes('DIA') && !sig.symbol.includes('IWM');
    if (scannerFilter === 'QQQ') return sig.symbol.includes('QQQ');
    if (scannerFilter === 'STOCKS') return sig.category === 'EQUITY_INTRADAY' || (!['SPY','QQQ','DIA','IWM'].some(etf => sig.symbol.includes(etf)));
    return true;
  }), [liveSignals, scannerFilter]);

  const contracts = useMemo(() => getDynamicTradeableContractsMemo(spotIndices), [spotIndices]);
  const openPositions = useMemo(() => positions.filter((p) => p.status === 'OPEN'), [positions]);
  const openPositionSymbols = useMemo(() => openPositions.map((p) => p.symbol), [openPositions]);
  const openPositionsUnrealizedPnL = useMemo(() => openPositions.reduce((acc, p) => acc + (p.unrealizedPnL || 0), 0), [openPositions]);

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* AutoTrader Inactivity Telemetry Watchdog & Gate Diagnostics */}
      <InactivityWatchdog
        signals={liveSignals}
        positions={positions}
        tradingMode={tradingMode}
        lastTradeTimestampMs={lastTradeTimestampMs}
        quotes={quotes}
        onTriggerFeedback={triggerUserFeedback}
      />

      {/* QUICK SELECT STRIKE RIBBON */}
      <QuickSelectRibbon
        currentSpotPrices={spotIndices}
        spotIndices={spotIndices}
        selectedContractSymbol={selectedContractSymbol}
        onSelectContract={(sym) => {
          setSelectedContractSymbol(sym);
          const dynamicSig = getOrCreateSignalForSymbol(sym, liveSignals);
          if (!liveSignals.some((s) => s.symbol.toUpperCase() === dynamicSig.symbol.toUpperCase())) {
            setLiveSignals((prev) => [dynamicSig, ...prev]);
          }
          triggerUserFeedback(`Selected ${sym} from Quick Strike Ribbon.`);
        }}
        onClearContractFilter={() => {
          setSelectedContractSymbol('');
          triggerUserFeedback('Reset to full market scanner view.');
        }}
        liveSignals={liveSignals}
        positions={positions}
        quotes={quotes}
        liveQuotes={quotes}
        onRefreshQuotes={() => handleFetchLiveQuotes(false)}
        isFetchingQuotes={isFetchingQuotes}
      />

      {/* Scanner & Layout Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0C101A] p-2.5 rounded-xl border border-gray-800">
        <div className="flex items-center space-x-1.5 overflow-x-auto no-scrollbar py-0.5">
          <span className="text-[11px] text-gray-400 font-bold uppercase mr-1">Scanner Filter:</span>
          
          <button
            onClick={() => setScannerFilter('ALL')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'ALL'
                ? 'bg-amber-500 text-black font-black shadow'
                : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}
          >
            All Setup Signals ({liveSignals.length})
          </button>

          <button
            onClick={() => setScannerFilter('ALPHA_PICK')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] font-black uppercase ${
              scannerFilter === 'ALPHA_PICK'
                ? 'bg-emerald-500 text-black font-black shadow ring-2 ring-emerald-300 animate-pulse'
                : 'bg-gray-800 text-emerald-300 hover:bg-gray-700 border border-emerald-500/30'
            }`}
          >
            <span>⭐ #1 ALPHA PICK ONLY</span>
          </button>

          <button
            onClick={() => setScannerFilter('TOP_3')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'TOP_3'
                ? 'bg-blue-600 text-white font-black shadow ring-1 ring-blue-300'
                : 'bg-gray-800 text-blue-300 hover:bg-gray-700'
            }`}
          >
            ⚡ TOP 3 STRONG (75%+ WIN · MODEL ESTIMATE, NOT VERIFIED WIN RATE)
          </button>

          <button
            onClick={() => setScannerFilter('TOP_12')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'TOP_12'
                ? 'bg-purple-600 text-white font-black shadow'
                : 'bg-gray-800 text-purple-300 hover:bg-gray-700'
            }`}
          >
            🎯 TOP 12 SHORTLIST
          </button>

          <button
            onClick={() => setScannerFilter('SPY')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'SPY'
                ? 'bg-amber-600 text-white font-black shadow'
                : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}
          >
            📊 SPY F&O
          </button>

          <button
            onClick={() => setScannerFilter('QQQ')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'QQQ'
                ? 'bg-amber-600 text-white font-black shadow'
                : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}
          >
            📈 QQQ F&O
          </button>

          <button
            onClick={() => setScannerFilter('STOCKS')}
            className={`px-2.5 py-1 rounded-md transition-all text-[11px] uppercase ${
              scannerFilter === 'STOCKS'
                ? 'bg-teal-600 text-white font-black shadow'
                : 'bg-gray-800 text-teal-300 hover:bg-gray-700'
            }`}
          >
            📈 HIGH-RVOL STOCKS
          </button>
        </div>
      </div>

      {/* Layout Mode Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0A0B0E] p-2 rounded-xl border border-gray-800">
        <div className="flex items-center space-x-1.5">
          <span className="text-[11px] text-gray-400 font-bold uppercase mr-1">Workspace Layout:</span>
          <button
            onClick={() => {
              setHubLayoutMode('SIDE_BY_SIDE');
              triggerUserFeedback('Switched to Side-by-Side Dual Deck Layout (Universe + Signals)');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase transition-all flex items-center space-x-1.5 ${
              hubLayoutMode === 'SIDE_BY_SIDE'
                ? 'bg-blue-600 text-white shadow-lg border border-blue-400/40 ring-1 ring-blue-400/30'
                : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
            }`}
          >
            <span>⬛ Side-by-Side (Split)</span>
          </button>

          <button
            onClick={() => {
              setHubLayoutMode('TABS');
              triggerUserFeedback('Switched to Sub-Tabs View');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase transition-all flex items-center space-x-1.5 ${
              hubLayoutMode === 'TABS'
                ? 'bg-purple-600 text-white shadow-lg border border-purple-400/40 ring-1 ring-purple-400/30'
                : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
            }`}
          >
            <span>📑 Sub-Tabs</span>
          </button>

          <button
            onClick={() => {
              setHubLayoutMode('STACKED');
              triggerUserFeedback('Switched to Stacked Vertical Layout');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase transition-all flex items-center space-x-1.5 ${
              hubLayoutMode === 'STACKED'
                ? 'bg-amber-600 text-white shadow-lg border border-amber-400/40 ring-1 ring-amber-400/30'
                : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
            }`}
          >
            <span>☰ Stacked (Full-Width)</span>
          </button>
        </div>
      </div>

      {/* SIDE BY SIDE LAYOUT */}
      {hubLayoutMode === 'SIDE_BY_SIDE' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 space-y-4">
            <ContractCatalog
              contracts={contracts}
              liveQuotes={quotes}
              spotIndices={spotIndices}
              positions={positions}
              liveSignals={liveSignals}
              onScanSignalsForContract={(symbol, cat) => handleAiReadSignals(symbol, cat)}
              isScanning={isAiScanning}
              selectedContractSymbol={selectedContractSymbol}
              onSelectContract={(sym) => {
                setSelectedContractSymbol(sym);
                const dynamicSig = getOrCreateSignalForSymbol(sym, liveSignals);
                if (!liveSignals.some((s) => s.symbol.toUpperCase() === dynamicSig.symbol.toUpperCase())) {
                  setLiveSignals((prev) => [dynamicSig, ...prev]);
                }
                triggerUserFeedback(`Selected ${sym} - Updated Live Quant Signals Desk`);
              }}
              onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
              isFetchingQuotes={isFetchingQuotes}
              onUserActionFeedback={triggerUserFeedback}
              isSideBySide={true}
            />
          </div>

          <div className="lg:col-span-7 space-y-4">
            <LiveSignalsView
              signals={filteredSignals}
              selectedContractSymbol={selectedContractSymbol}
              onClearContractFilter={() => {
                setSelectedContractSymbol('');
                triggerUserFeedback('Cleared contract filter; showing all market signals.');
              }}
              onExecuteSignalZerodha={handleExecuteSignal}
              onExecuteSignalShadow={handleExecuteSignalShadow}
              onOpenModalForSignal={(sig) => {
                setSelectedModalSignal(sig);
                setIsTradeDetailsModalOpen(true);
                triggerUserFeedback(`Opened Full Quant Math Modal for ${sig.symbol}`);
              }}
              onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
              isFetchingQuotes={isFetchingQuotes}
              onUserActionFeedback={triggerUserFeedback}
              openPositionSymbols={openPositionSymbols}
              recentlyExitedSymbols={recentlyExitedSymbols}
              onDiscardAndRefreshTrade={handleDiscardAndRefreshTrade}
              onViewPositionsTab={() => setActiveTab('POSITIONS_ORDERS')}
              isSideBySide={true}
              tradingMode={tradingMode}
              quotes={quotes}
              spotIndices={spotIndices}
            />
          </div>
        </div>
      )}

      {/* SUB-TABS LAYOUT */}
      {hubLayoutMode === 'TABS' && (
        <div className="space-y-4">
          <div className="flex space-x-2 border-b border-gray-800 pb-2">
            <button
              onClick={() => setHubSubTab('UNIVERSE')}
              className={`px-4 py-2 rounded-lg text-xs font-black uppercase transition-all ${
                hubSubTab === 'UNIVERSE'
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-gray-900 text-gray-400 hover:text-white'
              }`}
            >
              1. Universe Radar & Contracts
            </button>
            <button
              onClick={() => setHubSubTab('SIGNALS')}
              className={`px-4 py-2 rounded-lg text-xs font-black uppercase transition-all ${
                hubSubTab === 'SIGNALS'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'bg-gray-900 text-gray-400 hover:text-white'
              }`}
            >
              2. Live Quant Signals ({filteredSignals.length})
            </button>
          </div>

          {hubSubTab === 'UNIVERSE' && (
            <ContractCatalog
              contracts={contracts}
              liveQuotes={quotes}
              spotIndices={spotIndices}
              positions={positions}
              liveSignals={liveSignals}
              onScanSignalsForContract={(symbol, cat) => handleAiReadSignals(symbol, cat)}
              isScanning={isAiScanning}
              selectedContractSymbol={selectedContractSymbol}
              onSelectContract={(sym) => {
                setSelectedContractSymbol(sym);
                const dynamicSig = getOrCreateSignalForSymbol(sym, liveSignals);
                if (!liveSignals.some((s) => s.symbol.toUpperCase() === dynamicSig.symbol.toUpperCase())) {
                  setLiveSignals((prev) => [dynamicSig, ...prev]);
                }
                setHubSubTab('SIGNALS');
                triggerUserFeedback(`Selected ${sym} - Switched to Quant Signals`);
              }}
              onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
              isFetchingQuotes={isFetchingQuotes}
              onUserActionFeedback={triggerUserFeedback}
              isSideBySide={false}
            />
          )}

          {hubSubTab === 'SIGNALS' && (
            <LiveSignalsView
              signals={filteredSignals}
              selectedContractSymbol={selectedContractSymbol}
              onClearContractFilter={() => {
                setSelectedContractSymbol('');
                triggerUserFeedback('Cleared contract filter; showing all market signals.');
              }}
              onExecuteSignalZerodha={handleExecuteSignal}
              onExecuteSignalShadow={handleExecuteSignalShadow}
              onOpenModalForSignal={(sig) => {
                setSelectedModalSignal(sig);
                setIsTradeDetailsModalOpen(true);
                triggerUserFeedback(`Opened Full Quant Math Modal for ${sig.symbol}`);
              }}
              onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
              isFetchingQuotes={isFetchingQuotes}
              onUserActionFeedback={triggerUserFeedback}
              openPositionSymbols={openPositionSymbols}
              recentlyExitedSymbols={recentlyExitedSymbols}
              onDiscardAndRefreshTrade={handleDiscardAndRefreshTrade}
              onViewPositionsTab={() => setActiveTab('POSITIONS_ORDERS')}
              isSideBySide={false}
              tradingMode={tradingMode}
              quotes={quotes}
              spotIndices={spotIndices}
            />
          )}
        </div>
      )}

      {/* STACKED LAYOUT */}
      {hubLayoutMode === 'STACKED' && (
        <div className="space-y-5">
          <ContractCatalog
            contracts={contracts}
            liveQuotes={quotes}
            spotIndices={spotIndices}
            positions={positions}
            liveSignals={liveSignals}
            onScanSignalsForContract={(symbol, cat) => handleAiReadSignals(symbol, cat)}
            isScanning={isAiScanning}
            selectedContractSymbol={selectedContractSymbol}
            onSelectContract={(sym) => {
              setSelectedContractSymbol(sym);
              const dynamicSig = getOrCreateSignalForSymbol(sym, liveSignals);
              if (!liveSignals.some((s) => s.symbol.toUpperCase() === dynamicSig.symbol.toUpperCase())) {
                setLiveSignals((prev) => [dynamicSig, ...prev]);
              }
            }}
            onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
            isFetchingQuotes={isFetchingQuotes}
            onUserActionFeedback={triggerUserFeedback}
            isSideBySide={false}
          />

          <LiveSignalsView
            signals={filteredSignals}
            selectedContractSymbol={selectedContractSymbol}
            onClearContractFilter={() => {
              setSelectedContractSymbol('');
              triggerUserFeedback('Cleared contract filter; showing all market signals.');
            }}
            onExecuteSignalZerodha={handleExecuteSignal}
            onExecuteSignalShadow={handleExecuteSignalShadow}
            onOpenModalForSignal={(sig) => {
              setSelectedModalSignal(sig);
              setIsTradeDetailsModalOpen(true);
              triggerUserFeedback(`Opened Full Quant Math Modal for ${sig.symbol}`);
            }}
            onFetchLiveQuotes={() => handleFetchLiveQuotes(false)}
            isFetchingQuotes={isFetchingQuotes}
            onUserActionFeedback={triggerUserFeedback}
            openPositionSymbols={openPositionSymbols}
            recentlyExitedSymbols={recentlyExitedSymbols}
            onDiscardAndRefreshTrade={handleDiscardAndRefreshTrade}
            onViewPositionsTab={() => setActiveTab('POSITIONS_ORDERS')}
            isSideBySide={false}
            tradingMode={tradingMode}
            quotes={quotes}
            spotIndices={spotIndices}
          />
        </div>
      )}

      {/* Fast Navigation to Positions Strip */}
      {positions.some((p) => p.status === 'OPEN') && (
        <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-3.5 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
            <div>
              <span className="text-xs font-black text-white uppercase">
                {openPositions.length} Active Position(s) Running
              </span>
              <div className="text-[11px] font-mono font-bold flex items-center space-x-2">
                <span className="text-gray-400">Total Unrealized MTM:</span>
                <span className={openPositionsUnrealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {openPositionsUnrealizedPnL >= 0 ? '+' : ''}
                  ${openPositionsUnrealizedPnL.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => {
              setActiveTab('POSITIONS_ORDERS');
              triggerUserFeedback('Navigated to Active Positions & Order Book Desk');
            }}
            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-lg shadow uppercase tracking-wider flex items-center space-x-1.5 transition-all active:scale-95 cursor-pointer border border-emerald-400/40"
          >
            <span>Open Full Positions & Orders Tab →</span>
          </button>
        </div>
      )}
    </div>
  );
};
