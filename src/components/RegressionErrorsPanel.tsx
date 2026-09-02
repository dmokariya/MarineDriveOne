import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { loadDurableRegressionErrors, mirrorMissingRegressionSummaries } from '../services/firestoreRegressionStore';

interface RegressionErrorRecord {
  id: string;
  occurredAt: string;
  source: 'BROWSER' | 'SERVER' | 'API';
  severity: 'WARNING' | 'ERROR';
  message: string;
  context?: string;
  route?: string;
  statusCode?: number;
}

export const RegressionErrorsPanel: React.FC<{ filterQuery?: string }> = ({ filterQuery = '' }) => {
  const [errors, setErrors] = useState<RegressionErrorRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Not loaded');

  const refresh = async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/server/regression-errors?limit=100', { headers: getTerminalAuthHeaders() });
      if (!response.ok) throw new Error(`Regression ledger HTTP ${response.status}`);
      const body = await response.json();
      const records = (body.errors || []) as RegressionErrorRecord[];
      const durable = await mirrorMissingRegressionSummaries(records);
      const detailedById = new Map(records.map((record) => [record.id, record]));
      setErrors(durable.map((record) => ({ ...record, ...detailedById.get(record.id) })));
      setStatus(`${records.length} container records checked; ${durable.length} durable summaries loaded`);
    } catch (error: any) {
      try {
        const durable = await loadDurableRegressionErrors();
        setErrors(durable);
        setStatus(`Container unavailable; showing ${durable.length} durable summaries`);
      } catch {
        setStatus(error?.message || 'Regression ledger unavailable');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);
  const needle = filterQuery.trim().toLowerCase();
  const visible = errors.filter((error) =>
    !needle ||
    `${error.message} ${error.context || ''} ${error.route || ''} ${error.source}`.toLowerCase().includes(needle)
  );

  const renderErrorItem = (error: RegressionErrorRecord) => (
    <div key={error.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex gap-2">
          <AlertTriangle
            size={15}
            className={error.severity === 'ERROR' ? 'text-rose-400' : 'text-amber-400'}
          />
          <div>
            <div className="font-bold text-slate-200">{error.message}</div>
            <div className="mt-1 text-[10px] text-slate-500">
              {error.source}
              {error.route ? ` · ${error.route}` : ''}
              {error.statusCode ? ` · HTTP ${error.statusCode}` : ''}
            </div>
          </div>
        </div>
        <time className="shrink-0 text-[10px] text-slate-500">
          {new Date(error.occurredAt).toLocaleString()}
        </time>
      </div>
      {error.context && (
        <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-black/30 p-2 text-[10px] text-slate-400">
          {error.context}
        </pre>
      )}
    </div>
  );

  if (visible.length === 0) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-rose-800/50 bg-rose-950/20 p-3">
          <div>
            <div className="text-xs font-black uppercase tracking-wider text-rose-300">Regression Error Ledger</div>
            <p className="mt-1 text-[11px] text-slate-400">
              {status}. Firestore stores redacted summaries only; detailed context remains terminal-authenticated.
            </p>
          </div>
          <button
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white disabled:opacity-50"
            title="Refresh errors"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 py-12 text-center text-xs text-slate-500">
          No recorded regression errors.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-xl border border-rose-800/50 bg-rose-950/20 p-3">
        <div>
          <div className="text-xs font-black uppercase tracking-wider text-rose-300">Regression Error Ledger</div>
          <p className="mt-1 text-[11px] text-slate-400">
            {status}. Firestore stores redacted summaries only; detailed context remains terminal-authenticated.
          </p>
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white disabled:opacity-50"
          title="Refresh errors"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {visible.map(renderErrorItem)}
    </div>
  );
};
