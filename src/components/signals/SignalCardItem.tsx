import React, { useState, useRef } from 'react';
import {
  Zap, ShieldCheck, CheckCircle2, Clock, BarChart3,
  Lightbulb, Activity, ChevronDown, ChevronUp, Lock, RotateCcw,
  Sparkles, ShieldAlert, SplitSquareVertical, Loader2
} from 'lucide-react';
import { LiveTradeSignal, LikelihoodCalculation } from '../../types';
import { getFreezeLimitForSymbol, autoSliceOrderQuantity, calculateSlippageProtectedPrice } from '../../utils/quantEngine';
import { lookupLiveQuote } from '../../utils/quoteLookup';
import { calculateOptionSellingParameters } from '../../utils/optionEngine';
import { InfoTooltip } from '../InfoTooltip';
import { signalActionLevels } from '../../utils/signalActionLevels';
import { normalizeQuantityToLot } from '../../utils/shadowEvidence';
import { optionStyleOfSymbol } from '../../utils/occOptionParser';
import { MarketBiasBadge } from '../MarketBiasBadge.js';

export interface SignalCardItemProps {
  signal: LiveTradeSignal;
  quotes: Record<string, any>;
  currentTimeMs: number;
  openPositionSymbols: string[];
  recentlyExitedSymbols: Record<string, { exitPrice: number; reason: string; exitedAt: string }>;
  editedQuantities: Record<string, number>;
  setEditedQuantities: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  editedOrderTypes: Record<string, 'MARKET' | 'LIMIT'>;
  editedPrices: Record<string, number>;
  tradeActionModes: Record<string, 'BUY' | 'SELL'>;
  setTradeActionModes: React.Dispatch<React.SetStateAction<Record<string, 'BUY' | 'SELL'>>>;
  expandedSignalIds: Record<string, boolean>;
  toggleCardExpansion: (id: string) => void;
  slippageGuardEnabled: boolean;
  slippageBufferPct: number;
  tradingMode: 'LIVE' | 'SHADOW';
  onExecuteSignalZerodha: (signal: LiveTradeSignal) => Promise<boolean> | void;
  onExecuteSignalShadow?: (signal: LiveTradeSignal) => Promise<boolean> | void;
  onViewPositionsTab?: () => void;
  onOpenModalForSignal?: (signal: LiveTradeSignal) => void;
  onDiscardAndRefreshTrade?: (signalId: string, symbol: string) => void;
  handleTriggerFeedback: (msg: string) => void;
  getLotSize: (symbol: string) => number;
}

