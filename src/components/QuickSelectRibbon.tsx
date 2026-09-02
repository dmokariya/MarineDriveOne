import React, { useState, useEffect, useMemo } from 'react';
import { Zap, ChevronRight, Layers, TrendingUp, RefreshCw, AlertTriangle, CheckCircle2, ShieldAlert, Sparkles, BarChart2, Radio } from 'lucide-react';
import { LiveTradeSignal, ActivePosition } from '../types';
import { calculateDynamicAtmStrike } from '../utils/optionEngine';
import { TOP_LIQUID_EQUITIES } from '../data/contracts';
import { buildLiveRibbonItems, liveIndexQuote, freshMarketQuote, RibbonExpiryFilter } from '../utils/liveMarketPresentation';
import { lookupLiveQuote } from '../utils/quoteLookup';
import { ContractSparkline } from './ContractSparkline';

interface QuickSelectRibbonProps {
  selectedContractSymbol: string;
  onSelectContract: (symbol: string) => void;
  onTriggerFeedback?: (message: string) => void;
  onClearContractFilter?: () => void;
  liveQuotes?: Record<string, any>;
  quotes?: Record<string, any>;
  spotIndices?: Record<string, number>;
  currentSpotPrices?: Record<string, number>;
  liveSignals?: LiveTradeSignal[];
  positions?: ActivePosition[];
  isConnected?: boolean;
  onRefreshQuotes?: () => void;
  isFetchingQuotes?: boolean;
}

