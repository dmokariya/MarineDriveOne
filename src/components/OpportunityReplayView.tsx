import React, { useState, useEffect } from 'react';
import { 
  getOpportunityReplays, 
  getCounterfactualExits, 
  OpportunityReplayObservation, 
  CounterfactualExitObservation 
} from '../utils/opportunityReplay';
import { 
  History, 
  TrendingUp, 
  TrendingDown, 
  AlertTriangle, 
  CheckCircle2, 
  RefreshCw, 
  Filter, 
  Activity, 
  ShieldAlert, 
  SlidersHorizontal,
  Compass,
  ArrowUpRight,
  ArrowDownRight
} from 'lucide-react';

export function OpportunityReplayView() {
  const [replays, setReplays] = useState<OpportunityReplayObservation[]>([]);
  const [counterfactuals, setCounterfactuals] = useState<CounterfactualExitObservation[]>([]);
  const [activeTab, setActiveTab] = useState<'OPPORTUNITY_REPLAY' | 'COUNTERFACTUAL_EXITS'>('OPPORTUNITY_REPLAY');

  const refreshData = () => {
    setReplays(getOpportunityReplays());
    setCounterfactuals(getCounterfactualExits());
  };

  useEffect(() => {
    refreshData();
    const interval = setInterval(refreshData, 3000);
    return () => clearInterval(interval);
  }, []);

  // Compute aggregate statistics for Opportunity Replay
  const totalReplays = replays.length;
  const completedReplays = replays.filter(r => r.status === 'COMPLETED');
  const profitableFiltered = completedReplays.filter(r => r.wouldHaveWon);
  const falsePositiveRate = completedReplays.length > 0 ? (profitableFiltered.length / completedReplays.length) * 100 : 0;
  const savedLosses = completedReplays.filter(r => !r.wouldHaveWon);

  // Compute aggregate statistics for Counterfactual Exits
  const prematureExits = counterfactuals.filter(c => c.mfeAfterActualExitPct > 10).length;
  const timelySaves = counterfactuals.filter(c => c.maeAfterActualExitPct < -8).length;

  // Rejection Reason breakdown metrics
  const rejectionReasonStats: Record<string, { count: number; savedLosses: number; leakedWins: number }> = {};
  completedReplays.forEach(r => {
    const key = r.filterReason || 'UNSPECIFIED_FILTER';
    if (!rejectionReasonStats[key]) {
      rejectionReasonStats[key] = { count: 0, savedLosses: 0, leakedWins: 0 };
    }
    rejectionReasonStats[key].count++;
    if (r.wouldHaveWon) rejectionReasonStats[key].leakedWins++;
    else rejectionReasonStats[key].savedLosses++;
  });

  return (
    <div className="space-y-4">
      {/* Header & Mode Switcher */}
      <div className="bg-[#0D1117] border border-[#1F2937] rounded-xl p-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-lg bg-cyan-950/80 border border-cyan-500/40 flex items-center justify-center">
            <Compass className="w-5 h-5 text-cyan-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              Opportunity Replay &amp; Counterfactual Analytics Lab
              <span className="text-[9px] bg-cyan-900/60 text-cyan-300 px-2 py-0.5 rounded border border-cyan-500/30">
                Non-Destructive Observation
              </span>
            </h2>
            <p className="text-xs text-gray-400">
              Evaluates whether risk filters blocked profitable trades and tracks hypothetical post-exit price action.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <div className="bg-[#161B22] p-1 rounded-lg border border-gray-800 flex space-x-1">
            <button
              onClick={() => setActiveTab('OPPORTUNITY_REPLAY')}
              className={`px-3 py-1 rounded text-xs font-bold transition-all ${
                activeTab === 'OPPORTUNITY_REPLAY'
                  ? 'bg-cyan-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Opportunity Replay ({totalReplays})
            </button>
            <button
              onClick={() => setActiveTab('COUNTERFACTUAL_EXITS')}
              className={`px-3 py-1 rounded text-xs font-bold transition-all ${
                activeTab === 'COUNTERFACTUAL_EXITS'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Counterfactual Exits ({counterfactuals.length})
            </button>
          </div>

          <button
            onClick={refreshData}
            className="p-1.5 bg-[#1F2937] hover:bg-[#374151] text-gray-300 rounded text-xs"
            title="Refresh Replay Data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Metric Cards Banner */}
      {activeTab === 'OPPORTUNITY_REPLAY' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
              <div className="text-[10px] text-gray-400 font-bold uppercase">Signals Filtered &amp; Tracked</div>
              <div className="text-xl font-bold font-mono text-white mt-1">{totalReplays}</div>
              <div className="text-[9.5px] text-gray-500 mt-0.5">{completedReplays.length} simulated outcomes finalized</div>
            </div>
            <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
              <div className="text-[10px] text-emerald-400 font-bold uppercase">Filter Quality (Losses Averted)</div>
              <div className="text-xl font-bold font-mono text-emerald-400 mt-1">{savedLosses.length}</div>
              <div className="text-[9.5px] text-gray-400 mt-0.5">Bad trades correctly rejected by risk gates</div>
            </div>
            <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
              <div className="text-[10px] text-amber-400 font-bold uppercase">Filtered Alpha (Alpha Leaked)</div>
              <div className="text-xl font-bold font-mono text-amber-400 mt-1">{profitableFiltered.length}</div>
              <div className="text-[9.5px] text-gray-400 mt-0.5">Signals that would have hit profit targets</div>
            </div>
            <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
              <div className="text-[10px] text-cyan-400 font-bold uppercase">Filter Selectivity</div>
              <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                {completedReplays.length > 0 ? `${(100 - falsePositiveRate).toFixed(1)}%` : '100%'}
              </div>
              <div className="text-[9.5px] text-gray-400 mt-0.5">Filter protection accuracy score</div>
            </div>
          </div>

          {/* Breakdown by Rejection Reason */}
          {Object.keys(rejectionReasonStats).length > 0 && (
            <div className="bg-[#0D1117] border border-gray-800 p-3 rounded-lg">
              <div className="text-[10px] text-gray-400 font-bold uppercase mb-2">Rejection Reason Effectiveness Breakdown</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {Object.entries(rejectionReasonStats).map(([reason, stats]) => (
                  <div key={reason} className="bg-[#161B22] border border-gray-800/80 p-2 rounded text-xs flex justify-between items-center">
                    <span className="font-mono text-gray-300 text-[11px] truncate max-w-[140px]">{reason}</span>
                    <div className="flex gap-1.5 text-[10px]">
                      <span className="text-emerald-400 font-bold">✓ {stats.savedLosses} saved</span>
                      <span className="text-amber-400 font-bold">⚠️ {stats.leakedWins} leaked</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
            <div className="text-[10px] text-gray-400 font-bold uppercase">Closed Trades Observed</div>
            <div className="text-xl font-bold font-mono text-white mt-1">{counterfactuals.length}</div>
            <div className="text-[9.5px] text-gray-500 mt-0.5">Post-exit price trajectories tracked</div>
          </div>
          <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
            <div className="text-[10px] text-emerald-400 font-bold uppercase">Timely Exits (Dump Averted)</div>
            <div className="text-xl font-bold font-mono text-emerald-400 mt-1">{timelySaves}</div>
            <div className="text-[9.5px] text-gray-400 mt-0.5">Positions that dumped &gt;8% after exit</div>
          </div>
          <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
            <div className="text-[10px] text-amber-400 font-bold uppercase">Premature Exits (Money on Table)</div>
            <div className="text-xl font-bold font-mono text-amber-400 mt-1">{prematureExits}</div>
            <div className="text-[9.5px] text-gray-400 mt-0.5">Ran further &gt;10% after closing</div>
          </div>
          <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
            <div className="text-[10px] text-purple-400 font-bold uppercase">Exit Optimization Target</div>
            <div className="text-xl font-bold font-mono text-purple-400 mt-1">TSL +0.5 ATR</div>
            <div className="text-[9.5px] text-gray-400 mt-0.5">Recommended dynamic exit adjustment</div>
          </div>
        </div>
      )}

      {/* Main Table Content */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] rounded-xl overflow-hidden shadow-lg">
        {activeTab === 'OPPORTUNITY_REPLAY' ? (
          <div className="overflow-x-auto">
            {replays.length === 0 ? (
              <div className="p-8 text-center text-gray-500 text-xs">
                No filtered opportunities logged yet in this session. When risk gates block signals, their forward replay is tracked here in real-time.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#111827] text-gray-400 text-[10px] uppercase border-b border-gray-800">
                    <th className="p-2.5">Time</th>
                    <th className="p-2.5">Symbol &amp; Strategy</th>
                    <th className="p-2.5">Filter Reason</th>
                    <th className="p-2.5">Signal Price</th>
                    <th className="p-2.5">Max Favorable (MFE)</th>
                    <th className="p-2.5">Max Adverse (MAE)</th>
                    <th className="p-2.5">Hypothetical Outcome</th>
                    <th className="p-2.5">Filter Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60 font-mono">
                  {replays.map((rep) => (
                    <tr key={rep.id} className="hover:bg-gray-900/40 transition-colors">
                      <td className="p-2.5 text-gray-400 text-[10px]">{rep.timestampStr}</td>
                      <td className="p-2.5">
                        <div className="font-bold text-white">{rep.symbol}</div>
                        <div className="text-[8.5px] text-cyan-400 font-sans">{rep.strategyVersion} ({rep.direction})</div>
                      </td>
                      <td className="p-2.5 text-[9.5px] text-gray-300 font-sans max-w-xs">
                        <span className="bg-gray-800/80 px-1.5 py-0.5 rounded text-amber-300 border border-gray-700">
                          {rep.filterReason}
                        </span>
                      </td>
                      <td className="p-2.5 text-gray-300">
                        ${rep.entryPrice.toFixed(2)}
                        <div className="text-[8px] text-gray-500 font-sans">
                          SL: ${rep.stopLoss.toFixed(1)} | TP: ${rep.target.toFixed(1)}
                        </div>
                      </td>
                      <td className="p-2.5 text-emerald-400 font-bold">
                        +{rep.maxFavourableExcursionPct.toFixed(1)}%
                      </td>
                      <td className="p-2.5 text-rose-400 font-bold">
                        {rep.maxAdverseExcursionPct.toFixed(1)}%
                      </td>
                      <td className="p-2.5">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                          rep.status === 'COMPLETED'
                            ? rep.wouldHaveWon
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                              : 'bg-rose-950 text-rose-300 border border-rose-500/40'
                            : 'bg-blue-950 text-blue-300 border border-blue-500/40 animate-pulse'
                        }`}>
                          {rep.simulatedExitReason} ({rep.simulatedPnLPct >= 0 ? '+' : ''}{rep.simulatedPnLPct}%)
                        </span>
                      </td>
                      <td className="p-2.5">
                        {rep.status === 'COMPLETED' ? (
                          rep.wouldHaveWon ? (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 font-sans font-bold border border-amber-500/40">
                              ⚠️ Alpha Filtered
                            </span>
                          ) : (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 font-sans font-bold border border-emerald-500/40">
                              ✓ Saved Capital
                            </span>
                          )
                        ) : (
                          <span className="text-[9px] text-gray-400 font-sans">Observing live ticks...</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {counterfactuals.length === 0 ? (
              <div className="p-8 text-center text-gray-500 text-xs">
                No closed trades observed yet in this session. When positions close, post-exit price action is tracked here to evaluate trailing stops.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#111827] text-gray-400 text-[10px] uppercase border-b border-gray-800">
                    <th className="p-2.5">Symbol</th>
                    <th className="p-2.5">Actual Exit</th>
                    <th className="p-2.5">Actual P&amp;L</th>
                    <th className="p-2.5">Post-Exit Run (MFE)</th>
                    <th className="p-2.5">Post-Exit Dump (MAE)</th>
                    <th className="p-2.5">Counterfactual Diagnostic Assessment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60 font-mono">
                  {counterfactuals.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-900/40 transition-colors">
                      <td className="p-2.5">
                        <div className="font-bold text-white">{c.symbol}</div>
                        <div className="text-[8.5px] text-purple-400 font-sans">{c.strategyVersion}</div>
                      </td>
                      <td className="p-2.5 text-gray-300">
                        ${c.actualExitPrice.toFixed(2)}
                        <div className="text-[8px] text-gray-500 font-sans">{c.actualExitReason}</div>
                      </td>
                      <td className="p-2.5 font-bold">
                        <span className={c.actualExitPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {c.actualExitPnL >= 0 ? '+' : ''}${c.actualExitPnL.toFixed(2)}
                        </span>
                      </td>
                      <td className="p-2.5 text-emerald-400 font-bold">
                        +{c.mfeAfterActualExitPct.toFixed(1)}%
                      </td>
                      <td className="p-2.5 text-rose-400 font-bold">
                        {c.maeAfterActualExitPct.toFixed(1)}%
                      </td>
                      <td className="p-2.5 font-sans text-gray-300 text-[10px]">
                        <div className="bg-black/30 p-1.5 rounded border border-gray-800">
                          {c.optimalExitAssessment}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
