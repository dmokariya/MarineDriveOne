import React, { useEffect, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

interface AuditLogRow { id: string; timestamp: string; type: string; message: string; symbol?: string; tradingMode?: string; }
interface TelemetrySummary {
  totalSignals: number; approvedCount: number; rejectedCount: number;
  winCount: number; lossCount: number; avgMfePct: number; avgMaePct: number; totalPnlUSD: number;
}
interface TelemetryRecord { id: string; underlying: string; symbol: string; direction: string; status: string; finalPnlUSD?: number; mfePct?: number; maePct?: number; }

/**
 * Read-only view of the operator audit trail and signal-performance telemetry —
 * both were previously stored server-side but never shown. Presentation only.
 */
export const AuditTelemetryPanel: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [summary, setSummary] = useState<TelemetrySummary | null>(null);
  const [records, setRecords] = useState<TelemetryRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const headers = { ...getTerminalAuthHeaders() };
        const [auditRes, telRes] = await Promise.all([
          fetch('/api/data-files/audit-logs?limit=200', { headers }),
          fetch('/api/server/telemetry?limit=100', { headers })
        ]);
        const audit = await auditRes.json().catch(() => null);
        const tele = await telRes.json().catch(() => null);
        if (cancelled) return;
        if (audit?.success && Array.isArray(audit.auditLogs)) setLogs(audit.auditLogs);
        if (tele?.success && tele.data) {
          setSummary(tele.data.summary || null);
          setRecords(Array.isArray(tele.data.records) ? tele.data.records : []);
        }
        if (!audit?.success && !tele?.success) setError('Audit/telemetry endpoints unavailable.');
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Failed to load audit/telemetry.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="space-y-4 text-xs font-mono">
      <div className="text-[11px] text-slate-400">
        Operator audit trail and signal-performance telemetry. Read-only; never affects trading.
        {error && <span className="text-amber-400"> · {error}</span>}
      </div>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Signals" value={summary.totalSignals} />
          <Stat label="Approved / Rejected" value={`${summary.approvedCount} / ${summary.rejectedCount}`} />
          <Stat label="Wins / Losses" value={`${summary.winCount} / ${summary.lossCount}`} />
          <Stat label="Net P&L (USD)" value={`$${summary.totalPnlUSD.toFixed(2)}`} />
        </div>
      )}

      <section>
        <h4 className="text-[11px] uppercase tracking-wider text-cyan-300 font-black mb-1">Audit Trail ({logs.length})</h4>
        <div className="max-h-64 overflow-auto rounded border border-slate-700/50">
          <table className="w-full text-[10px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr><th className="p-1.5 text-left">Time</th><th className="p-1.5 text-left">Type</th><th className="p-1.5 text-left">Message</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {logs.length === 0 && <tr><td className="p-2 text-slate-500" colSpan={3}>{loading ? 'Loading…' : 'No audit events yet.'}</td></tr>}
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-800/40">
                  <td className="p-1.5 text-slate-400 whitespace-nowrap">{new Date(l.timestamp).toLocaleString()}</td>
                  <td className="p-1.5 text-cyan-300 font-bold whitespace-nowrap">{l.type}{l.tradingMode ? ` · ${l.tradingMode}` : ''}</td>
                  <td className="p-1.5 text-slate-300">{l.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h4 className="text-[11px] uppercase tracking-wider text-indigo-300 font-black mb-1">Signal Telemetry ({records.length})</h4>
        <div className="max-h-64 overflow-auto rounded border border-slate-700/50">
          <table className="w-full text-[10px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr><th className="p-1.5 text-left">Underlying</th><th className="p-1.5 text-left">Symbol</th><th className="p-1.5 text-left">Dir</th><th className="p-1.5 text-left">Status</th><th className="p-1.5 text-right">MFE%</th><th className="p-1.5 text-right">MAE%</th><th className="p-1.5 text-right">P&L</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {records.length === 0 && <tr><td className="p-2 text-slate-500" colSpan={7}>{loading ? 'Loading…' : 'No signal telemetry yet.'}</td></tr>}
              {records.map((r) => (
                <tr key={r.id} className="hover:bg-slate-800/40">
                  <td className="p-1.5 text-slate-300">{r.underlying}</td>
                  <td className="p-1.5 text-slate-400">{r.symbol}</td>
                  <td className="p-1.5 text-slate-300">{r.direction}</td>
                  <td className="p-1.5 text-slate-300">{r.status}</td>
                  <td className="p-1.5 text-right text-emerald-400">{(r.mfePct ?? 0).toFixed(2)}</td>
                  <td className="p-1.5 text-right text-rose-400">{(r.maePct ?? 0).toFixed(2)}</td>
                  <td className={`p-1.5 text-right ${(r.finalPnlUSD ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>${(r.finalPnlUSD ?? 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="rounded border border-slate-700/50 bg-slate-900/60 p-2">
    <div className="text-[9px] uppercase tracking-wider text-slate-500">{label}</div>
    <div className="text-sm font-black text-slate-100">{value}</div>
  </div>
);

export default AuditTelemetryPanel;
