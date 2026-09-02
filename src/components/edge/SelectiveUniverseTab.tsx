import React from 'react';
import { RankedTradeOpportunity, RoutedStrategyDecision, TrapDetectionProfile, VolatilityPositionSizing, DynamicExitPlan } from '../../types';
import { CheckCircle2, AlertTriangle, ShieldCheck, Activity, Target } from 'lucide-react';

interface SelectiveUniverseTabProps {
  rankedOpportunities: RankedTradeOpportunity[];
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  selectedOpportunity: RankedTradeOpportunity | undefined;
  activeRegime: RoutedStrategyDecision;
  activeTrap: TrapDetectionProfile;
  activeSizing: VolatilityPositionSizing;
  activeExits: DynamicExitPlan;
}

export const SelectiveUniverseTab: React.FC<SelectiveUniverseTabProps> = ({
  rankedOpportunities,
  selectedSymbol,
  setSelectedSymbol,
  activeRegime,
  activeTrap,
  activeSizing,
  activeExits
}) => {
  return (
    <div className="space-y-4">
      {/* 1. Ranked Asset Matrix */}
      <div className="bg-[#0B0F19] border border-gray-800 rounded p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center space-x-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Pillar 1: Dynamic Top-Percentile Universe Ranker
            </h4>
          </div>
          <span className="text-[10px] text-gray-400">
            Top 15% Threshold: Composite Edge Score ≥ 80 &amp; Net EV &gt; 0
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11px] border-collapse font-mono">
            <thead>
              <tr className="bg-[#111827] text-gray-400 text-[9.5px] uppercase border-b border-gray-800">
                <th className="p-2">Rank</th>
                <th className="p-2">Symbol</th>
                <th className="p-2">Direction</th>
                <th className="p-2">Composite Score</th>
                <th className="p-2">Win Rate</th>
                <th className="p-2">Net EV (INR)</th>
                <th className="p-2">Persistence</th>
                <th className="p-2">Trading Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {rankedOpportunities.map((item) => {
                const isSelected = item.symbol === selectedSymbol;
                return (
                  <tr
                    key={item.symbol}
                    onClick={() => setSelectedSymbol(item.symbol)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-950/60 border-l-2 border-blue-400'
                        : 'hover:bg-gray-900/40'
                    }`}
                  >
                    <td className="p-2 font-bold text-gray-400">#{item.rank} ({item.percentile}%)</td>
                    <td className="p-2 font-bold text-white flex items-center space-x-1.5">
                      <span>{item.symbol}</span>
                      {isSelected && (
                        <span className="text-[8px] bg-blue-500 text-white px-1 py-0.2 rounded font-sans">
                          ACTIVE
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        item.direction === 'BUY' ? 'bg-emerald-950 text-emerald-300' : 'bg-rose-950 text-rose-300'
                      }`}>
                        {item.direction}
                      </span>
                    </td>
                    <td className="p-2">
                      <div className="flex items-center space-x-2">
                        <span className={`font-black ${item.compositeEdgeScore >= 80 ? 'text-emerald-400' : item.compositeEdgeScore >= 60 ? 'text-yellow-400' : 'text-rose-400'}`}>
                          {item.compositeEdgeScore.toFixed(0)}
                        </span>
                        <div className="w-12 bg-gray-800 h-1.5 rounded overflow-hidden">
                          <div
                            className={`h-full ${item.compositeEdgeScore >= 80 ? 'bg-emerald-400' : item.compositeEdgeScore >= 60 ? 'bg-yellow-400' : 'bg-rose-400'}`}
                            style={{ width: `${item.compositeEdgeScore}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="p-2 text-gray-300">
                      {item.historicalWinRatePct}% (N={item.sampleSizeN})
                    </td>
                    <td className={`p-2 font-bold ${item.netEvINR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {item.netEvINR >= 0 ? '+' : ''}₹{item.netEvINR.toFixed(0)}
                    </td>
                    <td className="p-2 text-cyan-300">{item.persistenceScore}/100</td>
                    <td className="p-2">
                      {item.isTopPercentileApproved ? (
                        <span className="bg-emerald-950 text-emerald-300 border border-emerald-500/50 px-1.5 py-0.5 rounded text-[9.5px] font-black flex items-center space-x-1 w-fit">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          <span>APPROVED</span>
                        </span>
                      ) : (
                        <span className="bg-rose-950/80 text-rose-300 border border-rose-500/50 px-1.5 py-0.5 rounded text-[9.5px] font-bold flex items-center space-x-1 w-fit">
                          <AlertTriangle className="w-3 h-3 text-rose-400" />
                          <span>{item.gatingVerdict.replace(/_/g, ' ')}</span>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Deep Dive on Selected Asset */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Regime Router for Selected Asset */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2.5">
          <div className="flex items-center justify-between border-b border-gray-800 pb-2">
            <div className="flex items-center space-x-2">
              <ShieldCheck className="w-4 h-4 text-purple-400" />
              <h4 className="font-bold text-xs uppercase tracking-wider text-white">
                Pillar 2: Regime Router ({selectedSymbol})
              </h4>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
              activeRegime.regime === 'TREND_EXPANSION' ? 'bg-emerald-900 text-emerald-200' :
              activeRegime.regime === 'HIGH_VOLATILITY_EXPANSION' ? 'bg-rose-900 text-rose-200' :
              activeRegime.regime === 'MEAN_REVERTING_CHOP' ? 'bg-amber-900 text-amber-200' :
              'bg-purple-900 text-purple-200'
            }`}>
              {activeRegime.regime.replace(/_/g, ' ')}
            </span>
          </div>

          <p className="text-[11px] text-gray-300 leading-relaxed">
            {activeRegime.regimeRationale}
          </p>

          <div className="space-y-1 bg-gray-900/60 p-2.5 rounded border border-gray-800 text-[10.5px]">
            <div className="flex justify-between items-center">
              <span className="text-gray-400 font-bold">ROUTED STRATEGY:</span>
              <span className="text-cyan-300 font-bold">{activeRegime.strategyName}</span>
            </div>
            <p className="text-gray-400 text-[10px]">{activeRegime.strategyDescription}</p>
          </div>

          <div className="flex items-center justify-between text-[10.5px] bg-black/40 p-2 rounded border border-gray-800">
            <div>
              <span className="text-gray-400">Regime Confidence: </span>
              <span className="font-bold text-white font-mono">{activeRegime.regimeConfidencePct}%</span>
            </div>
            <div>
              <span className="text-gray-400">Risk Multiplier: </span>
              <span className="font-bold text-cyan-300 font-mono">{activeRegime.riskMultiplier.toFixed(1)}x</span>
            </div>
          </div>
        </div>

        {/* Trap Radar & Manipulation Defense */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2.5">
          <div className="flex items-center justify-between border-b border-gray-800 pb-2">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <h4 className="font-bold text-xs uppercase tracking-wider text-white">
                Pillar 4: Trap Radar &amp; Manipulation Filter
              </h4>
            </div>
            {activeTrap.trapDetected ? (
              <span className="bg-rose-950 text-rose-300 border border-rose-500/60 px-2 py-0.5 rounded text-[10px] font-black animate-pulse">
                ⚠️ TRAP DETECTED
              </span>
            ) : (
              <span className="bg-emerald-950 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded text-[10px] font-bold">
                ✓ NO TRAP DETECTED
              </span>
            )}
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between items-center bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-300">Trap Type:</span>
              <span className="font-black text-amber-300 font-mono">{activeTrap.trapType.replace(/_/g, ' ')}</span>
            </div>
            <div className="flex justify-between items-center bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-300">Rejection Wick:</span>
              <span className={`font-mono font-bold ${activeTrap.rejectionWickPct > 35 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {activeTrap.rejectionWickPct}%
              </span>
            </div>
            <div className="flex justify-between items-center bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-300">Trading Directive:</span>
              <span className="font-bold text-white">{activeTrap.tradingDirective.replace(/_/g, ' ')}</span>
            </div>
          </div>

          <p className="text-[10.5px] text-gray-400 bg-black/40 p-2 rounded border border-gray-800">
            {activeTrap.explanation}
          </p>
        </div>
      </div>

      {/* 3. Volatility Sizing & Multi-Stage Exits */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Volatility Adjusted Position Sizing */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2">
          <div className="flex items-center space-x-2 border-b border-gray-800 pb-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Pillar 6: ATR Volatility &amp; Kelly Sizing
            </h4>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[10.5px]">
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-400 block text-[9.5px]">ACCOUNT CAPITAL</span>
              <span className="font-bold text-white font-mono">₹{activeSizing.accountCapitalINR.toLocaleString('en-IN')}</span>
            </div>
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-400 block text-[9.5px]">EFFECTIVE RISK</span>
              <span className="font-bold text-rose-400 font-mono">₹{activeSizing.effectiveRiskINR.toFixed(2)}</span>
            </div>
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-400 block text-[9.5px]">OPTIMAL FRACTIONAL KELLY</span>
              <span className="font-bold text-amber-400 font-mono">{activeSizing.kellyFractionOptimal.toFixed(2)}f</span>
            </div>
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-gray-400 block text-[9.5px]">CALCULATED QUANTITY</span>
              <span className="font-black text-cyan-300 font-mono">{activeSizing.calculatedLots} Lots ({activeSizing.calculatedQuantity} Qty)</span>
            </div>
          </div>
          <div className="text-[10px] text-gray-400 bg-black/40 p-2 rounded border border-gray-800 flex justify-between">
            <span>ATR(14): ₹{activeSizing.atr14.toFixed(2)}</span>
            <span>Stop Distance: ₹{activeSizing.stopDistanceINR.toFixed(2)} ({activeSizing.stopDistancePct.toFixed(2)}%)</span>
          </div>
        </div>

        {/* Multi-Stage Exits */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2">
          <div className="flex items-center space-x-2 border-b border-gray-800 pb-2">
            <Target className="w-4 h-4 text-cyan-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Pillar 7: Multi-Stage Dynamic Exits
            </h4>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[10.5px]">
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-emerald-400 block text-[9.5px] font-bold">STAGE 1: T1 TARGET</span>
              <span className="font-black text-white font-mono">₹{activeExits.t1TargetPrice.toFixed(2)}</span>
              <span className="text-[9px] text-gray-400 block">Close {activeExits.t1ScaleOutPct}% &amp; Lock BE</span>
            </div>
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-cyan-400 block text-[9.5px] font-bold">STAGE 2: RUNNER</span>
              <span className="font-black text-white font-mono">₹{activeExits.runnerTargetPrice.toFixed(2)}</span>
              <span className="text-[9px] text-gray-400 block">Target: {activeExits.runnerTargetR}R (Trail)</span>
            </div>
            <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
              <span className="text-rose-400 block text-[9.5px] font-bold">STOP LOSS (INITIAL)</span>
              <span className="font-black text-white font-mono">₹{activeExits.initialStopLoss.toFixed(2)}</span>
              <span className="text-[9px] text-gray-400 block">Trail: ₹{activeExits.chandelierCurrentTrailPrice.toFixed(2)}</span>
            </div>
          </div>
          <div className="text-[10px] text-gray-400 bg-black/40 p-2 rounded border border-gray-800 flex justify-between items-center">
            <span>Breakeven Stop: ₹{activeExits.breakevenStopPrice.toFixed(2)}</span>
            <span className="text-amber-300 font-bold">Max Hold: {activeExits.maxHoldingDurationMins} mins</span>
          </div>
        </div>
      </div>
    </div>
  );
};
