import React, { useState, useRef } from 'react';
import { ActivePosition } from '../../types';
import { lookupLiveQuote, calculateDynamicShadowMetrics } from '../../utils/quoteLookup';
import { deriveActivePositionBadges, TradeBadges } from './TradeBadges';
import { MarketBiasBadge } from '../MarketBiasBadge.js';
import { TrendingUp, TrendingDown, ArrowRightLeft, XCircle, AlertCircle, Timer, Loader2 } from 'lucide-react';

interface PositionsTableProps {
  openPositions: ActivePosition[];
  quotes: Record<string, any>;
  onExitPosition: (position: ActivePosition, customReason?: string) => Promise<unknown> | void;
  onForceRemovePosition?: (position: ActivePosition) => void;
  handleSimulatePriceChange: (pos: ActivePosition, pctChange: number) => void;
  handleSimulateTimePassage: (pos: ActivePosition, minsToAdd: number) => void;
  onSelectPosition?: (position: ActivePosition) => void;
}

const PositionsTableBase: React.FC<PositionsTableProps> = ({
  openPositions,
  quotes,
  onExitPosition,
  onForceRemovePosition,
  handleSimulatePriceChange,
  handleSimulateTimePassage,
  onSelectPosition
}) => {
  // Tracks which row's square-off request is in flight so the row can show
  // immediate feedback instead of looking inert until the broker responds.
  const [pendingExitId, setPendingExitId] = useState<string | null>(null);
  // Synchronous gate: React state is not updated until the next render, so two
  // clicks in the same tick could both dispatch an exit order. A ref blocks the
  // second click immediately.
  const exitInFlightRef = useRef(false);

  if (openPositions.length === 0) {
    return (
      <div className="bg-[#0A0B0E] border border-[#1F2937] rounded p-8 text-center space-y-2">
        <XCircle className="w-8 h-8 text-gray-600 mx-auto" />
        <p className="text-gray-400 font-bold text-xs uppercase">No Active Open Positions</p>
        <p className="text-[10px] text-gray-500 max-w-sm mx-auto">
          Execute trade signals from the Contract Catalog or Signal Scanner to open live shadow positions. Executed positions will update dynamically from live Alpaca quotes with continuous P&L, MFE, MAE, R-multiples, and auto-exit rules.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto border border-[#1F2937] rounded">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-[#0A0B0E] text-gray-400 text-[10px] uppercase border-b border-[#1F2937]">
            <th className="p-2.5">Symbol</th>
            <th className="p-2.5">Side & Qty</th>
            <th className="p-2.5">Entry / Target / SL</th>
            <th className="p-2.5">Live Alpaca LTP</th>
            <th className="p-2.5">Unrealized P&L ($ / % / R)</th>
            <th className="p-2.5">MFE / MAE Excursions</th>
            <th className="p-2.5">Distance to Target / SL</th>
            <th className="p-2.5">Duration</th>
            <th className="p-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1F2937] text-[11px]">
          {openPositions.map((pos) => {
            const q = lookupLiveQuote(pos.symbol, pos.tradingsymbol, quotes);
            const rawLtp = q?.lastPrice ?? 0;
            const metrics = calculateDynamicShadowMetrics(
              {
                direction: pos.direction,
                entryPrice: pos.entryPrice,
                quantity: pos.quantity,
                stopLossPrice: pos.stopLossPrice,
                targetPrice: pos.targetPrice,
                highestPriceReached: pos.highestPriceReached,
                lowestPriceReached: pos.lowestPriceReached,
                openedAtMs: pos.openedAtMs
              },
              rawLtp,
              q?.timestampMs || Date.now()
            );

            const currentLtp = metrics.currentPrice;
            const pnlVal = metrics.unrealizedPnL;
            const pnlPct = metrics.unrealizedPnLPct;
            const pnlInR = metrics.pnlInR;

            const elapsedMins = metrics.holdingTimeMins;
            const maxAllowedMins = pos.maxAllowedMins || 12;
            const badges = deriveActivePositionBadges(pos);
            // A position adopted from the shared broker account that this app did
            // not open. It stays visible for truth, but no desk action may close a
            // book another app owns (F-11: broker truth before closure).
            const isExternal = pos.mode === 'LIVE' && pos.ownership !== 'MD';

            return (
              <tr
                key={pos.id}
                onClick={() => onSelectPosition && onSelectPosition(pos)}
                className={`transition-colors ${onSelectPosition ? 'cursor-pointer hover:bg-[#1F2937]/40' : 'hover:bg-[#1F2937]/30'}`}
                title={onSelectPosition ? 'Click to view position details' : undefined}
              >
                {/* Symbol */}
                <td className="p-2.5 font-bold text-white">
                  <div className="flex items-center space-x-1.5 flex-wrap gap-1">
                    <span>{pos.symbol}</span>
                    {pos.mode && (
                      <span className={`text-[8px] px-1 py-0.2 rounded font-black ${pos.mode === 'SHADOW' ? 'bg-blue-900/70 text-blue-300 border border-blue-500/30' : 'bg-emerald-900/70 text-emerald-300 border border-emerald-500/30'}`}>
                        {pos.mode}
                      </span>
                    )}
                    {/* Evidence Verification Badge */}
                    {(() => {
                      const isBrokerVerified = Boolean(
                        pos.brokerOrderId &&
                        pos.fillPrice &&
                        pos.fillPrice > 0 &&
                        pos.quoteSource &&
                        pos.timestamp &&
                        pos.mode === 'LIVE'
                      );
                      const status = isExternal
                        ? 'External'
                        : isBrokerVerified
                        ? 'Broker-confirmed'
                        : badges.verifiedShadow
                        ? 'Verified Shadow'
                        : pos.mode === 'LIVE'
                        ? 'Unverified'
                        : 'Estimated';
                      const badgeStyle = isExternal
                        ? 'bg-slate-900 text-slate-300 border-slate-600'
                        : isBrokerVerified
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-500/50'
                        : badges.verifiedShadow
                        ? 'bg-cyan-950 text-cyan-300 border-cyan-500/50'
                        : status === 'Unverified'
                        ? 'bg-amber-950 text-amber-300 border-amber-500/50'
                        : 'bg-purple-950 text-purple-300 border-purple-500/50';

                      return (
                        <span
                          className={`text-[8px] px-1 py-0.2 rounded font-bold border ${badgeStyle}`}
                          title={isExternal
                            ? 'Held at the shared broker account, not opened by MarineDrive. Display-only — this desk will not exit or clear it.'
                            : isBrokerVerified
                            ? `Verified Order #${pos.brokerOrderId}`
                            : badges.verifiedShadow
                            ? 'Entry quote, executable depth and lot size verified against live Alpaca feed'
                            : 'Awaiting broker settlement reconciliation'}
                        >
                          {status}
                        </span>
                      );
                    })()}
                    {pos.origin && (
                      <span className="text-[7.5px] px-1 py-0.2 rounded bg-gray-800 text-gray-400 font-mono">
                        {pos.origin}
                      </span>
                    )}
                    {pos.strategyVersion && (
                      <span className="text-[8px] px-1 py-0.2 rounded font-bold bg-cyan-950 text-cyan-300 border border-cyan-500/30 font-mono">
                        {pos.strategyVersion}
                      </span>
                    )}
                    <TradeBadges model={badges} />
                    {pos.isBreakevenLocked && (
                      <span className="text-[8px] px-1.5 py-0.5 rounded font-black bg-emerald-950 text-emerald-300 border border-emerald-400/50 flex items-center gap-1 shadow-sm">
                        🛡️ BREAKEVEN LOCKED
                      </span>
                    )}
                    {pos.trailingStopLossPrice && pos.trailingStopLossPrice !== pos.stopLossPrice && (
                      <span className="text-[8px] px-1.5 py-0.5 rounded font-bold bg-blue-950 text-blue-300 border border-blue-400/40 font-mono">
                        📈 ATR TSL: ${pos.trailingStopLossPrice.toFixed(2)}
                      </span>
                    )}
                    {pos.entryTimeContext?.kellyOptimalFraction !== undefined && (
                      <span className="text-[8px] px-1 py-0.2 rounded font-mono bg-purple-950/80 text-purple-300 border border-purple-500/30" title="Fractional Kelly Sizing Factor">
                        Kelly: {(pos.entryTimeContext.kellyOptimalFraction * 100).toFixed(0)}%
                      </span>
                    )}
                    {pos.executionStrategyTag === 'DUAL_STRANGLE_COMBO' && (
                      <span className="text-[8px] px-1 py-0.2 rounded font-black bg-amber-950 text-amber-300 border border-amber-500/40">
                        ⚡ {pos.legRoleTag === 'STRANGLE_PUT_LEG' ? 'STRANGLE PUT' : 'STRANGLE CALL'}
                      </span>
                    )}
                    {pos.executionStrategyTag === 'OPTION_SELLING_WRITER' && (
                      <span className="text-[8px] px-1 py-0.2 rounded font-black bg-purple-950 text-purple-300 border border-purple-500/40">
                        🛡️ OPTION SELLER
                      </span>
                    )}
                  </div>
                  <div className="text-[9px] text-gray-500 font-normal">{pos.tradingsymbol} • {pos.exchange}</div>
                </td>

                {/* Side & Qty */}
                <td className="p-2.5">
                  <div className="flex items-center space-x-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                        pos.direction === 'BUY' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-red-500/20 text-red-400 border border-red-500/30'
                      }`}
                    >
                      {pos.direction}
                    </span>
                    <MarketBiasBadge symbol={pos.symbol} direction={pos.direction} isOptionSell={pos.isOptionSell} />
                    <span className="font-bold text-gray-200">{pos.quantity} Qty</span>
                  </div>
                </td>

                {/* Entry / Target / SL */}
                <td className="p-2.5">
                  <div className="font-bold text-gray-200">Entry: ${pos.entryPrice.toFixed(2)}</div>
                  <div className="text-[9px] text-gray-400 flex items-center space-x-2 mt-0.5">
                    <span className="text-emerald-400">TG: ${(pos.targetPrice || pos.entryPrice * 1.2).toFixed(2)}</span>
                    <span className="text-rose-400">SL: ${(pos.stopLossPrice || pos.entryPrice * 0.85).toFixed(2)}</span>
                  </div>
                </td>

                {/* Live Zerodha LTP */}
                <td className="p-2.5">
                  {metrics.isLtpAvailable ? (
                    <div>
                      <div className="flex items-center space-x-1.5 font-extrabold text-blue-300">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                        </span>
                        <span className="text-xs font-mono text-cyan-300">${currentLtp.toFixed(2)}</span>
                        <span className="text-[8.5px] px-1 py-0.2 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-500/30 font-bold">
                          LIVE
                        </span>
                      </div>
                      <div className="text-[8.5px] text-gray-400 mt-0.5 flex items-center space-x-1">
                        <span>Age: {metrics.quoteAgeSeconds}s</span>
                        {metrics.isStale && (
                          <span className="text-amber-400 font-bold px-1 rounded bg-amber-950/60 border border-amber-500/30">
                            STALE
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="text-rose-400 font-bold text-[10px] flex items-center space-x-1 bg-rose-950/50 px-1.5 py-0.5 rounded border border-rose-500/40 w-fit">
                        <AlertCircle className="w-3 h-3 text-rose-400" />
                        <span>LTP UNAVAILABLE</span>
                      </div>
                      <div className="text-[8.5px] text-gray-500 mt-0.5 font-bold">
                        P&L Frozen (Fail Closed)
                      </div>
                    </div>
                  )}
                </td>

                {/* Unrealized P&L ($ / % / R) */}
                <td className="p-2.5">
                  <div className={`font-black text-xs flex items-center space-x-1 ${pnlVal >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {pnlVal >= 0 ? <TrendingUp className="w-3.5 h-3.5 shrink-0" /> : <TrendingDown className="w-3.5 h-3.5 shrink-0" />}
                    <span>{pnlVal >= 0 ? '+' : ''}${pnlVal.toFixed(2)} ({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%)</span>
                  </div>
                  <div className="text-[9.5px] font-bold mt-0.5">
                    <span className={`px-1.5 py-0.2 rounded ${pnlInR >= 0 ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/30' : 'bg-rose-950/60 text-rose-300 border border-rose-500/30'}`}>
                      {pnlInR >= 0 ? '+' : ''}{pnlInR.toFixed(2)} R
                    </span>
                  </div>
                </td>

                {/* MFE / MAE Excursions */}
                <td className="p-2.5">
                  <div className="text-[9.5px] font-bold text-emerald-400 flex items-center space-x-1">
                    <span>MFE: +${metrics.mfe.toFixed(2)} (+{metrics.mfePct.toFixed(1)}% | +{metrics.mfeR.toFixed(2)}R)</span>
                  </div>
                  <div className="text-[9.5px] font-bold text-rose-400 flex items-center space-x-1 mt-0.5">
                    <span>MAE: -${Math.abs(metrics.mae).toFixed(2)} ({metrics.maePct.toFixed(1)}% | {metrics.maeR.toFixed(2)}R)</span>
                  </div>
                </td>

                {/* Distance to Target / SL */}
                <td className="p-2.5 text-[10px]">
                  <div className="text-emerald-300 font-medium">
                    To Target: ${metrics.distanceToTarget.toFixed(2)}
                  </div>
                  <div className="text-rose-300 font-medium mt-0.5">
                    To SL: ${metrics.distanceToSL.toFixed(2)}
                  </div>
                </td>

                {/* Duration */}
                <td className="p-2.5">
                  <div className="flex items-center space-x-1 text-amber-300 font-bold text-[10px]">
                    <Timer className="w-3 h-3 text-amber-400 shrink-0" />
                    <span>{metrics.durationFormatted}</span>
                  </div>
                  <div className="text-[8.5px] text-gray-500">
                    {elapsedMins}m / {maxAllowedMins}m limit
                  </div>
                </td>

                {/* Actions & Simulation Buttons */}
                <td className="p-2.5 text-right space-y-1">
                  <div className="flex items-center justify-end space-x-1">
                    <button
                      type="button"
                      disabled={pendingExitId !== null || isExternal}
                      aria-busy={pendingExitId === pos.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isExternal) return;
                        if (exitInFlightRef.current || pendingExitId !== null) return;
                        exitInFlightRef.current = true;
                        setPendingExitId(pos.id);
                        void Promise.resolve(
                          onExitPosition({ ...pos, currentPrice: currentLtp, unrealizedPnL: pnlVal, unrealizedPnLPct: pnlPct }, 'MANUAL_EXIT')
                        ).finally(() => {
                          exitInFlightRef.current = false;
                          setPendingExitId(null);
                        });
                      }}
                      className={`font-bold px-2.5 py-1 rounded text-[9.5px] uppercase flex items-center space-x-1 shadow transition-all border ${
                        pendingExitId !== null || isExternal
                          ? 'bg-gray-800 text-gray-500 border-gray-700 cursor-not-allowed'
                          : 'bg-red-600/90 hover:bg-red-500 text-white active:scale-95 border-red-400/30'
                      }`}
                      title={isExternal ? 'Not opened by MarineDrive — exit it in the app that owns it' : 'Send live Square-off order'}
                    >
                      {pendingExitId === pos.id
                        ? <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
                        : <ArrowRightLeft className="w-3 h-3" />}
                      <span>{pendingExitId === pos.id ? 'EXITING…' : 'EXIT'}</span>
                    </button>

                    {onForceRemovePosition && (
                      <button
                        onClick={(e) => { e.stopPropagation(); if (isExternal) return; onForceRemovePosition(pos); }}
                        disabled={isExternal}
                        className={`font-bold px-1.5 py-1 rounded text-[9px] uppercase flex items-center space-x-0.5 border transition-colors ${
                          isExternal
                            ? 'bg-[#1F2937] text-gray-600 border-gray-800 cursor-not-allowed'
                            : 'bg-[#1F2937] hover:bg-[#374151] text-gray-300 hover:text-white border-gray-700'
                        }`}
                        title={isExternal ? 'Not opened by MarineDrive — clearing is blocked to protect the owning app' : 'Closed already at the broker? Click to clear from desk'}
                      >
                        <XCircle className={`w-3 h-3 ${isExternal ? 'text-gray-600' : 'text-gray-400'}`} />
                        <span className="hidden xl:inline">CLEAR</span>
                      </button>
                    )}
                  </div>

                  {/* Quick Simulation Buttons for TSL & Time Stop Testing */}
                  {pos.mode === 'SHADOW' && pos.quoteSource !== 'ALPACA_LIVE' && <details className="text-[9px] text-amber-300">
                    <summary className="cursor-pointer">Research simulation controls (unverified only)</summary>
                  <div className="flex flex-wrap items-center justify-end gap-1 text-[8px]">
                    <button
                      onClick={(e) => { e.stopPropagation(); handleSimulatePriceChange(pos, 4); }}
                      className="bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-500/30 text-emerald-300 px-1.5 py-0.5 rounded font-bold"
                      title="Simulate +4% Price Rise to trigger TSL ratchet up"
                    >
                      +4% TSL ▲
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleSimulatePriceChange(pos, -6); }}
                      className="bg-rose-950/60 hover:bg-rose-900 border border-rose-500/30 text-rose-300 px-1.5 py-0.5 rounded font-bold"
                      title="Simulate price drop to breach TSL"
                    >
                      -6% Drop ▼
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleSimulateTimePassage(pos, 5); }}
                      className="bg-amber-950/60 hover:bg-amber-900 border border-amber-500/30 text-amber-300 px-1.5 py-0.5 rounded font-bold"
                      title="Simulate +5 Mins passage"
                    >
                      +5m ⏱️
                    </button>
                  </div>
                  </details>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

// PERF-003: pure presentation leaf — memoized against unrelated parent re-renders.
export const PositionsTable = React.memo(PositionsTableBase);
