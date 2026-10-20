import React, { useMemo } from 'react';
import { useCanonicalEvidence } from '../../hooks/useCanonicalEvidence.js';
import {
  buildRegimeInstrumentDiagnostics,
  type DiagnosticInstrument
} from '../../utils/regimeInstrumentDiagnostics.js';
import type { EmpiricalTradeOutcome } from '../../utils/probabilityCalibrator.js';

const instrumentLabel = (i: DiagnosticInstrument): string =>
  i === 'CE' ? 'CALL (bull)' : i === 'PE' ? 'PUT (bear)' : i === 'EQUITY_LONG' ? 'EQ LONG' : i === 'EQUITY_SHORT' ? 'EQ SHORT' : 'UNKNOWN';

const instrumentClass = (i: DiagnosticInstrument): string =>
  i === 'CE' || i === 'EQUITY_LONG'
    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
    : i === 'PE' || i === 'EQUITY_SHORT'
      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
      : 'bg-slate-700/40 text-slate-300 border border-slate-600/50';

export const RegimeInstrumentPanel: React.FC = () => {
  const { outcomes, ready } = useCanonicalEvidence(6000);
  const report = useMemo(
    () => buildRegimeInstrumentDiagnostics((outcomes ?? []) as EmpiricalTradeOutcome[]),
    [outcomes]
  );

  return (
    <section className="bg-[#111827] border border-[#1F2937] rounded-sm p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-black uppercase tracking-widest text-slate-300">Regime × Instrument Expectancy</span>
          <span className="text-[9px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
            RESEARCH ONLY · mayAlterTrading:false
          </span>
        </div>
        <span className="text-[10px] text-slate-500">
          trusted {report.trustedRows} · excluded {report.excludedRows}
        </span>
      </div>
      <p className="text-[10px] text-slate-400">
        Shows whether calls, puts, equity longs or equity shorts actually worked in each regime. Descriptive only — it never re-ranks or blocks a trade.
      </p>
      {!ready ? (
        <div className="text-[11px] text-slate-500">Loading canonical regime evidence…</div>
      ) : report.buckets.length === 0 ? (
        <div className="text-[11px] text-slate-500">No trusted regime × instrument evidence yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-slate-500 uppercase text-left border-b border-slate-800">
                {['Regime', 'Expression', 'N', 'Win %', 'Net P&L', 'Avg R', 'PF'].map((h) => (
                  <th key={h} className="px-2 py-1 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.buckets.map((b) => (
                <tr key={`${b.regime}|${b.instrument}`} className="border-b border-slate-800/60 hover:bg-slate-900/40">
                  <td className="px-2 py-1 text-slate-300">{b.regime}</td>
                  <td className="px-2 py-1">
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${instrumentClass(b.instrument)}`}>{instrumentLabel(b.instrument)}</span>
                  </td>
                  <td className="px-2 py-1 tabular-nums text-slate-200">{b.n}</td>
                  <td className={`px-2 py-1 tabular-nums ${b.winRatePct >= 50 ? 'text-emerald-300' : 'text-slate-300'}`}>{b.winRatePct}%</td>
                  <td className={`px-2 py-1 tabular-nums ${b.netPnlUSD >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{b.netPnlUSD >= 0 ? '+' : ''}${b.netPnlUSD.toFixed(2)}</td>
                  <td className={`px-2 py-1 tabular-nums ${b.avgR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{b.avgR}</td>
                  <td className={`px-2 py-1 tabular-nums ${b.profitFactor !== null && b.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {b.profitFactor === null ? '∞' : b.profitFactor}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[9px] text-slate-500">{report.caution}</p>
    </section>
  );
};
