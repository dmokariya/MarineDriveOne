import React, { useState, useEffect } from 'react';
import { ShieldCheck, RefreshCw, Clock, CheckCircle2, XCircle, AlertTriangle, HelpCircle, PenLine } from 'lucide-react';
import { getTerminalAuthHeaders } from '../utils/authSession';

interface VerificationRecipeSummary {
  id: string;
  title: string;
  whatMustBeProven: string;
  manualProofRequired: boolean;
  manualProofReason?: string;
  status: string;
  passesRequired: number;
  passesCompleted: number;
  levels: string[];
  lastEvaluation: {
    status: string;
    checks: Array<{ checkId: string; description: string; status: string; summary: string }>;
    operatorSignedOff: boolean;
    evaluatedAt: string;
  } | null;
}

const STATUS_STYLE: Record<string, { label: string; cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  VERIFIED: { label: 'VERIFIED', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', Icon: CheckCircle2 },
  VERIFIED_DEGRADED: { label: 'DEGRADED', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', Icon: AlertTriangle },
  FIXED_UNVERIFIED: { label: 'AWAITING PROOF', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', Icon: Clock },
  WAITING: { label: 'WAITING', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', Icon: Clock },
  UNAVAILABLE: { label: 'UNAVAILABLE', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', Icon: AlertTriangle },
  FAIL: { label: 'FAIL', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', Icon: XCircle }
};

const CHECK_STYLE: Record<string, string> = {
  PASS: 'text-emerald-400',
  FAIL: 'text-rose-400',
  WAITING: 'text-slate-400',
  UNAVAILABLE: 'text-rose-400'
};

export const RuntimeVerificationPanel: React.FC = () => {
  const [recipes, setRecipes] = useState<VerificationRecipeSummary[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchState = async () => {
    try {
      const res = await fetch('/api/verification', { headers: getTerminalAuthHeaders() });
      if (!res.ok) { setError(`Verification unavailable (HTTP ${res.status}).`); return; }
      const json = await res.json();
      setRecipes(json.recipes || []);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to read verification state.');
    }
  };

  useEffect(() => { void fetchState(); }, []);

  const runDueChecks = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/verification/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() }
      });
      const json = await res.json();
      if (!res.ok) { setError(json.error || `Run failed (HTTP ${res.status}).`); return; }
      setSummary(json.summary || {});
      await fetchState();
    } catch (err: any) {
      setError(err?.message || 'Failed to run verification.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-[#0B132B] border border-cyan-500/20 rounded-xl p-4 space-y-3 text-slate-200 text-xs font-mono">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-cyan-400" />
          <h3 className="font-bold text-white text-sm uppercase tracking-wider">Runtime Verification</h3>
          <span className="text-[10px] text-slate-500">read-only · observational</span>
        </div>
        <button
          onClick={runDueChecks}
          disabled={loading}
          className="px-3 py-1.5 rounded bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-300 font-bold text-[11px] flex items-center gap-1.5 disabled:opacity-50 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Running…' : 'Run due checks'}
        </button>
      </div>

      {error && (
        <div className="p-2 bg-rose-500/10 border border-rose-500/30 rounded text-rose-300">{error}</div>
      )}

      {Object.keys(summary).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(summary).map(([k, v]) => (
            <span key={k} className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
              {k}: <b>{v}</b>
            </span>
          ))}
        </div>
      )}

      <div className="space-y-2 max-h-[26rem] overflow-y-auto">
        {recipes.map((r) => {
          const st = STATUS_STYLE[r.status] || STATUS_STYLE.FIXED_UNVERIFIED;
          const Icon = st.Icon;
          return (
            <div key={r.id} className="border border-slate-800 rounded-lg p-3 bg-slate-900/40">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">{r.id}</span>
                    <span className="text-slate-400">{r.title}</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">{r.whatMustBeProven}</p>
                  {r.passesRequired > 1 && (
                    <p className="text-[9px] text-amber-400/80 mt-0.5">
                      {r.passesCompleted}/{r.passesRequired} distinct trading-day passes
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-bold uppercase flex items-center gap-1 ${st.cls}`}>
                    <Icon className="w-3 h-3" />
                    {st.label}
                  </span>
                  {r.levels.length > 0 && (
                    <span className="text-[8px] text-slate-600">{r.levels.join(' · ')}</span>
                  )}
                </div>
              </div>

              {r.manualProofRequired && (
                <div className="mt-1.5 flex items-start gap-1 text-[10px] text-amber-300/80">
                  <PenLine className="w-3 h-3 shrink-0 mt-0.5" />
                  <span>Manual proof required{r.manualProofReason ? `: ${r.manualProofReason}` : ''}</span>
                </div>
              )}

              {r.lastEvaluation && (
                <ul className="mt-2 space-y-1">
                  {r.lastEvaluation.checks.map((c) => (
                    <li key={c.checkId} className="flex items-start gap-1.5 text-[10px]">
                      <span className={`font-bold uppercase w-20 shrink-0 ${CHECK_STYLE[c.status] || 'text-slate-400'}`}>{c.status}</span>
                      <span className="text-slate-400 leading-snug">{c.description} — {c.summary}</span>
                    </li>
                  ))}
                  <li className="text-[9px] text-slate-600 pt-1">
                    evaluated {new Date(r.lastEvaluation.evaluatedAt).toLocaleString()}
                    {r.lastEvaluation.operatorSignedOff ? ' · operator signed off' : ''}
                  </li>
                </ul>
              )}
              {!r.lastEvaluation && (
                <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-500">
                  <HelpCircle className="w-3 h-3" /> Never evaluated — run due checks.
                </div>
              )}
            </div>
          );
        })}
        {recipes.length === 0 && !error && (
          <div className="text-slate-500">No verification recipes registered.</div>
        )}
      </div>
    </div>
  );
};
