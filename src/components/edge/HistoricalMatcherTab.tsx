import React from 'react';
import { HistoricalMatcherResult, DestructiveSetupCondition, RealizedEvidenceLog } from '../../types';
import { Sparkles, XCircle, CheckCircle2, History } from 'lucide-react';

interface HistoricalMatcherTabProps {
  knnMatch: HistoricalMatcherResult;
  destructiveCatalog: DestructiveSetupCondition[];
  realizedLogs: RealizedEvidenceLog[];
}

export const HistoricalMatcherTab: React.FC<HistoricalMatcherTabProps> = ({
  knnMatch,
  destructiveCatalog,
  realizedLogs
}) => {
  return (
    <div className="space-y-4">
      {/* 1. Nearest Neighbor Historical Matcher (KNN) */}
      <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-3">
        <div className="flex items-center justify-between border-b border-gray-800 pb-2">
          <div className="flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Pillar 3: Nearest Neighbor Historical Pattern Matcher (K=30)
            </h4>
          </div>
          <span className="text-[10px] text-gray-400">
            Searched past trading sessions for Euclidean feature matches
          </span>
        </div>

        {knnMatch.matchedSetups.length === 0 ? (
          <div className="p-4 text-center text-gray-500 text-xs">
            No statistically significant historical matches found. Minimum similarity threshold: 60%.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {knnMatch.matchedSetups.slice(0, 8).map((match) => (
              <div key={match.record.id} className="bg-gray-900/60 p-2.5 rounded border border-gray-800 space-y-1.5 text-[10.5px]">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-white">{match.record.timestamp.split(' ')[0]}</span>
                  <span className="bg-blue-950 text-blue-300 font-mono text-[9px] px-1.5 py-0.2 rounded border border-blue-500/30">
                    {match.similarityScorePct}% Match
                  </span>
                </div>
                <div className="text-gray-400 font-mono text-[9.5px]">
                  {match.record.symbol} • {match.record.vector.timeOfDayBucket.replace(/_/g, ' ')}
                </div>
                <div className="flex justify-between items-center pt-1 border-t border-gray-800/80">
                  <span className="text-gray-400">Outcome:</span>
                  <span className={`font-black font-mono ${match.record.returnR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {match.record.outcome} ({match.record.returnR >= 0 ? '+' : ''}{match.record.returnR}R)
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 bg-black/40 p-2.5 rounded border border-gray-800 text-[11px] font-mono">
          <div>
            <span className="text-gray-400">Sample Size (N): </span>
            <span className="text-white font-bold">{knnMatch.sampleSize}</span>
          </div>
          <div>
            <span className="text-gray-400">Historical Win Rate: </span>
            <span className="text-emerald-400 font-bold">
              {knnMatch.isStatisticallySignificant ? `${knnMatch.historicalWinRatePct}%` : 'Suppressed (N < 10)'}
            </span>
          </div>
          <div>
            <span className="text-gray-400">Expected Value: </span>
            <span className={`font-bold ${(knnMatch.expectancyInR || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {knnMatch.isStatisticallySignificant ? `${(knnMatch.expectancyInR || 0) >= 0 ? '+' : ''}${knnMatch.expectancyInR} R` : 'N/A'}
            </span>
          </div>
          <div>
            <span className="text-gray-400">Statistical Confidence: </span>
            <span className="text-cyan-300 font-bold">{knnMatch.statisticalConfidencePct}%</span>
          </div>
        </div>
      </div>

      {/* 2. Setup Combination Library & Destruction Blacklist */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Approved High-Win Combination Matrix */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2">
          <div className="flex items-center space-x-2 border-b border-gray-800 pb-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Approved Regime Setups (EV &gt; +0.35R)
            </h4>
          </div>
          <div className="space-y-2">
            <div className="bg-gray-900/60 p-2.5 rounded border border-emerald-500/20 text-[10.5px]">
              <div className="flex justify-between items-center mb-1">
                <span className="font-bold text-white text-xs">EMA &amp; VWAP Pullback Trend</span>
                <span className="bg-emerald-950 text-emerald-300 px-1.5 py-0.2 rounded text-[9px] font-bold border border-emerald-500/40">
                  APPROVED
                </span>
              </div>
              <div className="flex justify-between text-gray-400 font-mono text-[9.5px]">
                <span>Win Rate: <strong className="text-emerald-400">72.4%</strong> (N=142)</span>
                <span>EV: <strong className="text-cyan-300">+0.64R</strong></span>
                <span>Profit Factor: <strong className="text-white">2.45</strong></span>
              </div>
              <p className="text-gray-400 text-[10px] mt-1">Multi-timeframe aligned pullback to rising 9/21 EMA and VWAP in persistent trend regime.</p>
            </div>
            <div className="bg-gray-900/60 p-2.5 rounded border border-emerald-500/20 text-[10.5px]">
              <div className="flex justify-between items-center mb-1">
                <span className="font-bold text-white text-xs">Breakout-Retest Expansion</span>
                <span className="bg-emerald-950 text-emerald-300 px-1.5 py-0.2 rounded text-[9px] font-bold border border-emerald-500/40">
                  APPROVED
                </span>
              </div>
              <div className="flex justify-between text-gray-400 font-mono text-[9.5px]">
                <span>Win Rate: <strong className="text-emerald-400">68.0%</strong> (N=98)</span>
                <span>EV: <strong className="text-cyan-300">+0.51R</strong></span>
                <span>Profit Factor: <strong className="text-white">2.18</strong></span>
              </div>
              <p className="text-gray-400 text-[10px] mt-1">Successful retest of PDH/ORB with institutional volume confirmation (RVOL &gt; 1.5x).</p>
            </div>
          </div>
        </div>

        {/* Destructive Setup Blacklist */}
        <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2">
          <div className="flex items-center space-x-2 border-b border-gray-800 pb-2">
            <XCircle className="w-4 h-4 text-rose-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Destructive Blacklist (Autotrader Hard-Blocked)
            </h4>
          </div>
          <div className="space-y-2 max-h-[190px] overflow-y-auto pr-1">
            {destructiveCatalog.map((combo) => (
              <div key={combo.id} className="bg-rose-950/20 p-2.5 rounded border border-rose-500/30 text-[10.5px]">
                <div className="flex justify-between items-center mb-1">
                  <span className="font-bold text-rose-300 text-xs">{combo.name}</span>
                  <span className="bg-rose-950 text-rose-400 px-1.5 py-0.2 rounded text-[9px] font-black border border-rose-500/50">
                    HARD BLOCKED
                  </span>
                </div>
                <div className="flex justify-between text-gray-400 font-mono text-[9.5px]">
                  <span>Win Rate: <strong className="text-rose-400">{combo.historicalWinRatePct}%</strong> (N={combo.historicalSampleSize})</span>
                  <span>EV: <strong className="text-rose-400">{combo.historicalExpectancyR}R</strong></span>
                  <span>Profit Factor: <strong className="text-rose-400">{combo.profitFactor.toFixed(2)}</strong></span>
                </div>
                <p className="text-rose-200/80 text-[10px] mt-1">{combo.description}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Realized Slippage & Execution Friction Journal */}
      <div className="bg-[#0B0F19] border border-gray-800 rounded p-3 space-y-2">
        <div className="flex items-center justify-between border-b border-gray-800 pb-2">
          <div className="flex items-center space-x-2">
            <History className="w-4 h-4 text-blue-400" />
            <h4 className="font-bold text-xs uppercase tracking-wider text-white">
              Realized Friction &amp; Dynamic Slippage Evidence Journal
            </h4>
          </div>
          <span className="text-[10px] text-gray-400">
            Real vs Signal Quote Differences tracked continuously
          </span>
        </div>

        {realizedLogs.length === 0 ? (
          <div className="p-4 text-center text-gray-500 text-xs">
            No executed trades recorded yet in the journal.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[10.5px] border-collapse font-mono">
              <thead>
                <tr className="bg-[#111827] text-gray-400 text-[9px] uppercase border-b border-gray-800">
                  <th className="p-1.5">Date</th>
                  <th className="p-1.5">Symbol</th>
                  <th className="p-1.5">Side</th>
                  <th className="p-1.5">Slippage</th>
                  <th className="p-1.5">Entry Px</th>
                  <th className="p-1.5">Exit Px</th>
                  <th className="p-1.5">Taxes &amp; Costs</th>
                  <th className="p-1.5">Realized R</th>
                  <th className="p-1.5">Net Realized PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {realizedLogs.map((rec) => (
                  <tr key={rec.id} className="hover:bg-gray-900/40">
                    <td className="p-1.5 text-gray-400">{rec.timestamp.split(' ')[0]}</td>
                    <td className="p-1.5 font-bold text-white">{rec.symbol}</td>
                    <td className="p-1.5">
                      <span className={`px-1 rounded text-[8.5px] font-bold ${rec.direction === 'BUY' ? 'bg-emerald-950 text-emerald-300' : 'bg-rose-950 text-rose-300'}`}>
                        {rec.direction}
                      </span>
                    </td>
                    <td className="p-1.5 text-gray-300">{rec.slippagePct.toFixed(2)}%</td>
                    <td className="p-1.5 text-gray-300">${rec.actualFillPrice.toFixed(2)}</td>
                    <td className="p-1.5 text-white font-bold">${rec.exitPrice.toFixed(2)}</td>
                    <td className="p-1.5 text-blue-400">${rec.transactionCostsINR.toFixed(2)}</td>
                    <td className={`p-1.5 font-mono ${rec.realizedRMultiple >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {rec.realizedRMultiple >= 0 ? '+' : ''}{rec.realizedRMultiple.toFixed(2)}R
                    </td>
                    <td className={`p-1.5 font-black ${rec.realizedPnlINR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {rec.realizedPnlINR >= 0 ? '+' : ''}${rec.realizedPnlINR.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
