import React, { useState, useEffect, useMemo } from 'react';
import {
  LayoutDashboard, TrendingUp, MapPin, ShieldCheck, Database, Ban,
  BarChart3, Trophy, Swords, Target, AlertTriangle, CheckCircle, XCircle,
  Activity, ArrowRight, TrendingDown, Scale
} from 'lucide-react';
import { InfoTooltip } from './InfoTooltip';
import { getStoredEmpiricalOutcomes } from '../utils/probabilityCalibrator';
import { subscribeToLearningOutcomes } from '../utils/learningEventBus';
import { computeDashboardData, type DashboardData, type RegimePerf, type StrategyPerf, type ConditionBucket } from '../utils/learningDashboardComputation';
import { buildForwardEvidenceReport, type ForwardEvidenceReport } from '../utils/forwardEvidence';

const REFRESH_INTERVAL_MS = 60_000;

function Metric({ label, value, unit, sufficient = true, warn = false }: {
  label: string; value: string | number; unit?: string; sufficient?: boolean; warn?: boolean;
}) {
  return (
    <div className="flex flex-col items-center p-2 bg-slate-900/80 border border-slate-800 rounded-lg">
      <span className="text-[9px] text-slate-500 uppercase tracking-wider">{label}</span>
      <span className={`text-sm font-black font-mono ${!sufficient ? 'text-slate-600' : warn ? 'text-amber-300' : 'text-slate-200'}`}>
        {!sufficient ? '—' : value}
      </span>
      {unit && sufficient && <span className="text-[8px] text-slate-600">{unit}</span>}
    </div>
  );
}

function SectionHeader({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="flex items-center space-x-1.5 text-[11px] font-black text-slate-300 uppercase">
      {icon}
      <span>{title}</span>
      {subtitle && <span className="text-[9px] text-slate-500 font-normal normal-case ml-1">({subtitle})</span>}
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="p-4 bg-slate-900/70 border border-slate-800 rounded-lg text-center space-y-1 text-xs text-slate-400">
      <Ban size={16} className="mx-auto text-rose-400" />
      <p className="font-bold text-rose-300">INSUFFICIENT_TRUSTED_SAMPLE</p>
      <p className="text-[11px]">{message}</p>
    </div>
  );
}

