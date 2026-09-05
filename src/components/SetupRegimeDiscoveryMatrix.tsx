import React, { useState, useEffect } from 'react';
import { MarketRegime, SetupRegimePerformance } from '../types';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { 
  Compass, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  TrendingUp, 
  BarChart3, 
  Filter, 
  Sliders,
  ShieldCheck,
  Zap,
  RefreshCw,
  Database
} from 'lucide-react';

interface SetupRegimeDiscoveryMatrixProps {
  currentRegime?: MarketRegime;
  onSelectSetup?: (setupId: string) => void;
}

interface LearningHealthGroup {
  origin?: string;
  strategyVersion: string;
  underlying: string;
  instrumentType: string;
  optionType: string;
  positionSide: string;
  expiryClass: string;
  marketRegime: string;
  sampleSize: number;
  status: 'UNCALIBRATED' | 'PRELIMINARY' | 'VALIDATED';
  tradesUntilNextStage: number;
}

export const SetupRegimeDiscoveryMatrix: React.FC<SetupRegimeDiscoveryMatrixProps> = ({
  currentRegime = 'UNKNOWN',
  onSelectSetup
}) => {
  const [filterRegime, setFilterRegime] = useState<string>('ALL');
  const [minSampleFilter, setMinSampleFilter] = useState<number>(0);
  const [matrixData, setMatrixData] = useState<SetupRegimePerformance[]>([]);
  const [evidenceCounts, setEvidenceCounts] = useState({
    recorded: 0,
    trusted: 0,
    calibrationEligible: 0,
    excluded: 0,
    dimensionIncomplete: 0,
    unverified: 0,
    manual: 0,
    unknownRegime: 0,
    offHours: 0,
    incompleteProof: 0
  });
  const [learningGroups, setLearningGroups] = useState<LearningHealthGroup[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchEmpiricalMatrix = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/evidence/regime-matrix', {
        headers: getTerminalAuthHeaders()
      });
      if (!res.ok) {
        setErrorMsg(`Failed to fetch empirical regime evidence matrix (HTTP ${res.status}: ${res.statusText})`);
        return;
      }
      const json = await res.json();
      if (json.success && Array.isArray(json.matrix)) {
        setMatrixData(json.matrix);
        setEvidenceCounts({
          recorded: json.totalRecordedTrades || 0,
          trusted: json.trustedLearningTrades || 0,
          calibrationEligible: json.calibrationEligibleTrades || 0,
          excluded: json.excludedTrades || 0,
          dimensionIncomplete: json.dimensionIncompleteTrades || 0,
          unverified: json.exclusionBreakdown?.unverified || 0,
          manual: json.exclusionBreakdown?.manual || 0,
          unknownRegime: json.exclusionBreakdown?.unknownRegime || 0,
          offHours: json.exclusionBreakdown?.offHours || 0,
          incompleteProof: json.exclusionBreakdown?.incompleteProof || 0
        });
        setLearningGroups(Array.isArray(json.learningGroups) ? json.learningGroups : []);
      } else {
        setErrorMsg(json.message || 'Failed to fetch empirical regime evidence matrix.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Network error fetching trade evidence.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmpiricalMatrix();
  }, []);

  const filteredData = matrixData.filter(item => {
    if (filterRegime !== 'ALL' && item.regime !== filterRegime) return false;
    if (item.sampleTradesCount < minSampleFilter) return false;
    return true;
  });

  return (
    <div id="setup-regime-discovery-container" className="space-y-4 text-slate-200">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-900/90 border border-slate-800 rounded-xl">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-wide flex items-center gap-2">
              Setup-to-Regime Discovery Matrix
              <span className="px-2 py-0.5 rounded text-xs font-semibold bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                Active Regime: {currentRegime}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              Only verified, classified outcomes influence this matrix; sample maturity is not out-of-sample validation or Live approval.
            </p>
          </div>
        </div>

        {/* Filter Controls & Refresh */}
        <div className="flex items-center gap-2 text-xs">
          <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 font-mono">
            <Database className="w-3.5 h-3.5 text-cyan-400" />
            <span>Recorded {evidenceCounts.recorded}</span>
          </div>
          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono">
            Trusted {evidenceCounts.trusted}
          </div>
          <div
            className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono"
            title={`Unverified: ${evidenceCounts.unverified}; Manual: ${evidenceCounts.manual}; Unknown regime: ${evidenceCounts.unknownRegime}`}
          >
            Excluded {evidenceCounts.excluded}
          </div>

          <select 
            value={filterRegime} 
            onChange={(e) => setFilterRegime(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-medium"
          >
            <option value="ALL">All Market Regimes</option>
            <option value="BULLISH_TREND">Bullish Trend</option>
            <option value="BEARISH_TREND">Bearish Trend</option>
            <option value="CHOPPY_SIDEWAYS">Choppy / Sideways</option>
            <option value="HIGH_VOLATILITY">High Volatility</option>
            <option value="UNKNOWN">Unknown / Unclassified</option>
          </select>

          <button
            onClick={fetchEmpiricalMatrix}
            disabled={isLoading}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition disabled:opacity-50"
            title="Refresh Empirical Matrix"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Error / Alert banner */}
      {errorMsg && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-amber-300 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <section className="p-4 bg-slate-950/70 border border-slate-800 rounded-xl space-y-3" aria-label="Learning health">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white">Learning Health</h3>
            <p className="text-xs text-slate-400">Only calibration-eligible evidence can change future signal probabilities.</p>
          </div>
          <div className="text-xs font-mono text-slate-300">
            Recorded {evidenceCounts.recorded} → Trusted {evidenceCounts.trusted} → Usable {evidenceCounts.calibrationEligible}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          {[
            ['Unverified', evidenceCounts.unverified],
            ['Manual', evidenceCounts.manual],
            ['Unknown regime', evidenceCounts.unknownRegime],
            ['Off-hours', evidenceCounts.offHours],
            ['Incomplete proof', evidenceCounts.incompleteProof],
            ['Missing dimensions', evidenceCounts.dimensionIncomplete]
          ].map(([label, count]) => (
            <div key={String(label)} className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
              <div className="text-slate-500">{label}</div>
              <div className="text-amber-300 font-bold font-mono">{count}</div>
            </div>
          ))}
        </div>

        {learningGroups.length === 0 ? (
          <div className="text-xs text-amber-300 border border-amber-500/20 bg-amber-500/5 rounded-lg p-3">
            No calibration-eligible evidence groups yet. Trades may be recorded, but none can currently train a matching setup.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-800 rounded-lg">
            <table className="w-full min-w-[900px] text-xs">
              <thead className="bg-slate-900 text-slate-400">
                <tr>{['Strategy', 'Underlying', 'Instrument', 'CE/PE', 'Side', 'Expiry', 'Regime', 'Sample', 'Learning status'].map(label => <th key={label} className="px-2 py-2 text-left">{label}</th>)}</tr>
              </thead>
              <tbody>
                {learningGroups.map(group => (
                  <tr key={[group.origin, group.strategyVersion, group.underlying, group.optionType, group.positionSide, group.expiryClass, group.marketRegime].join('-')} className="border-t border-slate-800 text-slate-300">
                    <td className="px-2 py-2 font-mono">{group.strategyVersion} · {group.origin || 'UNKNOWN'}</td><td className="px-2 py-2">{group.underlying}</td>
                    <td className="px-2 py-2">{group.instrumentType}</td><td className="px-2 py-2">{group.optionType}</td>
                    <td className="px-2 py-2">{group.positionSide}</td><td className="px-2 py-2">{group.expiryClass}</td>
                    <td className="px-2 py-2">{group.marketRegime}</td><td className="px-2 py-2 font-bold">N={group.sampleSize}</td>
                    <td className={`px-2 py-2 font-bold ${group.status === 'VALIDATED' ? 'text-emerald-400' : group.status === 'PRELIMINARY' ? 'text-amber-300' : 'text-slate-400'}`}>
                      {group.status === 'VALIDATED' ? 'SAMPLE MATURE — NOT LIVE APPROVAL' : group.status}{group.tradesUntilNextStage > 0 ? ` · ${group.tradesUntilNextStage} to next stage` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Grid Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredData.map((item, idx) => {
          const isCurrentRegimeMatch = item.regime === currentRegime;
          const hasSufficientEvidence = item.sampleTradesCount >= 30;

          return (
            <div 
              key={`${item.setupId}-${item.regime}-${idx}`}
              className={`p-4 rounded-xl border transition-all ${
                isCurrentRegimeMatch
                  ? 'border-indigo-500/50 bg-slate-900/90 ring-1 ring-indigo-500/30 shadow-lg'
                  : 'border-slate-800/80 bg-slate-950/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">{item.setupName}</span>
                    {isCurrentRegimeMatch && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] bg-indigo-500 text-white font-bold">
                        LIVE MATCH
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-slate-400 font-mono">Regime: {item.regime}</span>
                </div>
                
                {/* Status Badge */}
                {item.sampleTradesCount === 0 || item.status === 'INSUFFICIENT_DATA' ? (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> Insufficient Evidence
                  </span>
                ) : item.status === 'OPTIMAL' ? (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approved Edge
                  </span>
                ) : item.status === 'PROHIBITED' ? (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center gap-1">
                    <XCircle className="w-3.5 h-3.5" /> Auto-Suppressed
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Sub-Optimal
                  </span>
                )}
              </div>

              {/* Metrics Breakdown */}
              <div className="grid grid-cols-4 gap-2 mt-3 pt-3 border-t border-slate-800/80 font-mono text-center">
                <div className="bg-slate-900/40 p-2 rounded">
                  <span className="text-[10px] text-slate-400 block font-sans">Win Rate</span>
                  <span className={`text-sm font-bold ${
                    item.sampleTradesCount === 0 
                      ? 'text-slate-500' 
                      : item.winRatePct >= 60 
                        ? 'text-emerald-400' 
                        : item.winRatePct <= 45 
                          ? 'text-rose-400' 
                          : 'text-slate-300'
                  }`}>
                    {item.sampleTradesCount === 0 ? '—' : `${item.winRatePct.toFixed(1)}%`}
                  </span>
                </div>
                <div className="bg-slate-900/40 p-2 rounded">
                  <span className="text-[10px] text-slate-400 block font-sans">Expectancy</span>
                  <span className={`text-sm font-bold ${
                    item.sampleTradesCount === 0 
                      ? 'text-slate-500' 
                      : item.expectancyR > 0 
                        ? 'text-emerald-400' 
                        : 'text-rose-400'
                  }`}>
                    {item.sampleTradesCount === 0 ? '—' : `${item.expectancyR >= 0 ? '+' : ''}${item.expectancyR.toFixed(2)}R`}
                  </span>
                </div>
                <div className="bg-slate-900/40 p-2 rounded">
                  <span className="text-[10px] text-slate-400 block font-sans">Profit Factor</span>
                  <span className={`text-sm font-bold ${item.sampleTradesCount === 0 ? 'text-slate-500' : 'text-indigo-300'}`}>
                    {item.sampleTradesCount === 0 ? '—' : item.profitFactor.toFixed(2)}
                  </span>
                </div>
                <div className="bg-slate-900/40 p-2 rounded">
                  <span className="text-[10px] text-slate-400 block font-sans">Evidence Sample</span>
                  <span className={`text-sm font-bold ${item.sampleTradesCount === 0 ? 'text-amber-400' : 'text-slate-200'}`}>
                    N={item.sampleTradesCount}
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                {item.sampleTradesCount > 0 ? (
                  <span>Avg Win: <strong className="text-emerald-400 font-mono">${(item.avgWinINR || 0).toLocaleString('en-US')}</strong> | Avg Loss: <strong className="text-rose-400 font-mono">${(item.avgLossINR || 0).toLocaleString('en-US')}</strong></span>
                ) : (
                  <span className="text-slate-500 text-[11px]">No confirmed trade outcomes in this regime.</span>
                )}
                {hasSufficientEvidence && item.isRecommendedInRegime && (
                  <span className="text-emerald-400 font-medium flex items-center gap-1 text-[11px]">
                    <Zap className="w-3 h-3" /> Autotrader Ready
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
