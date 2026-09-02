import React from 'react';
import { WalkForwardValidationReport } from '../../types';
import { GitCompare } from 'lucide-react';

interface WalkForwardTabProps {
  walkForward: WalkForwardValidationReport;
}

export const WalkForwardTab: React.FC<WalkForwardTabProps> = ({
  walkForward
}) => {
  return (
    <div className="space-y-4">
      {/* Walk-Forward Statistical Card */}
      <div className="bg-[#0B0F19] border border-gray-800 rounded p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-gray-800 pb-2">
          <div className="flex items-center space-x-2">
            <GitCompare className="w-5 h-5 text-purple-400" />
            <div>
              <h4 className="font-bold text-sm uppercase tracking-wider text-white">
                Pillar 8: Walk-Forward Out-of-Sample (OOS) Robustness Testing
              </h4>
              <p className="text-[10.5px] text-gray-400">
                Guards against overfitting and synthetic curve-fitting across non-overlapping market periods
              </p>
            </div>
          </div>
          <span className={`px-2.5 py-1 rounded text-xs font-black border ${
            walkForward.isPromotionApproved
              ? 'bg-emerald-950 text-emerald-300 border-emerald-500/50'
              : 'bg-rose-950 text-rose-300 border-rose-500/50'
          }`}>
            VERDICT: {walkForward.promotionVerdict}
          </span>
        </div>

        {/* Partition Windows Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* In-Sample */}
          <div className="bg-gray-900/60 p-3 rounded border border-gray-800 space-y-1.5 text-[11px] font-mono">
            <span className="text-gray-400 font-bold block text-xs border-b border-gray-800 pb-1">
              IN-SAMPLE TRAINING (60%)
            </span>
            <div className="flex justify-between">
              <span className="text-gray-400">Trades:</span>
              <span className="text-white">{walkForward.inSample.totalTrades}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Win Rate:</span>
              <span className="text-emerald-400 font-bold">{walkForward.inSample.winRatePct}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Profit Factor:</span>
              <span className="text-cyan-300 font-bold">{walkForward.inSample.profitFactor.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Max Drawdown:</span>
              <span className="text-rose-400 font-bold">{walkForward.inSample.maxDrawdownPct}%</span>
            </div>
          </div>

          {/* Out-of-Sample */}
          <div className="bg-gray-900/60 p-3 rounded border border-purple-500/30 space-y-1.5 text-[11px] font-mono">
            <span className="text-purple-300 font-bold block text-xs border-b border-purple-500/20 pb-1">
              OUT-OF-SAMPLE TEST (20%)
            </span>
            <div className="flex justify-between">
              <span className="text-gray-400">Trades:</span>
              <span className="text-white">{walkForward.outOfSample.totalTrades}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Win Rate:</span>
              <span className="text-emerald-400 font-bold">{walkForward.outOfSample.winRatePct}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Profit Factor:</span>
              <span className="text-cyan-300 font-bold">{walkForward.outOfSample.profitFactor.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Max Drawdown:</span>
              <span className="text-rose-400 font-bold">{walkForward.outOfSample.maxDrawdownPct}%</span>
            </div>
          </div>

          {/* Forward Live Window */}
          <div className="bg-gray-900/60 p-3 rounded border border-emerald-500/30 space-y-1.5 text-[11px] font-mono">
            <span className="text-emerald-300 font-bold block text-xs border-b border-emerald-500/20 pb-1">
              FORWARD ANCHORED TEST (20%)
            </span>
            <div className="flex justify-between">
              <span className="text-gray-400">Trades:</span>
              <span className="text-white">{walkForward.walkForward.totalTrades}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Win Rate:</span>
              <span className="text-emerald-400 font-bold">{walkForward.walkForward.winRatePct}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Profit Factor:</span>
              <span className="text-cyan-300 font-bold">{walkForward.walkForward.profitFactor.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Max Drawdown:</span>
              <span className="text-rose-400 font-bold">{walkForward.walkForward.maxDrawdownPct}%</span>
            </div>
          </div>
        </div>

        {/* Degradation Ratio */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-black/40 p-3 rounded border border-gray-800 text-[11px] font-mono">
          <div>
            <span className="text-gray-400">Walk-Forward Efficiency (WFE): </span>
            <span className="text-cyan-300 font-bold">{walkForward.walkForwardEfficiencyPct.toFixed(1)}%</span>
            <span className="text-[10px] text-gray-500 ml-1">(≥ 60% represents high fidelity)</span>
          </div>
          <div>
            <span className="text-gray-400">Friction Modeled: </span>
            <span className="text-white font-bold">₹40 Flat Brokerage + STT + 0.25% Slippage</span>
          </div>
        </div>
      </div>
    </div>
  );
};