export const LearningDashboard: React.FC = () => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const unsub = subscribeToLearningOutcomes(() => setTick(t => t + 1));
    const interval = setInterval(() => setTick(t => t + 1), REFRESH_INTERVAL_MS);
    return () => { unsub(); clearInterval(interval); };
  }, []);

  const data: DashboardData = useMemo(() => {
    return computeDashboardData(getStoredEmpiricalOutcomes());
  }, [tick]);

  const forwardEvidence: ForwardEvidenceReport = useMemo(() => {
    return buildForwardEvidenceReport(getStoredEmpiricalOutcomes());
  }, [tick]);

  const { summary, regimePerformance, strategyPerformance, bestConditions, worstConditions, selectedRejected, didLearningHelp } = data;

  return (
    <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-xl space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center space-x-2">
          <LayoutDashboard size={16} className="text-cyan-400" />
          <h3 className="text-xs font-black text-slate-200 uppercase tracking-wider">
            Learning Dashboard — Is MarineDrive Improving?
          </h3>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-[10px] font-mono text-emerald-400">
            {summary.verifiedTrustedN} trusted · {summary.heldOutN} held-out · effective N={summary.effectiveN}
          </span>
          <InfoTooltip
            title="Learning Dashboard"
            content="Read-only research view answering: Is MarineDrive making money? Where? Is evidence trustworthy? Is the Challenger better? Verified (quote+depth proof) AUTO and manual-Shadow outcomes are trusted. Held-out records are excluded from calibration."
            actionRecommendation="Accumulate verified Shadow outcomes during US market hours to fill the dashboard with real evidence."
          />
        </div>
      </div>

      {summary.verifiedTrustedN === 0 ? (
        <EmptyState message="No verified learning-eligible outcomes recorded yet." />
      ) : (
        <>
          {/* ── Top Summary ── */}
          <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
            <Metric label="Verified" value={summary.verifiedTrustedN} sufficient={summary.sampleSufficient} />
            <Metric label="Effective N" value={summary.effectiveN} sufficient={summary.sampleSufficient} />
            <Metric label="Sessions" value={summary.uniqueSessions} sufficient={summary.sampleSufficient} />
            <Metric
              label="Net P&L"
              value={`$${summary.netPnlUSD}`}
              sufficient={summary.sampleSufficient}
              warn={summary.netPnlUSD < 0}
            />
            <Metric
              label="Expectancy"
              value={summary.netExpectancyPerTrade}
              unit="R"
              sufficient={summary.sampleSufficient}
              warn={summary.netExpectancyPerTrade < 0}
            />
            <Metric label="Avg R" value={summary.avgRMultiple} unit="R" sufficient={summary.sampleSufficient} />
            <Metric
              label="Profit Factor"
              value={summary.profitFactor !== null ? summary.profitFactor : '—'}
              sufficient={summary.sampleSufficient}
              warn={summary.profitFactor !== null && summary.profitFactor < 1}
            />
            <Metric
              label="Max DD"
              value={summary.maxDrawdownPct > 0 ? `${summary.maxDrawdownPct}R` : '0R'}
              sufficient={summary.sampleSufficient}
              warn={summary.maxDrawdownPct > 5}
            />
            <Metric
              label="ROC/h"
              value={summary.rocPerHour !== null ? `$${summary.rocPerHour}` : 'UNAVAILABLE'}
              sufficient={summary.sampleSufficient}
            />
            <Metric
              label="Slippage"
              value={summary.avgSlippagePct !== null ? `${summary.avgSlippagePct}%` : '—'}
              sufficient={summary.sampleSufficient}
            />
          </div>

          {!summary.sampleSufficient && (
            <p className="text-[10px] text-amber-400 text-center">
              INSUFFICIENT_SAMPLE — N &lt; {30}. Metrics may not be statistically meaningful. Showing available data.
            </p>
          )}

          {/* ── Strategy Performance (Champion vs Challenger) ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Trophy size={12} className="text-amber-400" />} title="Strategy Performance" subtitle="Champion vs Challenger" />
            {strategyPerformance.length === 0 ? (
              <p className="text-[11px] text-slate-500">No strategies with trusted evidence yet.</p>
            ) : (
              <div className="space-y-1.5">
                {strategyPerformance.map((s, idx) => (
                  <StrategyRow key={s.strategyVersion} strategy={s} isChampion={idx === 0} />
                ))}
              </div>
            )}
          </div>

          {/* ── Regime Performance ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<MapPin size={12} className="text-amber-400" />} title="Regime Performance" subtitle="trusted outcomes per regime" />
            {regimePerformance.length === 0 ? (
              <p className="text-[11px] text-slate-500">No regime-tagged outcomes.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[10px] font-mono">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-800">
                      <th className="text-left py-1 px-2">Regime</th>
                      <th className="text-right py-1 px-2">Trusted N</th>
                      <th className="text-right py-1 px-2">Effective N</th>
                      <th className="text-right py-1 px-2">Avg R</th>
                      <th className="text-right py-1 px-2">Expectancy</th>
                      <th className="text-right py-1 px-2">Win %</th>
                      <th className="text-right py-1 px-2">Net P&L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regimePerformance.map(r => (
                      <tr key={r.regime} className={`border-b border-slate-800/50 ${!r.hasEnoughData ? 'opacity-50' : ''}`}>
                        <td className="py-1 px-2 text-slate-300">{regimeLabel(r.regime)}</td>
                        <td className="text-right py-1 px-2">{r.trustedN}</td>
                        <td className="text-right py-1 px-2">{r.effectiveN}</td>
                        <td className={`text-right py-1 px-2 ${r.avgR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{r.avgR}</td>
                        <td className={`text-right py-1 px-2 ${r.expectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{r.expectancy}R</td>
                        <td className="text-right py-1 px-2">{r.winRatePct}%</td>
                        <td className={`text-right py-1 px-2 ${r.netPnlUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>${r.netPnlUSD}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── Best / Worst Conditions ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <ConditionColumn
              title="Best Conditions"
              icon={<TrendingUp size={12} className="text-emerald-400" />}
              conditions={bestConditions}
              variant="best"
            />
            <ConditionColumn
              title="Worst Conditions"
              icon={<TrendingDown size={12} className="text-rose-400" />}
              conditions={worstConditions}
              variant="worst"
            />
          </div>

          {/* ── Selected vs Rejected (Counterfactual) ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader
              icon={<Scale size={12} className="text-cyan-400" />}
              title="Selected vs Rejected"
              subtitle="counterfactual comparison"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono">
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Selected N</span>
                <span className="text-slate-200 font-black">{selectedRejected.selectedN}</span>
              </div>
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Selected Expectancy</span>
                <span className={`font-black ${selectedRejected.selectedExpectancy !== null && selectedRejected.selectedExpectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {selectedRejected.selectedExpectancy !== null ? `${selectedRejected.selectedExpectancy}R` : '—'}
                </span>
              </div>
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Rejected (COUNTERFACTUAL) N</span>
                <span className="text-slate-200 font-black">{selectedRejected.rejectedN}</span>
              </div>
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Rejected (COUNTERFACTUAL) Exp.</span>
                <span className={`font-black ${selectedRejected.rejectedCounterfactualExpectancy !== null && selectedRejected.rejectedCounterfactualExpectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {selectedRejected.rejectedCounterfactualExpectancy !== null ? `${selectedRejected.rejectedCounterfactualExpectancy}R` : '—'}
                </span>
              </div>
            </div>
            {selectedRejected.opportunityCostR !== null && (
              <div className="flex items-center space-x-2 text-[10px]">
                <span className="text-slate-500">Opportunity Cost:</span>
                <span className={`font-mono font-bold ${selectedRejected.opportunityCostR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {selectedRejected.opportunityCostR >= 0 ? '+' : ''}{selectedRejected.opportunityCostR}R
                </span>
                <span className="text-[9px] text-slate-600">(selected − rejected expectancy)</span>
              </div>
            )}
            {!selectedRejected.hasEnoughData && selectedRejected.selectedN > 0 && (
              <p className="text-[10px] text-amber-400">
                INSUFFICIENT_SAMPLE — Need ≥5 selected and ≥5 rejected outcomes for meaningful comparison.
              </p>
            )}
          </div>

          {/* ── Did Learning Help? ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader
              icon={<Activity size={12} className="text-purple-400" />}
              title="Did Learning Help?"
              subtitle="learning-adjusted decisions"
            />
            <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Decisions Changed</span>
                <span className="text-slate-200 font-black">{didLearningHelp.decisionsChanged}</span>
              </div>
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Outcome Improved?</span>
                <span className={`font-black ${
                  didLearningHelp.changedOutcomesImproved === true ? 'text-emerald-300'
                  : didLearningHelp.changedOutcomesImproved === false ? 'text-rose-300'
                  : 'text-slate-500'
                }`}>
                  {didLearningHelp.changedOutcomesImproved === true ? 'YES'
                    : didLearningHelp.changedOutcomesImproved === false ? 'NO'
                    : '—'}
                </span>
              </div>
              <div className="p-2 bg-slate-800/60 rounded border border-slate-700">
                <span className="text-slate-500 block">Sample Status</span>
                <span className={`font-black ${didLearningHelp.hasEnoughData ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {didLearningHelp.hasEnoughData ? 'SUFFICIENT' : 'INSUFFICIENT_SAMPLE'}
                </span>
              </div>
            </div>
            <p className="text-[10px] text-slate-400">{didLearningHelp.summary}</p>
          </div>

          {/* ── Forward Evidence (research-only) ── */}
          <ForwardEvidenceSection report={forwardEvidence} />

          {/* ── Exploration Coverage ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Database size={12} className="text-cyan-400" />} title="Exploration Coverage" />
            <p className="text-[10px] text-slate-400">
              {strategyPerformance.length} strategy(ies) with trusted evidence · {summary.heldOutN} outcome(s) held out from
              calibration (unverified/off-hours/unknown-regime) · Effective independence: {summary.independenceRatioPct}%.
            </p>
          </div>
        </>
      )}
    </div>
  );
};

function regimeLabel(r: string): string {
  const labels: Record<string, string> = {
    BULLISH_TREND: 'Bullish',
    BEARISH_TREND: 'Bearish',
    CHOPPY_SIDEWAYS: 'Choppy',
    HIGH_VOLATILITY: 'High Vol',
    UNKNOWN: 'Unknown'
  };
  return labels[r] || r;
}

function StrategyRow({ strategy, isChampion }: { strategy: StrategyPerf; isChampion: boolean }) {
  return (
    <div className={`p-2 rounded-lg border space-y-1 ${isChampion ? 'bg-amber-950/20 border-amber-800/40' : 'bg-slate-800/40 border-slate-800'}`}>
      <div className="flex items-center justify-between flex-wrap gap-1">
        <div className="flex items-center space-x-2">
          {isChampion ? <Trophy size={12} className="text-amber-400" /> : <Swords size={12} className="text-purple-400" />}
          <span className="text-[11px] font-black text-slate-200">{strategy.strategyVersion}</span>
          {isChampion && (
            <span className="px-1.5 py-0.5 rounded bg-amber-900/40 text-amber-300 text-[8px] font-bold border border-amber-800/40">
              CHAMPION
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-slate-400">
        <span>N={strategy.sampleSizeN}</span>
        <span>eff={strategy.effectiveN}</span>
        <span className={strategy.netExpectancyR >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
          R{strategy.netExpectancyR}
        </span>
        {strategy.profitFactor !== null && (
          <span className={strategy.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}>
            PF={strategy.profitFactor}
          </span>
        )}
        <span>Win {strategy.winRatePct}%</span>
        <span className={strategy.netPnlUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
          ${strategy.netPnlUSD}
        </span>
        {strategy.rocPerHour !== null && <span>ROC/hr=${strategy.rocPerHour}</span>}
        {strategy.maxDrawdownPct > 0 && (
          <span className={strategy.maxDrawdownPct > 5 ? 'text-rose-300' : 'text-slate-400'}>
            DD={strategy.maxDrawdownPct}R
          </span>
        )}
        <span className={strategy.hasOutOfSampleConfirmation ? 'text-emerald-300' : 'text-amber-300'}>
          OOS:{strategy.hasOutOfSampleConfirmation ? '✓' : '✗'}
        </span>
      </div>
    </div>
  );
}

function ConditionColumn({ title, icon, conditions, variant }: {
  title: string; icon: React.ReactNode; conditions: ConditionBucket[]; variant: 'best' | 'worst';
}) {
  return (
    <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
      <SectionHeader icon={icon} title={title} />
      {conditions.length === 0 ? (
        <p className="text-[10px] text-slate-500">No conditions with sufficient sample.</p>
      ) : (
        <div className="space-y-1">
          {conditions.map((c, i) => (
            <div key={`${c.dimension}-${c.label}-${i}`} className={`p-1.5 rounded text-[10px] font-mono flex items-center justify-between ${!c.hasEnoughData ? 'opacity-50' : ''}`}>
              <div className="flex items-center space-x-1.5">
                <span className="text-slate-500">{c.dimension}:</span>
                <span className="text-slate-300">{c.label}</span>
              </div>
              <div className="flex items-center space-x-2">
                <span className="text-slate-500">N={c.sampleN}</span>
                <span className={c.expectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                  {c.expectancy}R
                </span>
                <span className="text-slate-400">{c.winRatePct}%</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ForwardEvidenceSection({ report }: { report: ForwardEvidenceReport }) {
  return (
    <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
      <SectionHeader
        icon={<BarChart3 size={12} className="text-cyan-400" />}
        title="Forward Evidence"
        subtitle="research-only · never gates execution"
      />

      {/* Trend alignment */}
      <div className="space-y-1">
        <span className="text-[10px] text-slate-500 font-mono">Trend alignment (vs prevailing regime)</span>
        {report.trendAlignment.length === 0 ? (
          <p className="text-[10px] text-slate-500">No trusted outcomes to align yet.</p>
        ) : (
          <div className="space-y-1">
            {report.trendAlignment.map((t) => (
              <div key={t.alignment} className={`flex items-center justify-between p-1.5 rounded text-[10px] font-mono ${!t.hasEnoughData ? 'opacity-50' : ''}`}>
                <span className={`font-bold ${t.alignment === 'ALIGNED' ? 'text-emerald-300' : t.alignment === 'COUNTER_TREND' ? 'text-rose-300' : 'text-slate-400'}`}>
                  {t.alignment.replace('_', ' ')}
                </span>
                <span className="text-slate-400">N={t.n} · win {t.winRatePct}% · {t.avgR}R</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Execution quality */}
      <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
        <div className="p-1.5 bg-slate-800/50 rounded border border-slate-700">
          <span className="text-slate-500 block">Avg slippage</span>
          <span className="text-slate-200 font-black">
            {report.executionQuality.avgSlippagePct !== null ? `${report.executionQuality.avgSlippagePct}%` : '—'}
          </span>
        </div>
        <div className="p-1.5 bg-slate-800/50 rounded border border-slate-700">
          <span className="text-slate-500 block">Avg spread</span>
          <span className="text-slate-200 font-black">
            {report.executionQuality.avgSpreadPct !== null ? `${report.executionQuality.avgSpreadPct}%` : '—'}
          </span>
        </div>
      </div>
      {!report.executionQuality.hasEnoughData && (
        <p className="text-[9px] text-amber-400">INSUFFICIENT_SAMPLE — need ≥5 verified fills for execution-quality evidence.</p>
      )}

      {/* Strategy deterioration */}
      {report.strategyDeterioration.length > 0 && (
        <div className="space-y-1">
          <span className="text-[10px] text-slate-500 font-mono">Strategy deterioration (older vs recent)</span>
          {report.strategyDeterioration.map((d) => (
            <div key={d.strategyVersion} className="flex items-center justify-between p-1.5 rounded text-[10px] font-mono bg-slate-800/40 border border-slate-800">
              <span className="text-slate-300 font-bold">{d.strategyVersion}</span>
              <span className="text-slate-400">
                {d.olderExpectancy !== null ? `old ${d.olderExpectancy}R` : '—'} → {d.recentExpectancy !== null ? `recent ${d.recentExpectancy}R` : '—'}
              </span>
              <span className={d.deteriorated ? 'text-rose-300 font-bold' : 'text-slate-400'}>
                {d.deteriorated ? 'DETERIORATING' : 'stable'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
