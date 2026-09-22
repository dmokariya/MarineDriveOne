import React, { useState, useEffect, useMemo } from 'react';
import {
  LayoutDashboard, TrendingUp, MapPin, ShieldCheck, Database, Ban,
  BarChart3, Trophy, Swords, Target, AlertTriangle, CheckCircle, XCircle,
  Activity, ArrowRight, TrendingDown, Scale
} from 'lucide-react';
import { InfoTooltip } from './InfoTooltip';
import { getStoredEmpiricalOutcomes } from '../utils/probabilityCalibrator';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { evaluateChallengerPromotion } from '../utils/championEvaluation';
import { classifyMarineDriveEvidence } from '../utils/shadowEvidence';
import { subscribeToLearningOutcomes } from '../utils/learningEventBus';
import { computeDashboardData, type DashboardData, type ConditionBucket } from '../utils/learningDashboardComputation';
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
  const [serverOutcomes, setServerOutcomes] = useState<any[] | null>(null);

  useEffect(() => {
    const unsub = subscribeToLearningOutcomes(() => setTick(t => t + 1));
    let cancelled=false;
    const refresh=async()=>{try{const res=await fetch('/api/evidence/outcomes',{headers:getTerminalAuthHeaders()});if(!res.ok)return;const body=await res.json();if(!cancelled&&Array.isArray(body?.outcomes))setServerOutcomes(body.outcomes)}catch{}};
    void refresh();
    const interval = setInterval(() => { setTick(t => t + 1); void refresh(); }, REFRESH_INTERVAL_MS);
    return () => { cancelled=true; unsub(); clearInterval(interval); };
  }, []);

  const data: DashboardData = useMemo(() => {
    return computeDashboardData(serverOutcomes ?? getStoredEmpiricalOutcomes());
  }, [tick, serverOutcomes]);

  const forwardEvidence: ForwardEvidenceReport = useMemo(() => {
    return buildForwardEvidenceReport(serverOutcomes ?? getStoredEmpiricalOutcomes());
  }, [tick, serverOutcomes]);

  const { summary, regimePerformance, strategyPerformance, bestConditions, worstConditions, selectedRejected, didLearningHelp } = data;
  const provenance = useMemo(()=>{const rows=serverOutcomes ?? getStoredEmpiricalOutcomes();const counts={FORWARD_SIMULATED:0,PAPER_PROVIDER_FILLED:0,LIVE_PROVIDER_FILLED:0,HELD_OUT:0};for(const o of rows)counts[classifyMarineDriveEvidence(o)]++;return counts},[tick,serverOutcomes]);
  const entryExitDiagnosis=useMemo(()=>{const rows=(serverOutcomes ?? getStoredEmpiricalOutcomes()).filter((o:any)=>Number.isFinite(o.maxFavourableExcursionPct)&&Number.isFinite(o.maxAdverseExcursionPct));const by=new Map<string,any[]>();for(const o of rows){const k=o.strategyVersion||'UNKNOWN';by.set(k,[...(by.get(k)||[]),o])}return [...by.entries()].map(([strategyVersion,x])=>{const mfe=x.reduce((s,o)=>s+Number(o.maxFavourableExcursionPct),0)/x.length,mae=x.reduce((s,o)=>s+Math.abs(Number(o.maxAdverseExcursionPct)),0)/x.length;const realized=x.reduce((s,o)=>s+((Number(o.exitPrice)-Number(o.entryPrice))/Math.max(.000001,Number(o.entryPrice))*(o.evidenceProof?.direction==='SELL'?-1:1)*100),0)/x.length;return{strategyVersion,n:x.length,mfe,mae,entry:x.length<5?'UNKNOWN':mfe>mae?'GOOD':'WEAK',exit:x.length<5?'UNKNOWN':mfe>0&&realized/mfe>=.5?'GOOD':'WEAK'}}).sort((a,b)=>b.n-a.n).slice(0,12)},[tick,serverOutcomes]);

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

          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Database size={12} className="text-cyan-400" />} title="Evidence Provenance" subtitle="never mix simulated and provider-filled evidence silently" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]"><Metric label="Forward simulated" value={provenance.FORWARD_SIMULATED}/><Metric label="Alpaca paper fills" value={provenance.PAPER_PROVIDER_FILLED}/><Metric label="Alpaca live fills" value={provenance.LIVE_PROVIDER_FILLED}/><Metric label="Held out" value={provenance.HELD_OUT}/></div>
          </div>
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Target size={12} className="text-cyan-400" />} title="Entry vs Exit Diagnosis" subtitle="MFE/MAE vs realized capture" />
            {entryExitDiagnosis.length===0?<p className="text-[10px] text-slate-500">Collecting path evidence.</p>:<div className="space-y-1">{entryExitDiagnosis.map(x=><div key={x.strategyVersion} className="grid grid-cols-6 gap-2 border-t border-slate-800 py-1 text-[10px]"><span className="col-span-2">{x.strategyVersion}</span><span>N={x.n}</span><span>MFE {x.mfe.toFixed(1)} / MAE {x.mae.toFixed(1)}</span><span>ENTRY {x.entry}</span><span>EXIT {x.exit}</span></div>)}</div>}
          </div>

          {/* ── Strategy Performance ── */}
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Trophy size={12} className="text-amber-400" />} title="Strategy Performance" subtitle="trusted outcomes per strategy" />
            {strategyPerformance.length === 0 ? (
              <p className="text-[11px] text-slate-500">No strategies with trusted evidence yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[10px] font-mono">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-800">
                      <th className="text-left py-1 px-2">Strategy</th>
                      <th className="text-right py-1 px-2">Trades</th>
                      <th className="text-right py-1 px-2">Win%</th>
                      <th className="text-right py-1 px-2">Net P&amp;L</th>
                      <th className="text-right py-1 px-2">Expectancy</th>
                      <th className="text-right py-1 px-2">Profit factor</th>
                      <th className="text-right py-1 px-2">Avg win</th>
                      <th className="text-right py-1 px-2">Avg loss</th>
                      <th className="text-right py-1 px-2">Max DD</th>
                      <th className="text-right py-1 px-2">Eff N</th>
                      <th className="text-right py-1 px-2">Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {strategyPerformance.map((s, idx) => {
                      const isChampion = idx === 0;
                      return (
                        <tr key={s.strategyVersion} className={`border-b border-slate-800/50 ${isChampion ? 'bg-amber-950/10' : ''}`}>
                          <td className="py-1 px-2 text-slate-300 flex items-center space-x-1">
                            {isChampion ? <Trophy size={10} className="text-amber-400" /> : <Swords size={10} className="text-purple-400" />}
                            <span>{s.strategyVersion}</span>
                          </td>
                          <td className="text-right py-1 px-2">{s.sampleSizeN}</td>
                          <td className="text-right py-1 px-2">{s.winRatePct}%</td>
                          <td className={`text-right py-1 px-2 ${s.netPnlUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>${s.netPnlUSD}</td>
                          <td className={`text-right py-1 px-2 ${s.netExpectancyR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{s.netExpectancyR}R</td>
                          <td className={`text-right py-1 px-2 ${s.profitFactor !== null && s.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}`}>
                            {s.profitFactor !== null ? s.profitFactor : '—'}
                          </td>
                          <td className="text-right py-1 px-2 text-emerald-300">{s.avgWinUSD !== 0 ? `$${s.avgWinUSD}` : '—'}</td>
                          <td className="text-right py-1 px-2 text-rose-300">{s.avgLossUSD !== 0 ? `$${Math.abs(s.avgLossUSD)}` : '—'}</td>
                          <td className={`text-right py-1 px-2 ${s.maxDrawdownPct > 5 ? 'text-rose-300' : ''}`}>{s.maxDrawdownPct}R</td>
                          <td className="text-right py-1 px-2">{s.effectiveN}</td>
                          <td className={`text-right py-1 px-2 ${
                            s.evidenceTier === 'CONFIDENT' ? 'text-emerald-300' : s.evidenceTier === 'PROVISIONAL' ? 'text-amber-300' : 'text-slate-500'
                          }`}>{s.evidenceTier}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
            <SectionHeader icon={<Swords size={12} className="text-purple-400" />} title="Champion / Challenger Evidence" subtitle="research-only; explicit approval required" />
            {strategyPerformance.length < 2 ? <p className="text-[10px] text-slate-500">Need evidence from at least two strategies before comparison.</p> :
              <div className="space-y-1">{strategyPerformance.slice(1,8).map((s,i)=>{const d=evaluateChallengerPromotion(s.challengerEvidence,i+2);return <div key={s.strategyVersion} className="flex flex-wrap justify-between gap-2 rounded border border-slate-800 p-2 text-[10px]"><span>{s.strategyVersion}</span><span className={d.decision==='CHALLENGER_ELIGIBLE_FOR_APPROVAL'?'text-emerald-300':'text-slate-400'}>{d.lifecycleStage} · {d.decision} · {d.approvalState}</span></div>})}</div>}
            <p className="text-[9px] text-slate-500">No automatic promotion. A challenger can only become approval-ready after the existing sample, multi-day, out-of-sample, walk-forward, drawdown, regime and capital-efficiency gates.</p>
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