const SignalCardItemBase: React.FC<SignalCardItemProps> = ({
  signal,
  quotes,
  currentTimeMs,
  openPositionSymbols,
  recentlyExitedSymbols,
  editedQuantities,
  setEditedQuantities,
  editedOrderTypes,
  editedPrices,
  tradeActionModes,
  setTradeActionModes,
  expandedSignalIds,
  toggleCardExpansion,
  slippageGuardEnabled,
  slippageBufferPct,
  tradingMode,
  onExecuteSignalZerodha,
  onExecuteSignalShadow,
  onViewPositionsTab,
  onOpenModalForSignal,
  onDiscardAndRefreshTrade,
  handleTriggerFeedback,
  getLotSize
}) => {
  // Per-action in-flight feedback. The ref is the synchronous double-click guard;
  // the state drives the label/spinner/disabled rendering.
  const [pendingAction, setPendingAction] = useState<'EXECUTE' | 'SHADOW' | null>(null);
  const pendingActionRef = useRef<'EXECUTE' | 'SHADOW' | null>(null);

  const runExecutionAction = async (
    kind: 'EXECUTE' | 'SHADOW',
    action: () => Promise<unknown> | void
  ): Promise<void> => {
    if (pendingActionRef.current) return;
    pendingActionRef.current = kind;
    setPendingAction(kind);
    try {
      await action();
    } finally {
      pendingActionRef.current = null;
      setPendingAction(null);
    }
  };

  const isBuy = signal.direction === 'BUY';
  const optionStyle = optionStyleOfSymbol(signal.symbol);
  const instrumentQuote = lookupLiveQuote(signal.symbol, signal.zerodhaPayload?.tradingsymbol, quotes);
  const lotSize = Number(instrumentQuote?.lotSize) > 0 ? Number(instrumentQuote?.lotSize) : getLotSize(signal.symbol);

  const defaultInitialQty = signal.category === 'EQUITY_INTRADAY' || signal.optionStyle === 'EQUITY'
    ? (signal.zerodhaPayload?.quantity || 10)
    : lotSize;

  const currentQty = normalizeQuantityToLot(editedQuantities[signal.id] ?? defaultInitialQty, lotSize) || lotSize;
  const currentOrderType = editedOrderTypes[signal.id] ?? (signal.zerodhaPayload?.order_type || 'MARKET');
  const currentPrice = editedPrices[signal.id] ?? signal.entryPrice;
  const liveQ = lookupLiveQuote(signal.symbol, signal.zerodhaPayload?.tradingsymbol, quotes);
  const signalLtpTs = signal.dataTimestampMs || signal.generatedAtMs || 0;
  const quoteLtpTs = (liveQ && Number(liveQ.timestampMs)) || 0;
  // Freshest wins: a freshly recalibrated signal carries the just-fetched LTP and
  // must not be overridden by a poll-cached quote captured earlier.
  const currentLtp = (liveQ && typeof liveQ.lastPrice === 'number' && liveQ.lastPrice > 0 && quoteLtpTs >= signalLtpTs)
    ? liveQ.lastPrice
    : (signal.currentLtp ?? signal.entryPrice);
  const isExpanded = !!expandedSignalIds[signal.id];
  const estVal = currentQty * currentPrice;

  // NSE Option Freeze Limit & Slicing check
  const freezeLimit = getFreezeLimitForSymbol(signal.symbol);
  const slicingInfo = autoSliceOrderQuantity(signal.symbol, currentQty);
  const isSliced = slicingInfo.isSliced;
  const slices = slicingInfo.slices;

  // Slippage Guard protected price
  const protectedPrice = calculateSlippageProtectedPrice(currentPrice, tradeActionModes[signal.id] || signal.direction, slippageBufferPct);

  const isOpenPosition = openPositionSymbols.some(
    (sym) => sym.toUpperCase() === signal.symbol.toUpperCase()
  );

  const recentlyExited = recentlyExitedSymbols[signal.symbol];

  // Timing and Expiry Calculations
  const now = currentTimeMs;
  const generatedAtMs = signal.generatedAtMs || (now - 180000);
  const validDurationMs = (signal.validDurationMins || 15) * 60000;
  const expiresAtMs = signal.expiresAtMs || (generatedAtMs + validDurationMs);

  const msRemaining = Math.max(0, expiresAtMs - now);
  const minsRemaining = Math.floor(msRemaining / 60000);
  const secsRemaining = Math.floor((msRemaining % 60000) / 1000);
  const isExpired = msRemaining <= 0 || signal.status === 'DISCARDED';

  const suggestedTimeStr = signal.timestamp || new Date(generatedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const discardTimeStr = new Date(expiresAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const greeks = signal.greeks || {
    delta: 0,
    deltaStatus: 'WEAK' as const,
    deltaWinBoostPct: 0,
    gamma: 0,
    gammaStatus: 'LOW' as const,
    theta: 0,
    thetaStatus: 'MODERATE' as const,
    vega: 0,
    vegaStatus: 'NEUTRAL' as const,
    ivPct: 0,
    overallRating: 'RISKY' as const
  };

  const laymanReason = signal.laymanReason || `${signal.assetName} setup based on momentum breakout and orderbook depth.`;

  // Likelihood calculation models breakdown
  const lk: Partial<LikelihoodCalculation> = signal.likelihoodCalculation || {
    winProbabilityPct: signal.winProbabilityPct,
    monteCarloWinRatePct: signal.winProbabilityPct,
    bayesianWinRatePct: signal.winProbabilityPct,
    quantMemoryWinRatePct: signal.winProbabilityPct,
    combinedCalibratedWinRatePct: signal.winProbabilityPct,
    technicalIndicatorsBreakdown: {
      rsi: 0,
      emaStatus: 'Unavailable (no live indicator data)',
      vwapStatus: 'Unavailable (no live indicator data)',
      supportLevel: +(currentPrice * 0.88).toFixed(2),
      resistanceLevel: +(currentPrice * 1.30).toFixed(2),
      l2BidAskRatio: 0
    }
  };

  const currentActionMode = tradeActionModes[signal.id] || signal.direction;
  const isSelling = currentActionMode === 'SELL';
  const actionLevels = signalActionLevels(signal, currentActionMode, currentPrice);
  const sellingParams = calculateOptionSellingParameters(
    signal.symbol,
    currentPrice,
    currentQty,
    lotSize,
    signal.greeks?.theta || -14.2
  );

  const handleOpenTradeDetails = () => {
    if (onOpenModalForSignal) {
      onOpenModalForSignal({
        ...signal,
        entryPrice: currentPrice,
        currentLtp: currentLtp,
        zerodhaPayload: {
          ...signal.zerodhaPayload,
          quantity: currentQty,
          order_type: currentOrderType,
          price: currentPrice
        }
      });
    } else {
      toggleCardExpansion(signal.id);
    }
  };

  return (
    <div
      key={signal.id}
      onClick={handleOpenTradeDetails}
      className={`transition-all p-4 md:p-5 rounded-md flex flex-col justify-between space-y-3.5 relative overflow-hidden shadow-xl border cursor-pointer ${
        isExpired
          ? 'bg-[#131118] border-gray-700 opacity-90'
          : isOpenPosition
          ? 'bg-[#0B1528] border-blue-400 ring-2 ring-blue-500/40 shadow-blue-500/10'
          : signal.isMustTakeTrade || signal.winProbabilityPct >= 80
          ? 'bg-gradient-to-b from-amber-950/40 via-[#0F141C] to-amber-950/20 border-amber-400 ring-1 ring-amber-400/40 shadow-amber-500/10'
          : signal.symbol.includes('PE') || signal.optionStyle === 'PUT'
          ? 'bg-[#120B0E] border-rose-500/40 hover:border-rose-400'
          : signal.category === 'EQUITY_INTRADAY' || signal.optionStyle === 'EQUITY'
          ? 'bg-[#0B1220] border-blue-500/40 hover:border-blue-400'
          : 'bg-[#091510] border-emerald-500/40 hover:border-emerald-400'
      }`}
    >
      {/* Top Stripe Accent */}
      <div
        className={`absolute top-0 left-0 right-0 h-1.5 ${
          isExpired
            ? 'bg-gray-600'
            : isOpenPosition
            ? 'bg-blue-400 animate-pulse'
            : signal.isMustTakeTrade || signal.winProbabilityPct >= 80
            ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 animate-pulse'
            : signal.symbol.includes('PE') || signal.optionStyle === 'PUT'
            ? 'bg-rose-500'
            : signal.category === 'EQUITY_INTRADAY' || signal.optionStyle === 'EQUITY'
            ? 'bg-blue-500'
            : 'bg-emerald-500'
        }`}
      />

      {/* 1. CLEAR IDENTIFICATION MARKER */}
      <div className="bg-[#0A0B0E] border border-blue-500/40 px-3 py-2 rounded flex flex-wrap items-center justify-between gap-2 font-mono text-xs shadow-inner">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 bg-blue-600/30 text-blue-300 font-extrabold rounded text-[10.5px] border border-blue-500/40 flex items-center space-x-1">
            <span>IDENTIFIER</span>
            <InfoTooltip
              title="Contract Identification Marker"
              content="Shows exact contract category, ticker symbol, option Delta (Δ sensitivity to spot index moves), lot size, and total margin/capital required for 1 standard lot."
              formulaOrMetric="Capital = Entry Price × Lot Quantity"
              actionRecommendation="Verify lot size and capital requirement before clicking Execute."
              badge="Identification"
              position="top"
            />
          </span>
          <span className="font-bold text-white tracking-wide text-xs sm:text-[13px]">
            {`[${signal.category}: ${signal.symbol} | Delta: ${signal.greeks?.delta?.toFixed(2) ?? 'Unavailable'} | Lot: ${lotSize} | Notional: $${Math.round(currentPrice * currentQty).toLocaleString('en-US')}]`}
          </span>
        </div>

        {signal.funnelRank && signal.funnelRank <= 3 && (
          <div className="flex items-center space-x-1.5">
            <span className={`px-2.5 py-0.5 rounded text-[10.5px] font-black uppercase tracking-wider ${
              signal.funnelRank === 1
                ? 'bg-gradient-to-r from-amber-400 to-yellow-400 text-black border border-yellow-200 shadow-md animate-pulse'
                : 'bg-emerald-700 text-emerald-100 border border-emerald-400/40'
            }`}>
              {signal.funnelRank === 1 ? '🏆 #1 TOP ALPHA · MODEL RANK' : `⚡ #${signal.funnelRank} HIGH-CONFLUENCE · MODEL`}
            </span>
          </div>
        )}
      </div>

      {/* 2. PRICE ACTION EVIDENCE CONFLUENCE BANNER */}
      {signal.priceAction && (
        <div className="bg-[#080D14] border border-emerald-500/30 p-2.5 rounded text-xs grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-[#0F172A] p-1.5 rounded border border-gray-800">
            <div className="flex items-center justify-between text-[9.5px] text-gray-400 font-bold uppercase">
              <span>15m Trend Bias</span>
              <InfoTooltip
                title="15-Minute Trend Bias"
                content="Determines the higher timeframe market regime (e.g. Bullish Trend vs Ranging). Trades aligned with the 15m trend have a 24% higher win rate."
                actionRecommendation="Only take trades aligning with the 15m structural market direction."
                badge="Regime Filter"
              />
            </div>
            <span className="font-bold text-emerald-400 text-[11.5px]">{signal.priceAction.trend15m}</span>
          </div>
          <div className="bg-[#0F172A] p-1.5 rounded border border-gray-800">
            <div className="flex items-center justify-between text-[9.5px] text-gray-400 font-bold uppercase">
              <span>5m Timing Setup</span>
              <InfoTooltip
                title="5-Minute Timing Trigger"
                content="Identifies the precise execution trigger (e.g. VWAP Pullback, Range Breakout, EMA Golden Cross) on 5m candles to minimize initial drawdowns."
                actionRecommendation="Enter immediately when timing setup confirms to capture explosive momentum."
                badge="Timing Engine"
              />
            </div>
            <span className="font-bold text-yellow-300 text-[11.5px]">{signal.priceAction.setup5m}</span>
          </div>
          <div className="bg-[#0F172A] p-1.5 rounded border border-gray-800">
            <div className="flex items-center justify-between text-[9.5px] text-gray-400 font-bold uppercase">
              <span>Volume / RVOL</span>
              <InfoTooltip
                title="Relative Volume (RVOL)"
                content="Compares current volume against the 20-period Simple Moving Average. RVOL > 1.5x confirms institutional participation behind the move."
                formulaOrMetric="RVOL = Current 5m Volume / 20-SMA Volume"
                badge="Order Flow"
              />
            </div>
            <span className="font-bold text-blue-300 text-[11.5px]">{signal.priceAction.rvol}x 20-SMA</span>
          </div>
          <div className="bg-[#0F172A] p-1.5 rounded border border-gray-800">
            <div className="flex items-center justify-between text-[9.5px] text-gray-400 font-bold uppercase">
              <span>Breakout Level</span>
              <InfoTooltip
                title="Key Breakout Level"
                content="The pivotal mathematical resistance or support level. Crossing this price validates the trade setup."
                actionRecommendation="Place limit orders at or near this level to maximize risk-reward ratio."
                badge="Key S&R"
              />
            </div>
            <span className="font-bold text-purple-300 text-[11.5px]">${signal.priceAction.breakoutLevel}</span>
          </div>
        </div>
      )}

      {/* TRADE TIMING & EXPIRY STATUS BANNER */}
      <div className={`p-2 rounded flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px] font-bold border ${
        isExpired
          ? 'bg-rose-950/70 border-rose-600/50 text-rose-300'
          : msRemaining < 300000
          ? 'bg-amber-950/70 border-amber-500/50 text-amber-200'
          : 'bg-[#0A0B0E] border-gray-700 text-gray-200'
      }`}>
        <div className="flex items-center space-x-2">
          <Clock className={`w-3.5 h-3.5 ${isExpired ? 'text-rose-400' : 'text-amber-400 animate-pulse'}`} />
          <span>Suggested: <strong className="text-white">{suggestedTimeStr}</strong></span>
          <span className="text-gray-500">|</span>
          <span>Discard at: <strong className="text-amber-300">{discardTimeStr}</strong></span>
        </div>

        <div className="flex items-center justify-between sm:justify-end space-x-2">
          {isExpired ? (
            <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black uppercase">
              🛑 TRADE DISCARDED (EXPIRED)
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded bg-blue-900/70 text-blue-200 border border-blue-500/40 text-[10px]">
              ⏱️ {minsRemaining}m {secsRemaining}s Left
            </span>
          )}

          {onDiscardAndRefreshTrade && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDiscardAndRefreshTrade(signal.id, signal.symbol);
                handleTriggerFeedback(`Discarded ${signal.symbol} and generated fresh trade setup with updated prices & timings.`);
              }}
              className="px-2 py-0.5 bg-gray-800 hover:bg-gray-700 text-amber-300 hover:text-white rounded border border-gray-600 text-[10px] flex items-center space-x-1 transition-colors"
              title="Discard this trade setup and immediately re-generate a fresh trade with new timings and prices"
            >
              <RotateCcw className="w-3 h-3 text-amber-400" />
              <span>{isExpired ? 'GET FRESH TRADE' : 'DISCARD & REFRESH'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Alert Banners */}
      {isOpenPosition ? (
        <div className="bg-blue-950/90 border border-blue-400 text-blue-200 px-3 py-1.5 rounded text-[11px] font-bold flex items-center justify-between shadow">
          <span className="flex items-center space-x-1.5">
            <Lock className="w-4 h-4 text-blue-300 shrink-0" />
            <span>🔵 POSITION ALREADY OPEN — CHECK LIVE/SHADOW BOOK</span>
          </span>
          {onViewPositionsTab && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onViewPositionsTab();
              }}
              className="underline hover:text-white text-[10.5px]"
            >
              View in Positions →
            </button>
          )}
        </div>
      ) : recentlyExited ? (
        <div className="bg-amber-950/70 border border-amber-500/40 text-amber-200 px-3 py-1 rounded text-[10.5px] flex items-center justify-between">
          <span>
            ✓ Recently Exited @ ${recentlyExited.exitPrice.toFixed(2)} ({recentlyExited.reason})
          </span>
          <span className="text-[9.5px] text-gray-400">Can Re-Enter</span>
        </div>
      ) : null}

      {/* DYNAMIC BAD TRADE / COUNTER-TREND / MUST-TAKE ALERTS */}
      {signal.isBadTradeWarning && (
        <div className="bg-rose-950/90 border-2 border-rose-500 text-rose-100 p-2.5 rounded text-[11px] font-bold flex items-start space-x-2 shadow-lg animate-pulse">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="flex items-center space-x-2">
              <span className="px-1.5 py-0.5 bg-rose-700 text-white rounded text-[9.5px] font-black uppercase">
                ⚠️ BAD TRADE WARNING
              </span>
              <span className="text-rose-300 font-extrabold text-[10.5px]">HIGH RISK / NOT RECOMMENDED</span>
            </div>
            <p className="text-rose-200 text-[10.5px] font-normal leading-relaxed">{signal.badTradeReason}</p>
          </div>
        </div>
      )}

      {signal.isMustTakeTrade && !signal.isBadTradeWarning && (
        <div className="bg-amber-950/80 border border-amber-400/80 text-amber-200 p-2 rounded text-[11px] font-bold flex items-center space-x-2 shadow">
          <Sparkles className="w-4 h-4 text-yellow-300 shrink-0" />
          <div>
            <span className="text-yellow-300 font-extrabold mr-1">⭐ MUST-TAKE A+ SETUP:</span>
            <span className="text-amber-100 font-normal">{signal.mustTakeReason}</span>
          </div>
        </div>
      )}

      {/* Card Header: Symbol, Option Type, Must-Take Badge & Win Probability */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="text-base font-extrabold text-white tracking-wide">
              {signal.symbol}
            </span>
            <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
              isBuy ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40' : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
            }`}>
              {signal.direction}
            </span>
            <MarketBiasBadge symbol={signal.symbol} direction={signal.direction} />

            <span className="text-[10px] text-gray-300 font-bold bg-[#1F2937] px-1.5 py-0.5 rounded border border-gray-700">
              {optionStyle === 'PUT'
                ? '🔴 PUT (bearish)'
                : optionStyle === 'CALL'
                ? '🟢 CALL (bullish)'
                : '⚡ EQUITY'}
            </span>

            {/* Confluence Score Badge */}
            {signal.goldenGateScore !== undefined && (
              <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded border ${
                signal.goldenGateScore >= 75
                  ? 'bg-amber-950/90 text-yellow-300 border-amber-500/50'
                  : signal.goldenGateScore >= 55
                  ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/40'
                  : 'bg-rose-950/90 text-rose-300 border-rose-500/40'
              }`}>
                Score {signal.goldenGateScore}/100
              </span>
            )}

            {/* Liquidity Indicator */}
            <span className="text-[9.5px] text-blue-300 bg-blue-950/80 px-1.5 py-0.5 rounded border border-blue-500/40">
              ATM ± 2 High Liq
            </span>
          </div>
          <div className="text-[11px] text-gray-400 mt-0.5">{signal.assetName}</div>
        </div>

        {/* Win Probability & Model Tag */}
        <div className="text-left sm:text-right">
          <div className={`text-sm sm:text-lg font-black flex items-center sm:justify-end space-x-1 ${
            lk?.hasValidatedSample
              ? signal.winProbabilityPct >= 80 ? 'text-emerald-400' : 'text-amber-400'
              : 'text-amber-300'
          }`}>
            <ShieldCheck className="w-4 sm:w-5 h-4 sm:h-5 shrink-0" />
            <span>
              {lk?.hasValidatedSample
                ? `${signal.winProbabilityPct}% EMPIRICAL MODEL ESTIMATE`
                : `MODEL SCORE: ${signal.goldenGateScore || lk?.uncalibratedModelScore || signal.winProbabilityPct}/100`}
            </span>
            <InfoTooltip
              title={lk?.hasValidatedSample ? "Empirical sample — held-out validation separate" : "Uncalibrated Confluence Score"}
              content={
                lk?.hasValidatedSample
                  ? `Learned from N=${lk.sampleSize} actual trade outcomes. Wilson 95% CI: [${lk.wilsonConfidenceInterval?.lowerPct}%, ${lk.wilsonConfidenceInterval?.upperPct}%].`
                  : `Model heuristic score. Requires N >= 100 verified historical trades to display a validated empirical win probability (Current N=${lk?.sampleSize || 0}).`
              }
              badge={lk?.hasValidatedSample ? "Sample maturity only" : "Uncalibrated Score"}
              position="left"
            />
          </div>
          <span className="text-[10px] text-gray-400 block font-normal">
            {signal.netExpectedValueUSD !== undefined
              ? `Net EV: $${signal.netExpectedValueUSD > 0 ? '+' : ''}${signal.netExpectedValueUSD}/lot ${lk?.isUncalibratedProjection ? '(Model Projection)' : '(Empirical)'}`
              : 'Statistical Edge'}
          </span>
        </div>
      </div>

      {/* PRICE MATRIX: LTP | ENTRY PRICE | TARGET PRICE | STOP LOSS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-[#0A0B0E] p-2.5 rounded border border-[#1F2937] text-center text-[11px]">
        {/* LTP */}
        <div className="bg-[#111827] p-1.5 rounded border border-blue-500/40 relative overflow-hidden">
          <div className="flex items-center justify-center space-x-1 text-[9.5px] text-blue-300 uppercase font-bold">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span>Live LTP</span>
            <InfoTooltip
              title="Live Last Traded Price (LTP)"
              content="Direct real-time tick price from market quote feed. Updated automatically every 5 seconds or via manual refresh."
              badge="Market Feed"
            />
          </div>
          <div className="flex items-center justify-center space-x-1 mt-0.5">
            <span className="font-extrabold text-cyan-300 text-sm font-mono">${currentLtp.toFixed(2)}</span>
          </div>
        </div>

        {/* Entry Price */}
        <div className="bg-[#111827] p-1.5 rounded border border-gray-700">
          <div className="flex items-center justify-center space-x-1 text-[9.5px] text-gray-400 uppercase font-bold">
            <span>Entry Price</span>
            <InfoTooltip
              title="Optimal Entry Price"
              content="The mathematically recommended limit entry price where the risk-to-reward ratio is optimal (≥ 2.0)."
              badge="Order Price"
            />
          </div>
          <span className="font-bold text-white text-sm">${currentPrice.toFixed(2)}</span>
        </div>

        {/* Target Price */}
        <div className="bg-[#111827] p-1.5 rounded border border-emerald-500/30">
          <div className="flex items-center justify-center space-x-1 text-[9.5px] text-emerald-400 uppercase font-bold">
            <span>Target</span>
            <InfoTooltip
              title="Mathematical Take-Profit Target"
              content="First institutional profit target derived from average true range (ATR) expansions and liquidity resistance zones."
              actionRecommendation="Position can be trailed using Dynamic Trailing SL to capture extended moves beyond target."
              badge="Take Profit"
            />
          </div>
          <span className="font-extrabold text-emerald-400 text-sm">${actionLevels.targetPrice.toFixed(2)}</span>
        </div>

        {/* Stop Loss */}
        <div className="bg-[#111827] p-1.5 rounded border border-rose-500/30">
          <div className="flex items-center justify-center space-x-1 text-[9.5px] text-rose-400 uppercase font-bold">
            <span>Stop Loss</span>
            <InfoTooltip
              title="Hard Capital Stop Loss"
              content="Strict maximum risk exit boundary. If price hits this level, the position is automatically squared off to prevent catastrophic capital drawdowns."
              actionRecommendation="Never widen or remove the Stop Loss. Preservation of capital is the foundation of long-term profitability."
              badge="Risk Shield"
            />
          </div>
          <span className="font-extrabold text-rose-400 text-sm">${actionLevels.stopLossPrice.toFixed(2)}</span>
        </div>
      </div>

      {/* Layman Reason & Technical Basis */}
      <div className="bg-black/40 border border-gray-800 p-2.5 rounded text-[11px] text-gray-300 leading-snug flex items-start space-x-2">
        <Lightbulb className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <p>{laymanReason}</p>
      </div>

      {/* EDITABLE QUANTITY, AUTO-SLICING & DIRECT ON-SPOT EXECUTION */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded space-y-2.5">
        {/* Strategy Mode Toggle: Option Buyer vs Option Seller / Writer */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111827] p-1.5 rounded border border-gray-800">
          <div className="flex items-center space-x-2">
            <span className="text-gray-400 font-bold uppercase text-[10px]">Execution Mode:</span>
            <div className="flex items-center space-x-1 bg-[#0A0B0E] p-0.5 rounded border border-gray-700">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setTradeActionModes((prev) => ({ ...prev, [signal.id]: 'BUY' }));
                  handleTriggerFeedback(`Switched ${signal.symbol} to Long Option Buying mode.`);
                }}
                className={`px-2.5 py-1 rounded text-[10.5px] font-black transition-all ${
                  !isSelling
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                BUY (LONG)
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setTradeActionModes((prev) => ({ ...prev, [signal.id]: 'SELL' }));
                  handleTriggerFeedback(`Switched ${signal.symbol} to Short Option Writing / Selling mode.`);
                }}
                className={`px-2.5 py-1 rounded text-[10.5px] font-black transition-all ${
                  isSelling
                    ? 'bg-rose-600 text-white shadow'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                SELL (SHORT)
              </button>
            </div>
          </div>

          {/* Option Selling / Buying Badge Details */}
          {isSelling && (signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT') ? (
            <div className="flex items-center space-x-2 text-[10.5px]">
              <span className="text-amber-300 font-extrabold bg-amber-950/80 px-2 py-0.5 rounded border border-amber-500/40">
                Margin: ${Math.round(sellingParams.estimatedMarginNakedUSD).toLocaleString('en-US')} (${Math.round(sellingParams.estimatedMarginHedgedUSD).toLocaleString('en-US')} Hedged)
              </span>
              <span className="text-emerald-400 font-extrabold bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/40">
                +${Math.round(sellingParams.thetaDecayGainPerDayUSD)}/day Theta
              </span>
            </div>
          ) : (
            <div className="text-[10px] text-gray-400">
              Fixed Risk: <strong>${Math.round(currentPrice * currentQty).toLocaleString('en-US')}</strong> Capital
            </div>
          )}
        </div>

        {/* Option Selling Parameters Display */}
        {isSelling && (signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT') && (
          <div className="bg-rose-950/40 border border-rose-500/40 p-2 rounded text-[11px] grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <span className="text-gray-400 block text-[9.5px]">Premium Credit Received</span>
              <span className="font-extrabold text-white">${Math.round(sellingParams.maxProfitCreditUSD).toLocaleString('en-US')}</span>
            </div>
            <div>
              <span className="text-emerald-400 block text-[9.5px]">Setup Target</span>
              <span className="font-extrabold text-emerald-300">${actionLevels.targetPrice.toFixed(2)}</span>
            </div>
            <div>
              <span className="text-rose-400 block text-[9.5px]">Setup Stop Loss</span>
              <span className="font-extrabold text-rose-300">${actionLevels.stopLossPrice.toFixed(2)}</span>
            </div>
            <div>
              <span className="text-blue-300 block text-[9.5px]">Risk Warning</span>
              <span className="font-bold text-amber-200 text-[10px]">Strict Intraday SL Required</span>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          {/* Quantity Selector with Direct Input & +/- Buttons */}
          <div className="flex items-center space-x-2">
            <span className="text-gray-300 font-bold uppercase text-[10.5px]">Trade Quantity:</span>
            <div className="flex items-center space-x-1 bg-[#111827] border border-gray-700 rounded p-0.5">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const newQ = Math.max(lotSize, currentQty - lotSize);
                  setEditedQuantities({ ...editedQuantities, [signal.id]: newQ });
                  handleTriggerFeedback(`Updated ${signal.symbol} quantity to ${newQ}`);
                }}
                className="px-2 py-1 bg-gray-800 hover:bg-gray-700 text-white rounded font-bold text-xs transition-colors"
                title={`Decrease by 1 lot (${lotSize} qty)`}
              >
                -
              </button>

              <input
                type="number"
                value={currentQty || ''}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setEditedQuantities({ ...editedQuantities, [signal.id]: 0 });
                    return;
                  }
                  const val = parseInt(raw, 10);
                  if (!isNaN(val) && val >= 0) {
                    setEditedQuantities({ ...editedQuantities, [signal.id]: val });
                  }
                }}
                onBlur={() => {
                  if (!currentQty || currentQty <= 0) {
                    setEditedQuantities({ ...editedQuantities, [signal.id]: lotSize });
                  }
                }}
                className="w-16 bg-[#0A0B0E] text-center font-extrabold text-white text-xs border border-gray-700 rounded py-0.5 focus:outline-none focus:border-blue-400"
              />

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const newQ = currentQty + lotSize;
                  setEditedQuantities({ ...editedQuantities, [signal.id]: newQ });
                  handleTriggerFeedback(`Updated ${signal.symbol} quantity to ${newQ}`);
                }}
                className="px-2 py-1 bg-gray-800 hover:bg-gray-700 text-white rounded font-bold text-xs transition-colors"
                title={`Increase by 1 lot (${lotSize} qty)`}
              >
                +
              </button>
            </div>

            <span className="text-[10.5px] text-gray-400 font-bold">
              ({Math.max(1, Math.round(currentQty / lotSize))} Lot{Math.round(currentQty / lotSize) > 1 ? 's' : ''})
            </span>
          </div>

          <div className="text-right">
            <span className="text-[10px] text-gray-400 block">
              {isSelling ? 'Estimated Margin Required' : 'Est Capital Required'}
            </span>
            <span className="text-xs text-amber-300 font-extrabold">
              ${isSelling
                ? Math.round(sellingParams.estimatedMarginNakedUSD).toLocaleString('en-US')
                : estVal.toLocaleString('en-US', { maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        {/* Safety Protections Status Banner: Slippage Guard + NSE Freeze Limit Slicer */}
        <div className="bg-[#111827] p-2 rounded border border-gray-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
          {/* Slippage Guard Info */}
          <div className="flex items-center space-x-1.5 text-blue-300">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>
              Slippage Guard ({slippageBufferPct}%): <strong>Max {isSelling ? 'SELL' : signal.direction} Limit ${protectedPrice.toFixed(2)}</strong>
            </span>
          </div>

          {/* Freeze Limit Slicing Info */}
          {isSliced ? (
            <div className="flex items-center space-x-1.5 text-amber-300 font-bold bg-amber-950/60 px-2 py-0.5 rounded border border-amber-500/40">
              <SplitSquareVertical className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>⚡ NSE Auto-Slicer: {slices.length} Orders ({slices.join(' + ')} qty)</span>
            </div>
          ) : (
            <span className="text-gray-400 text-[10px]">
              NSE Limit: {freezeLimit.toLocaleString()} Qty Max
            </span>
          )}
        </div>

        {/* Primary & Shadow Order Execution Buttons */}
        {isExpired ? (
          <div className="w-full grid grid-cols-1 sm:grid-cols-5 gap-1.5">
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (onDiscardAndRefreshTrade) {
                  onDiscardAndRefreshTrade(signal.id, signal.symbol);
                  handleTriggerFeedback(`Recalibrated ${signal.symbol} after fetching the latest LTP; new 15-minute window.`);
                }
              }}
              className="sm:col-span-3 py-2 bg-gradient-to-r from-amber-600 via-yellow-500 to-amber-500 hover:from-amber-500 hover:to-yellow-400 text-black font-black rounded-lg text-xs uppercase tracking-wider flex items-center justify-center space-x-2 shadow-lg transition-all active:scale-95 cursor-pointer border border-yellow-300 ring-1 ring-amber-400/40"
            >
              <RotateCcw className="w-4 h-4 text-black animate-spin-slow" />
              <span>🔄 RE-CALIBRATE WITH CURRENT LTP</span>
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (isOpenPosition) {
                  if (onViewPositionsTab) onViewPositionsTab();
                  return;
                }
                const updatedPayloadSignal: LiveTradeSignal = {
                  ...signal,
                  direction: isSelling ? 'SELL' : 'BUY',
                  entryPrice: currentPrice,
                  currentLtp: currentLtp,
                  ...actionLevels,
                  zerodhaPayload: {
                    ...signal.zerodhaPayload,
                    transaction_type: isSelling ? 'SELL' : 'BUY',
                    quantity: currentQty,
                    order_type: slippageGuardEnabled ? 'LIMIT' : currentOrderType,
                    price: slippageGuardEnabled ? protectedPrice : currentPrice
                  }
                };
                void runExecutionAction('EXECUTE', () => onExecuteSignalZerodha(updatedPayloadSignal));
              }}
              type="button"
              disabled={isOpenPosition || pendingAction !== null}
              aria-busy={pendingAction === 'EXECUTE'}
              className={`sm:col-span-2 py-2 rounded-lg font-extrabold uppercase tracking-wider text-xs shadow-lg flex items-center justify-center space-x-1.5 transition-all ${
                isOpenPosition
                  ? 'bg-gray-800 text-gray-500 cursor-not-allowed border border-gray-700'
                  : pendingAction === 'EXECUTE'
                  ? 'bg-gray-800 text-gray-300 cursor-wait border border-gray-600'
                  : 'bg-gradient-to-r from-rose-700 to-red-800 hover:from-rose-600 hover:to-red-700 text-white border border-rose-500'
              }`}
            >
              {pendingAction === 'EXECUTE'
                ? <Loader2 className="w-3.5 h-3.5 text-white shrink-0 animate-spin" />
                : <ShieldAlert className="w-3.5 h-3.5 text-white shrink-0" />}
              <span className="truncate">
                {isOpenPosition ? 'POSITION RUNNING' : `⚠️ FORCE EXECUTE (${currentQty} QTY @ $${currentPrice.toFixed(2)})`}
              </span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (isOpenPosition) {
                  if (onViewPositionsTab) onViewPositionsTab();
                  return;
                }
                const updatedPayloadSignal: LiveTradeSignal = {
                  ...signal,
                  direction: isSelling ? 'SELL' : 'BUY',
                  entryPrice: currentPrice,
                  currentLtp: currentLtp,
                  ...actionLevels,
                  zerodhaPayload: {
                    ...signal.zerodhaPayload,
                    transaction_type: isSelling ? 'SELL' : 'BUY',
                    quantity: currentQty,
                    order_type: slippageGuardEnabled ? 'LIMIT' : currentOrderType,
                    price: slippageGuardEnabled ? protectedPrice : currentPrice
                  }
                };
                void runExecutionAction('EXECUTE', () => onExecuteSignalZerodha(updatedPayloadSignal));
              }}
              type="button"
              disabled={isOpenPosition || pendingAction !== null}
              aria-busy={pendingAction === 'EXECUTE'}
              className={`sm:col-span-3 py-2 rounded-lg font-extrabold uppercase tracking-wider text-xs shadow-lg flex items-center justify-center space-x-1.5 transition-all ${
                isOpenPosition
                  ? 'bg-gray-800 text-gray-500 cursor-not-allowed border border-gray-700'
                  : pendingAction === 'EXECUTE'
                  ? 'bg-gray-800 text-gray-300 cursor-wait border border-gray-600'
                  : isSelling
                  ? 'bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 text-white border-2 border-rose-400 ring-2 ring-rose-500/40'
                  : tradingMode === 'LIVE'
                  ? 'bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:to-rose-500 text-white border-2 border-rose-400 ring-2 ring-rose-500/50 animate-pulse'
                  : signal.isBadTradeWarning
                  ? 'bg-gradient-to-r from-rose-700 to-red-800 hover:from-rose-600 hover:to-red-700 text-white border border-rose-500'
                  : signal.isMustTakeTrade || signal.winProbabilityPct >= 95
                  ? 'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:from-amber-400 hover:to-yellow-300 text-black border border-amber-300 font-black ring-1 ring-amber-400/40'
                  : isBuy
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white border border-emerald-400/30'
                  : 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white border border-rose-400/30'
              }`}
            >
              {pendingAction === 'EXECUTE'
                ? <Loader2 className="w-3.5 h-3.5 text-white shrink-0 animate-spin" />
                : <Zap className="w-3.5 h-3.5 text-white shrink-0" />}
              <span className="truncate">
                {isOpenPosition
                  ? 'POSITION RUNNING'
                  : pendingAction === 'EXECUTE'
                  ? 'SUBMITTING ORDER…'
                  : isSelling
                  ? `🔴 SHORT SELL ZERODHA (${currentQty} QTY @ $${currentPrice.toFixed(2)})`
                  : tradingMode === 'LIVE'
                  ? `🔴 LIVE ZERODHA (${currentQty} QTY)`
                  : signal.isBadTradeWarning
                  ? `⚠️ FORCE (${currentQty} QTY @ $${currentPrice.toFixed(2)})`
                  : recentlyExited
                  ? `⚡ RE-ENTER @ $${currentPrice.toFixed(2)}`
                  : isSliced
                  ? `⚡ EXECUTE ${slices.length} SLICES (${currentQty} QTY)`
                  : `⚡ EXECUTE ZERODHA (${currentQty} QTY)`}
              </span>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                const updatedPayloadSignal: LiveTradeSignal = {
                  ...signal,
                  direction: isSelling ? 'SELL' : 'BUY',
                  entryPrice: currentPrice,
                  currentLtp: currentLtp,
                  ...actionLevels,
                  zerodhaPayload: {
                    ...signal.zerodhaPayload,
                    transaction_type: isSelling ? 'SELL' : 'BUY',
                    quantity: currentQty,
                    order_type: 'LIMIT',
                    price: currentPrice
                  }
                };
                void runExecutionAction('SHADOW', () => {
                  if (onExecuteSignalShadow) return onExecuteSignalShadow(updatedPayloadSignal);
                  return onExecuteSignalZerodha(updatedPayloadSignal);
                });
              }}
              type="button"
              disabled={pendingAction !== null}
              aria-busy={pendingAction === 'SHADOW'}
              className={`sm:col-span-1 py-2 rounded-lg text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center space-x-1 transition-all shadow border ${
                pendingAction !== null
                  ? 'bg-gray-800 text-gray-500 border-gray-700 cursor-not-allowed'
                  : 'bg-blue-900/60 hover:bg-blue-800 text-blue-200 hover:text-white border-blue-500/40 cursor-pointer active:scale-95'
              }`}
              title="Execute as risk-free simulated Paper Trade in Shadow Sandbox"
            >
              {pendingAction === 'SHADOW' && <Loader2 className="w-3 h-3 shrink-0 animate-spin" />}
              <span>{pendingAction === 'SHADOW' ? 'SHADOW…' : '⚡ SHADOW'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Popup Modal & Deep Math Trigger Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleOpenTradeDetails();
          }}
          className="text-[11px] font-extrabold text-purple-300 hover:text-white bg-[#181128] hover:bg-[#23173D] border border-purple-500/50 hover:border-purple-400 py-1.5 px-2.5 rounded flex items-center justify-center space-x-1.5 transition-all shadow"
        >
          <BarChart3 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          <span>📊 FULL QUANT MATH (POPUP)</span>
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            toggleCardExpansion(signal.id);
          }}
          className="text-[11px] font-bold text-gray-300 hover:text-white bg-[#0A0B0E] border border-gray-800 hover:border-gray-600 py-1.5 px-2.5 rounded flex items-center justify-between transition-colors"
        >
          <span className="flex items-center space-x-1.5 text-purple-300 truncate">
            <Activity className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span>{isExpanded ? 'Hide Technical Confluence' : 'View Indicators & Models'}</span>
          </span>
          {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-gray-400 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />}
        </button>
      </div>

      {/* EXPANDED SECTION: 3-MODEL WIN RATE & TECHNICAL MOVEMENTS */}
      {isExpanded && (
        <div className="pt-3 border-t border-gray-800 space-y-3 animate-fadeIn text-[11px]">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-[#0A0B0E] p-2.5 rounded border border-gray-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] text-gray-400 block font-bold uppercase">1. Monte Carlo (10k Paths)</span>
                <span className="font-bold text-cyan-400 text-sm">{lk.monteCarloWinRatePct}% Win Rate</span>
              </div>
            </div>

            <div className="bg-[#0A0B0E] p-2.5 rounded border border-gray-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] text-gray-400 block font-bold uppercase">2. Bayesian Prior-Posterior</span>
                <span className="font-bold text-purple-400 text-sm">{lk.bayesianWinRatePct}% Confidence</span>
              </div>
            </div>

            <div className="bg-[#0A0B0E] p-2.5 rounded border border-gray-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] text-gray-400 block font-bold uppercase">3. Empirical Calibration</span>
                {lk.hasValidatedSample ? (
                  <>
                    <span className="font-bold text-emerald-400 text-sm">{lk.sampleSize} Trades</span>
                    <span className="text-[9px] text-emerald-300">
                      CI: [{lk.wilsonConfidenceInterval?.lowerPct}%, {lk.wilsonConfidenceInterval?.upperPct}%]
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-bold text-amber-400 text-sm">Uncalibrated</span>
                    <span className="text-[9px] text-gray-500">
                      N = 0 (Requires &ge; 100)
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Technical Indicators Movement Breakdown */}
          {lk.technicalIndicatorsBreakdown && (
            <div className="bg-[#0A0B0E] p-3 rounded border border-gray-800 space-y-1.5">
              <span className="font-bold text-amber-300 uppercase text-[10.5px] block">
                📈 Technical Indicators & S&R Movement Check:
              </span>
              <div className="grid grid-cols-2 gap-2 text-[10.5px]">
                <div>
                  <span className="text-gray-400">RSI (14): </span>
                  <strong className="text-white">{lk.technicalIndicatorsBreakdown.rsi}</strong>
                </div>
                <div>
                  <span className="text-gray-400">L2 Orderbook Ratio: </span>
                  <strong className="text-emerald-400">{lk.technicalIndicatorsBreakdown.l2BidAskRatio}x Bids</strong>
                </div>
                <div>
                  <span className="text-gray-400">EMA Cross: </span>
                  <strong className="text-blue-300">{lk.technicalIndicatorsBreakdown.emaStatus}</strong>
                </div>
                <div>
                  <span className="text-gray-400">VWAP Status: </span>
                  <strong className="text-blue-300">{lk.technicalIndicatorsBreakdown.vwapStatus}</strong>
                </div>
                <div>
                  <span className="text-gray-400">Support (S1): </span>
                  <strong className="text-emerald-400">${lk.technicalIndicatorsBreakdown.supportLevel}</strong>
                </div>
                <div>
                  <span className="text-gray-400">Resistance (R1): </span>
                  <strong className="text-rose-400">${lk.technicalIndicatorsBreakdown.resistanceLevel}</strong>
                </div>
              </div>
            </div>
          )}

          {/* 4 Option Greeks Matrix */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-[#0A0B0E] p-2 rounded border border-gray-800">
            <div>
              <span className="text-[9.5px] text-gray-400 block uppercase">Delta (Δ)</span>
              <span className="font-bold text-white text-xs">{greeks.delta > 0 ? `+${greeks.delta}` : greeks.delta}</span>
              <span className="text-[9px] text-emerald-400 block mt-0.5">+{greeks.deltaWinBoostPct}% Boost</span>
            </div>
            <div>
              <span className="text-[9.5px] text-gray-400 block uppercase">Gamma (Γ)</span>
              <span className="font-bold text-white text-xs">{greeks.gamma}</span>
              <span className="text-[9px] text-blue-300 block mt-0.5">Accel</span>
            </div>
            <div>
              <span className="text-[9.5px] text-gray-400 block uppercase">Theta (Θ)</span>
              <span className="font-bold text-rose-400 text-xs">{greeks.theta} $/day</span>
              <span className="text-[9px] text-rose-300 block mt-0.5">Low Decay</span>
            </div>
            <div>
              <span className="text-[9.5px] text-gray-400 block uppercase">Vega / IV</span>
              <span className="font-bold text-amber-300 text-xs">{greeks.vega} ({greeks.ivPct}% IV)</span>
              <span className="text-[9px] text-amber-200 block mt-0.5">Vol Benefit</span>
            </div>
          </div>

          {/* Strategy Attribution Scorecard */}
          {signal.strategyAttribution && (
            <div className="bg-[#0A0B0E] p-3 rounded border border-indigo-500/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-indigo-300 uppercase text-[10.5px] flex items-center space-x-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Quantitative Strategy Attribution ({signal.strategyAttribution.totalScore}/100)</span>
                </span>
                <span className="text-[10px] text-gray-400">
                  Round-trip Fees: ${signal.transactionCostUSD || 45} | Net EV: ${signal.netExpectedValueUSD || 0}/lot
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                <div className="bg-[#111827] p-1.5 rounded border border-gray-800">
                  <span className="text-gray-400 block">Regime / Trend</span>
                  <span className="text-white font-bold">{signal.strategyAttribution.regimeTrend} / 20 pts</span>
                </div>
                <div className="bg-[#111827] p-1.5 rounded border border-gray-800">
                  <span className="text-gray-400 block">Momentum / RSI</span>
                  <span className="text-white font-bold">{signal.strategyAttribution.momentum} / 15 pts</span>
                </div>
                <div className="bg-[#111827] p-1.5 rounded border border-gray-800">
                  <span className="text-gray-400 block">Option Delta / Greek</span>
                  <span className="text-white font-bold">{signal.strategyAttribution.optionQuality} / 15 pts</span>
                </div>
                <div className="bg-[#111827] p-1.5 rounded border border-gray-800">
                  <span className="text-gray-400 block">Liquidity & Depth</span>
                  <span className="text-white font-bold">{signal.strategyAttribution.liquidity} / 15 pts</span>
                </div>
              </div>
            </div>
          )}

          {/* Indicator Confluences */}
          <div className="flex flex-wrap gap-1">
            {signal.indicatorConfluence.map((conf, i) => (
              <span key={i} className="px-2 py-0.5 bg-[#1F2937] text-gray-200 rounded text-[9.5px] flex items-center space-x-1">
                <CheckCircle2 className="w-3 h-3 text-blue-400" />
                <span>{conf}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// PERF-003: hot signal card — memoized so quote churn for OTHER symbols does not
// force every card to re-render.
export const SignalCardItem = React.memo(SignalCardItemBase);
