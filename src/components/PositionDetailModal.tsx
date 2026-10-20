import React from 'react';
import { ActivePosition } from '../types';
import {
  X, TrendingUp, TrendingDown, Shield, Target, Timer, Activity,
  Layers, Cpu, AlertTriangle
} from 'lucide-react';
import { MarketBiasBadge } from './MarketBiasBadge.js';

interface PositionDetailModalProps {
  position: ActivePosition | null;
  onClose: () => void;
}

/**
 * Read-only detail view of a single open/closed position. Never alters trading,
 * ranking, persistence, or learning. Rows in the positions table open this via
 * onSelectPosition so clicking a trade has a meaningful action instead of doing
 * nothing.
 */
export const PositionDetailModal: React.FC<PositionDetailModalProps> = ({ position, onClose }) => {
  if (!position) return null;

  const ctx = position.entryTimeContext;
  const isBuy = position.direction === 'BUY';
  const isLive = position.mode === 'LIVE';
  const pnlVal = (position.unrealizedPnL ?? 0);
  const pnlInR = (position.pnlInR ?? 0);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="bg-[#0B0C10] border border-[#1F2937] rounded-lg w-full max-w-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#1F2937] sticky top-0 bg-[#0B0C10]">
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="font-black text-sm text-white">{position.symbol}</h3>
              <span className={`text-[8px] px-1.5 py-0.5 rounded font-bold border ${isLive ? 'bg-emerald-900/70 text-emerald-300 border-emerald-500/40' : 'bg-blue-900/70 text-blue-300 border-blue-500/40'}`}>
                {position.mode || 'POSITION'}
              </span>
            </div>
            <div className="text-[10px] text-gray-500">{position.tradingsymbol} • {position.exchange}</div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-[#1F2937] text-gray-400 hover:text-white" title="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Direction + P&L */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-[#101317] border border-[#1F2937] rounded p-3">
              <div className="text-[9px] text-gray-500 uppercase font-bold mb-1">Direction / Qty</div>
              <div className="flex items-center space-x-2">
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${isBuy ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-red-500/20 text-red-400 border border-red-500/30'}`}>
                  {position.direction}
                </span>
                <MarketBiasBadge symbol={position.symbol} direction={position.direction} isOptionSell={position.isOptionSell} />
                <span className="font-bold text-gray-200 text-sm">{position.quantity} Qty</span>
              </div>
            </div>
            <div className="bg-[#101317] border border-[#1F2937] rounded p-3">
              <div className="text-[9px] text-gray-500 uppercase font-bold mb-1">Unrealized P&amp;L</div>
              <div className={`font-black text-sm flex items-center space-x-1 ${pnlVal >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {pnlVal >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                <span>{pnlVal >= 0 ? '+' : ''}${pnlVal.toFixed(2)} ({position.unrealizedPnLPct >= 0 ? '+' : ''}{(position.unrealizedPnLPct ?? 0).toFixed(2)}%)</span>
              </div>
              <div className="text-[10px] font-bold mt-0.5">
                <span className={`px-1.5 py-0.2 rounded ${pnlInR >= 0 ? 'bg-emerald-950/60 text-emerald-300' : 'bg-rose-950/60 text-rose-300'}`}>
                  {pnlInR >= 0 ? '+' : ''}{pnlInR.toFixed(2)} R
                </span>
              </div>
            </div>
          </div>

          {/* Entry / Target / SL / Current */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
              <div className="text-[8.5px] text-gray-500 uppercase font-bold">Entry</div>
              <div className="font-bold text-gray-100 text-xs mt-0.5">${position.entryPrice.toFixed(2)}</div>
            </div>
            <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
              <div className="text-[8.5px] text-emerald-500 uppercase font-bold">Target</div>
              <div className="font-bold text-emerald-300 text-xs mt-0.5">${(position.targetPrice || position.entryPrice * 1.2).toFixed(2)}</div>
            </div>
            <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
              <div className="text-[8.5px] text-rose-500 uppercase font-bold">Stop</div>
              <div className="font-bold text-rose-300 text-xs mt-0.5">${(position.stopLossPrice || position.entryPrice * 0.85).toFixed(2)}</div>
            </div>
            <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
              <div className="text-[8.5px] text-cyan-500 uppercase font-bold">Current</div>
              <div className="font-bold text-cyan-300 text-xs mt-0.5">${(position.currentPrice || 0).toFixed(2)}</div>
            </div>
          </div>

          {/* Risk management flags */}
          {(position.isBreakevenLocked || (position.trailingStopLossPrice && position.trailingStopLossPrice !== position.stopLossPrice)) && (
            <div className="flex flex-wrap gap-2">
              {position.isBreakevenLocked && (
                <span className="text-[9px] px-2 py-1 rounded font-bold bg-emerald-950 text-emerald-300 border border-emerald-400/40 flex items-center gap-1">
                  <Shield className="w-3 h-3" /> Breakeven Locked
                </span>
              )}
              {position.trailingStopLossPrice && position.trailingStopLossPrice !== position.stopLossPrice && (
                <span className="text-[9px] px-2 py-1 rounded font-bold bg-blue-950 text-blue-300 border border-blue-400/40 flex items-center gap-1">
                  <Target className="w-3 h-3" /> ATR TSL: ${position.trailingStopLossPrice.toFixed(2)}
                </span>
              )}
            </div>
          )}

          {/* Timing */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-[#101317] border border-[#1F2937] rounded p-3 flex items-center space-x-2">
              <Timer className="w-4 h-4 text-amber-400" />
              <div>
                <div className="text-[9px] text-gray-500 uppercase font-bold">Duration</div>
                <div className="text-xs font-bold text-amber-300">{position.durationFormatted || '--'}</div>
              </div>
            </div>
            <div className="bg-[#101317] border border-[#1F2937] rounded p-3 flex items-center space-x-2">
              <Activity className="w-4 h-4 text-gray-400" />
              <div>
                <div className="text-[9px] text-gray-500 uppercase font-bold">Exit Reason</div>
                <div className="text-xs font-bold text-gray-200">{position.exitReason || 'Still open'}</div>
              </div>
            </div>
          </div>

          {/* Entry context */}
          <div>
            <div className="text-[9px] text-gray-500 uppercase font-bold mb-2 flex items-center space-x-1">
              <Layers className="w-3 h-3" /> Entry-time context
            </div>
            {ctx ? (
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                {position.strategyVersion ? (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Strategy</span>
                    <span className="font-bold text-cyan-300">{position.strategyVersion}</span>
                  </div>
                ) : null}
                {ctx.explorationRole && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Role</span>
                    <span className="font-bold text-purple-300">{ctx.explorationRole}</span>
                  </div>
                )}
                {ctx.marketRegime && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Regime</span>
                    <span className="font-bold text-gray-200">{ctx.marketRegime.replace(/_/g, ' ')}</span>
                  </div>
                )}
                {ctx.opportunityClassification && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Opportunity</span>
                    <span className="font-bold text-gray-200">{ctx.opportunityClassification.replace(/_/g, ' ')}</span>
                  </div>
                )}
                {ctx.goldenGateScore !== undefined && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">GG Score</span>
                    <span className="font-bold text-emerald-300">{ctx.goldenGateScore}</span>
                  </div>
                )}
                {ctx.kellyOptimalFraction !== undefined && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Kelly</span>
                    <span className="font-bold text-purple-300">{(ctx.kellyOptimalFraction * 100).toFixed(0)}%</span>
                  </div>
                )}
                {ctx.confidenceLevel && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Confidence</span>
                    <span className="font-bold text-gray-200">{ctx.confidenceLevel}</span>
                  </div>
                )}
                {ctx.eventState && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Event</span>
                    <span className="font-bold text-gray-200">{ctx.eventState.replace(/_/g, ' ')}</span>
                  </div>
                )}
                {ctx.portfolioRiskGovernor && (
                  <div className="bg-[#101317] border border-[#1F2937] rounded p-2">
                    <span className="text-gray-500 block">Risk Governor</span>
                    <span className="font-bold text-gray-200">{ctx.portfolioRiskGovernor.decision}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[10px] text-gray-500">No entry-time context recorded.</div>
            )}
          </div>

          {/* MFE / MAE */}
          {(position.mfe !== undefined || position.mae !== undefined) && (
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-[#101317] border border-[#1F2937] rounded p-3">
                <div className="text-[9px] text-emerald-500 uppercase font-bold mb-1">MFE (max favorable)</div>
                <div className="font-bold text-emerald-300 text-xs">
                  {position.mfe !== undefined ? `+$${position.mfe.toFixed(2)} (${(position.mfeR ?? 0).toFixed(2)}R)` : '--'}
                </div>
              </div>
              <div className="bg-[#101317] border border-[#1F2937] rounded p-3">
                <div className="text-[9px] text-rose-500 uppercase font-bold mb-1">MAE (max adverse)</div>
                <div className="font-bold text-rose-300 text-xs">
                  {position.mae !== undefined ? `-$${Math.abs(position.mae).toFixed(2)} (${(position.maeR ?? 0).toFixed(2)}R)` : '--'}
                </div>
              </div>
            </div>
          )}

          {position.isPaper !== undefined && (
            <div className="flex items-center space-x-1.5 text-[10px] text-gray-500">
              <Cpu className="w-3 h-3" />
              <span>{position.isPaper ? 'Paper / simulated position' : 'Executed position'}</span>
              {position.orderId && <span className="font-mono text-gray-600">• {position.orderId}</span>}
            </div>
          )}
          {!ctx && position.entryTimeContext === undefined && (
            <div className="text-[10px] text-amber-500 flex items-center space-x-1">
              <AlertTriangle className="w-3 h-3" /> Legacy position created before entry-time context was captured.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
