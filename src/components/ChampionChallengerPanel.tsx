import React, { useMemo, useState, useEffect } from 'react';
import { Shield, Trophy, Swords, CheckSquare, XSquare, Lock, Info, Activity } from 'lucide-react';
import { InfoTooltip } from './InfoTooltip';
import { isTrustedLearningOutcome } from '../utils/shadowEvidence';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence';
import { isChampionEligible, isFallbackStrategyVersion } from '../utils/championDisplay';
import { subscribeToLearningOutcomes } from '../utils/learningEventBus';
import { evaluateChallengerPromotion, type ChallengerPromotionEvidence } from '../utils/championEvaluation';
import { computeEffectiveSampleSize } from '../utils/effectiveSampleSize';
import { evaluateLearningEligibility, type LearningEligibilityStatus } from '../utils/learningEligibility';

interface StrategyEvidence {
  strategyVersion: string;
  sampleSizeN: number;
  effectiveN: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  netExpectancyR: number;
  grossProfitUSD: number;
  totalCostsUSD: number;
  netProfitUSD: number;
  winRatePct: number;
  avgRMultiple: number;
  avgWinUSD: number;
  avgLossUSD: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  rocPerHour: number | null;
  hasOutOfSampleConfirmation: boolean;
}

type EvidenceTier = 'CONFIDENT' | 'PROVISIONAL' | 'INSUFFICIENT DATA';

/** Maps existing learning-eligibility gates to a display tier. Read-only: reuses
 *  evaluateLearningEligibility thresholds, invents no new ones, and never feeds
 *  a promotion or execution decision. */
function evidenceTierOf(e: StrategyEvidence): { tier: EvidenceTier; status: LearningEligibilityStatus } {
  const eligibility = evaluateLearningEligibility({
    sampleSize: e.sampleSizeN,
    uniqueTradingDays: e.uniqueTradingDays,
    calendarSpanDays: e.calendarSpanDays,
    maxSingleDayContributionPct: e.maxSingleDayContributionPct,
    hasOutOfSampleConfirmation: e.hasOutOfSampleConfirmation
  });
  if (eligibility.mayInfluenceAutoTrader) return { tier: 'CONFIDENT', status: eligibility.status };
  if (eligibility.status === 'PROVISIONAL_SHADOW_ONLY') return { tier: 'PROVISIONAL', status: eligibility.status };
  return { tier: 'INSUFFICIENT DATA', status: eligibility.status };
}

interface Accumulator {
  strategyVersion: string;
  rSum: number;
  pnl: number;
  gross: number;
  costs: number;
  wins: number;
  losses: number;
  days: Set<string>;
  daysByDate: Map<string, number>;
  outcomes: Array<{ r: number; pnl: number; ts: number }>;
}

const REFRESH_INTERVAL_MS = 60_000;

function emptyAccumulator(key: string): Accumulator {
  return {
    strategyVersion: key,
    rSum: 0,
    pnl: 0,
    gross: 0,
    costs: 0,
    wins: 0,
    losses: 0,
    days: new Set(),
    daysByDate: new Map(),
    outcomes: []
  };
}