export const QuickSelectRibbon: React.FC<QuickSelectRibbonProps> = ({
  selectedContractSymbol,
  onSelectContract,
  onTriggerFeedback,
  onClearContractFilter,
  liveQuotes,
  quotes,
  spotIndices,
  currentSpotPrices,
  liveSignals = [],
  positions = [],
  isConnected = false,
  onRefreshQuotes,
  isFetchingQuotes = false
}) => {
  const [activeTab, setActiveTab] = useState<'NIFTY' | 'BANKNIFTY' | 'EQUITIES'>('NIFTY');
  const [expiryFilter, setExpiryFilter] = useState<RibbonExpiryFilter>('NEAR_WEEK');

  const effectiveQuotes = useMemo(() => {
    return { ...(quotes || {}), ...(liveQuotes || {}) };
  }, [quotes, liveQuotes]);

  const effectiveSpots = useMemo(() => {
    return { ...(currentSpotPrices || {}), ...(spotIndices || {}) };
  }, [currentSpotPrices, spotIndices]);

  const liveNiftyQuote = liveIndexQuote(effectiveQuotes, 'NIFTY');
  const liveBankNiftyQuote = liveIndexQuote(effectiveQuotes, 'BANKNIFTY');

  const niftySpot = liveNiftyQuote?.lastPrice || 0;
  const bankNiftySpot = liveBankNiftyQuote?.lastPrice || 0;

  const hasLiveNiftySpot = !!liveNiftyQuote;
  const hasLiveBankNiftySpot = !!liveBankNiftyQuote;

  // Track last centered anchor spot to detect > 0.3% spot moves
  const [lastCenteredNiftySpot, setLastCenteredNiftySpot] = useState<number>(niftySpot);
  const [lastCenteredBankNiftySpot, setLastCenteredBankNiftySpot] = useState<number>(bankNiftySpot);
  const [recenteredBanner, setRecenteredBanner] = useState<string | null>(null);

  // Auto-refresh / recenter ATM ladder when spot moves > 0.3%
  useEffect(() => {
    if (lastCenteredNiftySpot > 0) {
      const movePct = Math.abs(niftySpot - lastCenteredNiftySpot) / lastCenteredNiftySpot;
      if (movePct >= 0.003) {
        setLastCenteredNiftySpot(niftySpot);
        const atm = calculateDynamicAtmStrike('NIFTY', niftySpot).atmStrike;
        setRecenteredBanner(`NIFTY moved ${(movePct * 100).toFixed(2)}% → ATM Auto-Centered to ${atm}`);
        setTimeout(() => setRecenteredBanner(null), 4000);
      }
    }
  }, [niftySpot, lastCenteredNiftySpot]);

  useEffect(() => {
    if (lastCenteredBankNiftySpot > 0) {
      const movePct = Math.abs(bankNiftySpot - lastCenteredBankNiftySpot) / lastCenteredBankNiftySpot;
      if (movePct >= 0.003) {
        setLastCenteredBankNiftySpot(bankNiftySpot);
        const atm = calculateDynamicAtmStrike('BANKNIFTY', bankNiftySpot).atmStrike;
        setRecenteredBanner(`BANKNIFTY moved ${(movePct * 100).toFixed(2)}% → ATM Auto-Centered to ${atm}`);
        setTimeout(() => setRecenteredBanner(null), 4000);
      }
    }
  }, [bankNiftySpot, lastCenteredBankNiftySpot]);
  const niftyItems = buildLiveRibbonItems('NIFTY', niftySpot, effectiveQuotes, liveSignals, expiryFilter);
  const bankNiftyItems = buildLiveRibbonItems('BANKNIFTY', bankNiftySpot, effectiveQuotes, liveSignals, expiryFilter);

  // Equities list
  const equityItems = useMemo(() => {
    return TOP_LIQUID_EQUITIES.map((eq) => {
      const sym = eq.symbol;
      const quote = lookupLiveQuote(sym, sym, effectiveQuotes);
      const signal = liveSignals.find((s) => s.symbol.toUpperCase() === sym.toUpperCase());
      const ltp = Number(quote?.lastPrice) > 0 ? Number(quote.lastPrice) : 0;
      const oi = quote?.oi || 0;
      const depth = quote?.depth;
      const totalBuyQty = depth?.buy?.reduce((acc: number, d: any) => acc + (d.quantity || 0), 0) || 0;
      const totalSellQty = depth?.sell?.reduce((acc: number, d: any) => acc + (d.quantity || 0), 0) || 0;

      return {
        sym,
        label: eq.symbol,
        type: 'EQ' as const,
        moneyness: 'EQUITY',
        ltp,
        changePct: quote?.changePct ?? 0,
        oi,
        totalBuyQty,
        totalSellQty,
        hasLiveQuote: freshMarketQuote(quote),
        signal,
        isMustTake: signal?.isMustTakeTrade,
        isAvoid: signal?.isBadTradeWarning,
        confluenceScore: signal?.goldenGateScore ?? 0,
        delta: 1.0
      };
    });
  }, [effectiveQuotes, liveSignals]);

  const displayedItems = activeTab === 'NIFTY' ? niftyItems : activeTab === 'BANKNIFTY' ? bankNiftyItems : equityItems;

  return (
    <div className="bg-[#0D1117] border border-amber-500/40 p-2.5 rounded-lg shadow-xl font-mono text-xs space-y-2">
      {displayedItems.length === 0 && <p role="status">Waiting for fresh quotes with official instrument-master strike/expiry metadata. Refresh quotes; no demo contracts substituted.</p>}
      {/* Ribbon Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <div className="flex items-center space-x-2 flex-wrap gap-y-1">
          <span className="font-bold text-amber-300 uppercase tracking-wider flex items-center space-x-1.5 text-[11px]">
            <Zap className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
            <span>DYNAMIC STRIKE & ASSET SELECTOR</span>
          </span>
          <span className="bg-amber-400 text-black px-1.5 py-0.5 rounded text-[9px] font-extrabold flex items-center space-x-1">
            <Radio className="w-2.5 h-2.5 animate-ping" />
            <span>AUTO-CENTERED ATM</span>
          </span>
          {recenteredBanner && (
            <span className="bg-blue-500/20 text-blue-300 border border-blue-400/40 px-2 py-0.5 rounded text-[9px] animate-pulse">
              {recenteredBanner}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeTab !== 'EQUITIES' && (
            <div className="flex bg-[#161B22] p-0.5 rounded border border-gray-700 text-[10px]">
              <button
                onClick={() => setExpiryFilter('NEAR_WEEK')}
                className={`px-2 py-0.5 rounded font-bold transition-all ${
                  expiryFilter === 'NEAR_WEEK' ? 'bg-blue-600 text-white shadow' : 'text-gray-400 hover:text-white'
                }`}
              >
                WEEKLY
              </button>
              <button
                onClick={() => setExpiryFilter('MONTHLY')}
                className={`px-2 py-0.5 rounded font-bold transition-all ${
                  expiryFilter === 'MONTHLY' ? 'bg-blue-600 text-white shadow' : 'text-gray-400 hover:text-white'
                }`}
              >
                MONTHLY
              </button>
              <button
                onClick={() => setExpiryFilter('ALL')}
                className={`px-2 py-0.5 rounded font-bold transition-all ${
                  expiryFilter === 'ALL' ? 'bg-blue-600 text-white shadow' : 'text-gray-400 hover:text-white'
                }`}
              >
                ALL
              </button>
            </div>
          )}

          <div className="flex bg-[#161B22] p-0.5 rounded border border-gray-700 text-[10px]">
            <button
              onClick={() => setActiveTab('NIFTY')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                activeTab === 'NIFTY' ? 'bg-amber-500 text-black shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              NIFTY {hasLiveNiftySpot ? `₹${niftySpot.toFixed(0)} · LIVE` : '· quote unavailable/stale'}
            </button>
            <button
              onClick={() => setActiveTab('BANKNIFTY')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                activeTab === 'BANKNIFTY' ? 'bg-amber-500 text-black shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              BANKNIFTY {hasLiveBankNiftySpot ? `₹${bankNiftySpot.toFixed(0)} · LIVE` : '· quote unavailable/stale'}
            </button>
            <button
              onClick={() => setActiveTab('EQUITIES')}
              className={`px-2 py-1 rounded font-bold transition-all ${
                activeTab === 'EQUITIES' ? 'bg-amber-500 text-black shadow' : 'text-gray-400 hover:text-white'
              }`}
            >
              TOP EQUITIES
            </button>
          </div>

          {onRefreshQuotes && (
            <button
              onClick={onRefreshQuotes}
              disabled={isFetchingQuotes}
              title="Pull fresh live quotes"
              className="p-1 rounded bg-[#161B22] hover:bg-[#1F2937] text-gray-300 border border-gray-700 transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingQuotes ? 'animate-spin text-amber-400' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Horizontal Scrollable Strike Tiles */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-1 scrollbar-thin scrollbar-thumb-amber-500/30">
        {displayedItems.map((item) => {
          const isSelected = selectedContractSymbol.toUpperCase() === item.sym.toUpperCase();
          const isMustTake = item.isMustTake;
          const isAvoid = item.isAvoid;
          const hasQuote = item.hasLiveQuote;
          const score = item.confluenceScore;

          return (
            <button
              key={item.sym}
              onClick={() => {
                onSelectContract(item.sym);
                if (onTriggerFeedback) {
                  onTriggerFeedback(`Selected: ${item.sym} (${hasQuote ? `LTP: ₹${item.ltp.toFixed(2)}` : 'Quote pending'})`);
                }
              }}
              title={`${item.sym} | GoldenGate Evidence Score: ${score}/100 | ${hasQuote ? `LTP: ₹${item.ltp.toFixed(2)}` : 'Quote pending'}`}
              className={`shrink-0 px-3 py-2 rounded text-[11px] font-mono border transition-all flex flex-col items-start min-w-[145px] text-left relative group ${
                isSelected
                  ? 'bg-blue-600 text-white border-blue-400 ring-2 ring-blue-400/60 shadow-lg scale-105 z-10'
                  : isMustTake
                  ? 'bg-emerald-950/80 text-emerald-200 border-emerald-400 shadow-md hover:bg-emerald-900/80'
                  : isAvoid
                  ? 'bg-[#161B22] text-gray-400 border-gray-800 hover:border-gray-700 opacity-80'
                  : item.type === 'PE'
                  ? 'bg-rose-950/40 text-rose-300 border-rose-500/40 hover:bg-rose-900/60'
                  : item.type === 'CE'
                  ? 'bg-emerald-950/40 text-emerald-300 border-emerald-500/40 hover:bg-emerald-900/60'
                  : 'bg-blue-950/40 text-blue-300 border-blue-500/40 hover:bg-blue-900/60'
              }`}
            >
              {/* Top Row: Strike / Label & Score Badge */}
              <div className="flex items-center justify-between w-full">
                <span className="font-bold truncate max-w-[90px]">{item.label}</span>
                
                {/* Evidence Score Badge */}
                <span
                  className={`text-[9px] px-1 py-0.5 rounded font-extrabold flex items-center space-x-0.5 ${
                    score >= 75
                      ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-400/50'
                      : score >= 50
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : 'bg-gray-800 text-gray-400'
                  }`}
                >
                  <Sparkles className="w-2.5 h-2.5 mr-0.5" />
                  <span>{score > 0 ? `${score}` : '--'}</span>
                </span>
              </div>

              {/* Middle Row: LTP / Quote Pending State */}
              <div className="flex items-center justify-between w-full mt-1 text-[10px]">
                <span className={isSelected ? 'text-white font-bold' : hasQuote ? 'text-gray-200 font-semibold' : 'text-amber-400/90 italic font-medium'}>
                  {hasQuote ? `₹${item.ltp.toFixed(2)}` : 'Quote pending'}
                </span>
                {item.delta !== undefined && (
                  <span className={`text-[9px] ${isSelected ? 'text-blue-200' : 'text-gray-400'}`}>
                    Δ {item.delta > 0 ? '+' : ''}{item.delta.toFixed(2)}
                  </span>
                )}
              </div>

              {/* Micro Sparkline Preview */}
              <div className="w-full my-1 flex justify-center opacity-85 hover:opacity-100 transition-opacity">
                <ContractSparkline
                  symbol={item.sym}
                  currentLtp={item.ltp}
                  positions={positions}
                  liveSignals={liveSignals}
                  width={130}
                  height={24}
                  showTooltip={false}
                />
              </div>

              {/* Bottom Row: Depth / OI Indicator or Tags */}
              <div className="flex items-center justify-between w-full mt-1 text-[9px] text-gray-400">
                {item.oi > 0 ? (
                  <span className="text-cyan-300 font-semibold">
                    OI: {(item.oi / 100000).toFixed(1)}L
                  </span>
                ) : item.totalBuyQty > 0 || item.totalSellQty > 0 ? (
                  <span className="text-purple-300">
                    D: {(item.totalBuyQty / 1000).toFixed(0)}k/{(item.totalSellQty / 1000).toFixed(0)}k
                  </span>
                ) : (
                  <span className="text-[8px] uppercase tracking-tight text-gray-400">
                    {item.moneyness}
                  </span>
                )}

                {isMustTake && (
                  <span className="text-[8px] bg-emerald-500 text-black px-1 rounded font-extrabold uppercase">
                    MUST TAKE
                  </span>
                )}
                {isAvoid && !isMustTake && (
                  <span className="text-[8px] bg-amber-500/20 text-amber-400 border border-amber-500/30 px-0.5 rounded">
                    AVOID
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