export const ChampionChallengerPanel: React.FC = () => {
  const [localVotes, setLocalVotes] = useState<Record<string, 'APPROVED' | 'REJECTED'>>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const unsub = subscribeToLearningOutcomes(() => setTick(t => t + 1));
    const interval = setInterval(() => setTick(t => t + 1), REFRESH_INTERVAL_MS);
    return () => { unsub(); clearInterval(interval); };
  }, []);

  // Canonical evidence: operator rows PLUS the server-owned executor's rows.
  // Local storage alone only contains the operator uid's own handful of trades.
  const { outcomes: canonicalOutcomes, ready: evidenceReady } = useCanonicalEvidence(6000);

  const evidence = useMemo((): StrategyEvidence[] => {
    const trusted = (canonicalOutcomes ?? []).filter((o) => isTrustedLearningOutcome(o));
    const byStrategy = new Map<string, Accumulator>();
    for (const o of trusted) {
      const key = o.strategyVersion || 'UNKNOWN';
      const entry = byStrategy.get(key) ?? emptyAccumulator(key);
      const r = Number(o.rMultiple) || 0;
      const net = Number(o.netPnlUSD) || 0;
      const costs = Number(o.costsUSD ?? ((Number(o.grossPnlUSD) || net) - net)) || 0;
      const gross = Number(o.grossPnlUSD ?? (net + costs)) || 0;
      entry.rSum += r;
      entry.pnl += net;
      entry.gross += gross;
      entry.costs += costs;
      if (r > 0) entry.wins++;
      else if (r < 0) entry.losses++;
      if (o.timestampMs) {
        const day = new Date(Number(o.timestampMs)).toISOString().slice(0, 10);
        entry.days.add(day);
        entry.daysByDate.set(day, (entry.daysByDate.get(day) || 0) + 1);
        entry.outcomes.push({ r, pnl: net, ts: Number(o.timestampMs) });
      }
      byStrategy.set(key, entry);
    }
    const out: StrategyEvidence[] = [];
    for (const e of byStrategy.values()) {
      const days = Array.from(e.days);
      const perDay = Array.from(e.daysByDate.values());
      const n = perDay.reduce((s, v) => s + v, 0);
      const span = days.length > 0
        ? Math.max(1, Math.round((new Date(days[days.length - 1]).getTime() - new Date(days[0]).getTime()) / 86400000) + 1)
        : 0;

      const strategyRows = trusted.filter(o => (o.strategyVersion || 'UNKNOWN') === e.strategyVersion);
      const effResult = computeEffectiveSampleSize(strategyRows);

      const winning = e.outcomes.filter(o => o.r > 0);
      const losing = e.outcomes.filter(o => o.r < 0);
      const gw = winning.reduce((s, o) => s + o.r, 0);
      const gl = Math.abs(losing.reduce((s, o) => s + o.r, 0));
      const pf = gl > 0 ? gw / gl : gw > 0 ? Infinity : null;
      const avgWinUSD = winning.length > 0 ? winning.reduce((s, o) => s + o.pnl, 0) / winning.length : 0;
      const avgLossUSD = losing.length > 0 ? losing.reduce((s, o) => s + o.pnl, 0) / losing.length : 0;

      let peakR = 0, cumR = 0, maxDD = 0;
      for (const o of e.outcomes) {
        cumR += o.r;
        if (cumR > peakR) peakR = cumR;
        const dd = peakR - cumR;
        if (dd > maxDD) maxDD = dd;
      }

      let minTs = Infinity, maxTs = -Infinity;
      for (const o of e.outcomes) {
        if (o.ts < minTs) minTs = o.ts;
        if (o.ts > maxTs) maxTs = o.ts;
      }
      const spanMs = maxTs - minTs;
      const spanHrs = spanMs > 0 ? spanMs / 3_600_000 : 1;
      const roc = spanHrs > 0 ? e.pnl / spanHrs : null;

      const oosConfirmed = strategyRows.some(o => Boolean((o as any).outOfSampleConfirmed));

      out.push({
        strategyVersion: e.strategyVersion,
        sampleSizeN: n,
        effectiveN: effResult.effectiveClusters,
        uniqueTradingDays: e.days.size,
        calendarSpanDays: span,
        maxSingleDayContributionPct: n > 0 && perDay.length > 0
          ? +((Math.max(...perDay) / n) * 100).toFixed(1)
          : 0,
        netExpectancyR: n > 0 ? +(e.rSum / n).toFixed(3) : 0,
        grossProfitUSD: +e.gross.toFixed(2),
        totalCostsUSD: +e.costs.toFixed(2),
        netProfitUSD: +e.pnl.toFixed(2),
        winRatePct: n > 0 ? +((e.wins / n) * 100).toFixed(1) : 0,
        avgRMultiple: n > 0 ? +(e.rSum / n).toFixed(3) : 0,
        avgWinUSD: +avgWinUSD.toFixed(2),
        avgLossUSD: +avgLossUSD.toFixed(2),
        profitFactor: pf !== null && isFinite(pf) ? +pf.toFixed(2) : null,
        maxDrawdownPct: maxDD > 0 ? +maxDD.toFixed(2) : 0,
        rocPerHour: roc !== null && isFinite(roc) ? +roc.toFixed(2) : null,
        hasOutOfSampleConfirmation: oosConfirmed
      });
    }
    return out;
  }, [tick, canonicalOutcomes]);

  if (!evidenceReady) {
    return (
      <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-xl space-y-4">
        <PanelHeader />
        <div className="p-4 bg-slate-900/70 border border-slate-800 rounded-lg text-center space-y-1 text-xs text-slate-400">
          <Activity size={16} className="mx-auto text-cyan-400" />
          <p className="font-bold text-cyan-300">SYNCING CANONICAL EVIDENCE…</p>
          <p className="text-[11px]">Reading operator + server-owned Shadow outcomes (never local-only).</p>
        </div>
      </div>
    );
  }

  if (evidence.length === 0) {
    return (
      <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-xl space-y-4">
        <PanelHeader />
        <div className="p-4 bg-slate-900/70 border border-slate-800 rounded-lg text-center space-y-1 text-xs text-slate-400">
          <Lock size={16} className="mx-auto text-amber-400" />
          <p className="font-bold text-amber-300">INSUFFICIENT_TRUSTED_SAMPLE</p>
          <p className="text-[11px]">
            No verified AUTO/manual-Shadow outcomes recorded yet. Research ranking cannot be
            compared honestly with zero trusted evidence.
          </p>
        </div>
      </div>
    );
  }

  const sorted = [...evidence].sort((a, b) => b.netExpectancyR - a.netExpectancyR);
  // A champion must have evidence beyond the INSUFFICIENT tier, and the
  // unstrategized SHADOW_EXPLORATION_V1 fallback bucket can never be champion.
  const champion = sorted.find((c) => isChampionEligible(c.strategyVersion, evidenceTierOf(c).tier)) ?? null;
  const leader = sorted[0];
  const challengers = champion ? sorted.filter((c) => c !== champion) : sorted;

  return (
    <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-xl space-y-4">
      <PanelHeader />

      <div className="flex items-center space-x-2 text-[10px] text-emerald-400 justify-end">
        <Shield size={12} />
        <span>researchOnly · mayAlterTrading:false · promotion is NEVER auto-persisted</span>
      </div>

      {/* Champion highlight */}
      {champion ? (
        <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg flex items-start space-x-2">
          <Trophy size={14} className="text-amber-400 mt-0.5 shrink-0" />
          <div className="text-[11px] text-slate-300 space-y-0.5">
            <p className="font-black text-amber-300 text-xs">Current research-leader: {champion.strategyVersion}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-slate-400">
              <span>N={champion.sampleSizeN}</span>
              <span>eff={champion.effectiveN}</span>
              <span className="text-emerald-300">R{champion.netExpectancyR}</span>
              {champion.profitFactor !== null && (
                <span className={champion.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}>PF={champion.profitFactor}</span>
              )}
              <span>Win {champion.winRatePct}%</span>
              <span className={champion.grossProfitUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}>gross ${champion.grossProfitUSD}</span>
              <span className="text-amber-300/80">fees ${Math.abs(champion.totalCostsUSD)}</span>
              <span className={champion.netProfitUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}>net ${champion.netProfitUSD}</span>
              {champion.rocPerHour !== null && <span>ROC/hr=${champion.rocPerHour}</span>}
              <span>DD={champion.maxDrawdownPct}R</span>
              <span className={champion.hasOutOfSampleConfirmation ? 'text-emerald-300' : 'text-amber-300'}>OOS:{champion.hasOutOfSampleConfirmation ? '✓' : '✗'}</span>
            </div>
            <p className="text-[10px] text-slate-500">Champion status is a research readout, not a persisted promotion.</p>
          </div>
        </div>
      ) : (
        <div className="p-3 bg-slate-900/70 border border-slate-700 rounded-lg flex items-start space-x-2">
          <Trophy size={14} className="text-slate-500 mt-0.5 shrink-0" />
          <div className="text-[11px] text-slate-300 space-y-0.5">
            <p className="font-black text-slate-200 text-xs">No eligible champion yet</p>
            <p className="text-[10px] text-slate-400">
              Strongest observed: <span className="font-mono">{leader.strategyVersion}</span> (N={leader.sampleSizeN},
              tier={evidenceTierOf(leader).tier}). A champion requires more than INSUFFICIENT evidence, and the
              unstrategized fallback bucket can never be champion.
            </p>
          </div>
        </div>
      )}

      {/* Strategy performance table */}
      <div className="overflow-x-auto">
        <table className="w-full text-[10px] font-mono">
          <thead>
            <tr className="text-slate-500 border-b border-slate-800">
              <th className="text-left py-1 px-2">Strategy</th>
              <th className="text-right py-1 px-2">N</th>
              <th className="text-right py-1 px-2">Win%</th>
              <th className="text-right py-1 px-2">Gross P&amp;L</th>
              <th className="text-right py-1 px-2" title="US regulatory fees/taxes (SEC §31, FINRA TAF, OCC clearing) + $0 Alpaca commission">Fees/Tax</th>
              <th className="text-right py-1 px-2">Net P&amp;L</th>
              <th className="text-right py-1 px-2">Net R</th>
              <th className="text-right py-1 px-2">PF</th>
              <th className="text-right py-1 px-2">Avg R</th>
              <th className="text-right py-1 px-2">Avg win</th>
              <th className="text-right py-1 px-2">Avg loss</th>
              <th className="text-right py-1 px-2">ROC/hr</th>
              <th className="text-right py-1 px-2">Max DD</th>
              <th className="text-right py-1 px-2">Eff N</th>
              <th className="text-right py-1 px-2">Evidence</th>
              <th className="text-right py-1 px-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => {
              const isChampionRow = champion ? c.strategyVersion === champion.strategyVersion : false;
              const isLeaderRow = !champion && c === leader;
              const isFallbackRow = isFallbackStrategyVersion(c.strategyVersion);
              const ev: ChallengerPromotionEvidence = {
                modelId: c.strategyVersion,
                name: c.strategyVersion,
                sampleSizeN: c.sampleSizeN,
                uniqueTradingDays: c.uniqueTradingDays,
                calendarSpanDays: c.calendarSpanDays,
                maxSingleDayContributionPct: c.maxSingleDayContributionPct,
                netExpectancyR: c.netExpectancyR,
                netProfitUSD: c.netProfitUSD,
                hasOutOfSampleConfirmation: c.hasOutOfSampleConfirmation,
                championNetExpectancyR: champion ? champion.netExpectancyR : 0
              };
              const decision = champion && !isChampionRow ? evaluateChallengerPromotion(ev, 1) : null;
              const eligible = decision?.decision === 'CHALLENGER_ELIGIBLE_FOR_APPROVAL';
              const { tier } = evidenceTierOf(c);
              return (
                <tr key={c.strategyVersion} className={`border-b border-slate-800/50 ${isChampionRow ? 'bg-amber-950/10' : isLeaderRow ? 'bg-slate-900/60' : ''}`}>
                  <td className="py-1 px-2 text-slate-300 flex items-center space-x-1">
                    {isChampionRow
                      ? <Trophy size={10} className="text-amber-400" />
                      : isLeaderRow
                        ? <Trophy size={10} className="text-slate-500" />
                        : <Swords size={10} className="text-purple-400" />}
                    <span>{c.strategyVersion}</span>
                    {isFallbackRow && (
                      <span className="px-1 py-0.5 rounded text-[8px] bg-slate-800 text-slate-400 border border-slate-700">FALLBACK BUCKET</span>
                    )}
                  </td>
                  <td className="text-right py-1 px-2">{c.sampleSizeN}</td>
                  <td className="text-right py-1 px-2">{c.winRatePct}%</td>
                  <td className={`text-right py-1 px-2 ${c.grossProfitUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>${c.grossProfitUSD}</td>
                  <td className="text-right py-1 px-2 text-amber-300/80">{c.totalCostsUSD !== 0 ? `-$${Math.abs(c.totalCostsUSD)}` : '—'}</td>
                  <td className={`text-right py-1 px-2 ${c.netProfitUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>${c.netProfitUSD}</td>
                  <td className={`text-right py-1 px-2 ${c.netExpectancyR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{c.netExpectancyR}</td>
                  <td className={`text-right py-1 px-2 ${c.profitFactor !== null && c.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {c.profitFactor !== null ? c.profitFactor : '—'}
                  </td>
                  <td className="text-right py-1 px-2">{c.avgRMultiple}</td>
                  <td className="text-right py-1 px-2 text-emerald-300">{c.avgWinUSD !== 0 ? `$${c.avgWinUSD}` : '—'}</td>
                  <td className="text-right py-1 px-2 text-rose-300">{c.avgLossUSD !== 0 ? `$${Math.abs(c.avgLossUSD)}` : '—'}</td>
                  <td className="text-right py-1 px-2">{c.rocPerHour !== null ? `$${c.rocPerHour}` : '—'}</td>
                  <td className={`text-right py-1 px-2 ${c.maxDrawdownPct > 5 ? 'text-rose-300' : ''}`}>{c.maxDrawdownPct}R</td>
                  <td className="text-right py-1 px-2">{c.effectiveN}</td>
                  <td className={`text-right py-1 px-2 ${
                    tier === 'CONFIDENT' ? 'text-emerald-300' : tier === 'PROVISIONAL' ? 'text-amber-300' : 'text-slate-500'
                  }`}>{tier}</td>
                  <td className="text-right py-1 px-2">
                    {isChampionRow ? (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-900/40 text-amber-300 border border-amber-800/40">CHAMPION</span>
                    ) : isFallbackRow ? (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-800/60 text-slate-500 border border-slate-700">FALLBACK</span>
                    ) : isLeaderRow ? (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-800/60 text-slate-300 border border-slate-600">LEADER — NO CHAMPION</span>
                    ) : (
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        eligible ? 'bg-emerald-950/40 text-emerald-300 border border-emerald-800/50' : 'bg-slate-800/60 text-slate-400 border border-slate-700'
                      }`}>
                        {eligible ? 'ELIGIBLE' : 'RETAIN'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Per-challenger detail with checklist */}
      <div className="space-y-2">
        {!champion && (
          <p className="text-[11px] text-amber-300">
            No eligible champion yet — the promotion comparison stays disabled until a non-fallback
            strategy has more than INSUFFICIENT evidence.
          </p>
        )}
        {challengers.length === 0 && (
          <p className="text-[11px] text-slate-400">
            No challenger strategy has trusted evidence yet. Explore other strategies in Shadow to
            accumulate comparable samples.
          </p>
        )}
        {champion && challengers.map((c) => {
          const ev: ChallengerPromotionEvidence = {
            modelId: c.strategyVersion,
            name: c.strategyVersion,
            sampleSizeN: c.sampleSizeN,
            uniqueTradingDays: c.uniqueTradingDays,
            calendarSpanDays: c.calendarSpanDays,
            maxSingleDayContributionPct: c.maxSingleDayContributionPct,
            netExpectancyR: c.netExpectancyR,
            netProfitUSD: c.netProfitUSD,
            hasOutOfSampleConfirmation: c.hasOutOfSampleConfirmation,
            championNetExpectancyR: champion.netExpectancyR
          };
          const decision = evaluateChallengerPromotion(ev, 1);
          const vote = localVotes[c.strategyVersion];
          return (
            <div key={c.strategyVersion} className="p-3 bg-slate-900/80 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center space-x-2">
                  <Swords size={14} className="text-purple-400" />
                  <span className="text-xs font-black text-slate-200">{c.strategyVersion}</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    decision.decision === 'CHALLENGER_ELIGIBLE_FOR_APPROVAL'
                      ? 'bg-emerald-950/40 text-emerald-300 border-emerald-800/50'
                      : 'bg-slate-800/60 text-slate-300 border-slate-700'
                  }`}
                >
                  {decision.decision === 'CHALLENGER_ELIGIBLE_FOR_APPROVAL' ? 'ELIGIBLE_FOR_APPROVAL' : 'RETAIN_CHAMPION'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(Object.entries(decision.checklist) as [string, boolean][]).map(([key, passed]) => (
                  <span
                    key={key}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                      key === 'overallEligibleForApproval'
                        ? passed
                          ? 'bg-emerald-900/40 text-emerald-200 border border-emerald-700/50'
                          : 'bg-rose-950/40 text-rose-300 border border-rose-800/50'
                        : passed
                          ? 'bg-slate-800 text-emerald-300'
                          : 'bg-slate-900 text-slate-500 line-through'
                    }`}
                  >
                    {passed ? '✓' : '✗'} {key}
                  </span>
                ))}
              </div>

              <div className="flex items-center space-x-2 pt-1">
                <button
                  onClick={() => setLocalVotes({ ...localVotes, [c.strategyVersion]: 'APPROVED' })}
                  disabled={decision.decision !== 'CHALLENGER_ELIGIBLE_FOR_APPROVAL'}
                  className="px-3 py-1 rounded-md bg-emerald-700/50 hover:bg-emerald-600/60 text-emerald-100 text-[10px] font-bold border border-emerald-700/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors flex items-center space-x-1"
                >
                  <CheckSquare size={12} />
                  <span>{vote === 'APPROVED' ? 'Recorded (local only)' : 'Approve for review'}</span>
                </button>
                <button
                  onClick={() => setLocalVotes({ ...localVotes, [c.strategyVersion]: 'REJECTED' })}
                  className="px-3 py-1 rounded-md bg-rose-700/40 hover:bg-rose-600/50 text-rose-100 text-[10px] font-bold border border-rose-800/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors flex items-center space-x-1"
                >
                  <XSquare size={12} />
                  <span>{vote === 'REJECTED' ? 'Recorded (local only)' : 'Reject'}</span>
                </button>
                <span className="text-[9px] text-slate-500">
                  UI state only — nothing is promoted or persisted here.
                </span>
              </div>
              {decision.reasons.length > 0 && (
                <ul className="text-[10px] text-slate-400 list-disc pl-4 space-y-0.5">
                  {decision.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

function PanelHeader() {
  return (
    <div className="flex items-center justify-between flex-wrap gap-2">
      <div className="flex items-center space-x-2">
        <Trophy size={16} className="text-purple-400" />
        <h3 className="text-xs font-black text-slate-200 uppercase tracking-wider">
          Champion vs Challenger — Is Challenger Better?
        </h3>
      </div>
      <div className="flex items-center space-x-2">
        <Info size={12} className="text-slate-500" />
        <InfoTooltip
          title="Champion/Challenger Research"
          content="Read-only evaluation of trusted (verified, AUTO/manual-Shadow) outcomes. The checklist mirrors the promotion-gate thresholds. Compares N, effective N, net expectancy, profit factor, avg R, ROC/hour, max drawdown, and OOS status. Approve/Reject here only records a local UI vote; it never promotes a challenger to live."
          actionRecommendation="Let Shadow autotrade more strategies so challengers accumulate comparable trusted samples before any approval discussion."
        />
      </div>
    </div>
  );
}
