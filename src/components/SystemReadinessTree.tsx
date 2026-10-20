import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import { useCanonicalEvidence } from '../hooks/useCanonicalEvidence';
import type { ReconciliationReport } from '../utils/brokerReconciliation';
import { getTerminalAuthHeaders } from '../utils/authSession';
import {
  buildReadinessTree,
  flattenReadinessTree,
  type ReadinessNode,
  type ReadinessOwner,
  type ReadinessStatus
} from '../utils/readinessTree';

interface SystemReadinessTreeProps {
  quoteSource: string;
  lastQuoteSyncTime: string;
  liveQuotes: Record<string, any>;
  priceErrorCount: number;
  quotaErrorCount: number;
  shadowOrderCount: number;
  rejectedTradeCount: number;
  exportFileCount: number;
  reconciliationReport: ReconciliationReport | null;
}

interface RemoteEvidence {
  serverHealthy: boolean | null;
  instrumentCount: number | null;
  riskStateAvailable: boolean;
  killSwitchActive: boolean | null;
  regressionErrorCount: number | null;
  alpacaConnected: boolean | null;
}

const STATUS_META: Record<ReadinessStatus, { label: string; className: string; icon: React.ReactNode }> = {
  VERIFIED: { label: 'Verified', className: 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300', icon: <CheckCircle2 size={14} /> },
  PARTIAL: { label: 'Partial', className: 'border-amber-500/40 bg-amber-950/30 text-amber-300', icon: <ShieldAlert size={14} /> },
  BLOCKED: { label: 'Blocked', className: 'border-rose-500/50 bg-rose-950/30 text-rose-300', icon: <AlertOctagon size={14} /> },
  UNCHECKED: { label: 'Unchecked', className: 'border-slate-600 bg-slate-900 text-slate-400', icon: <CircleHelp size={14} /> }
};

const OWNER_META: Record<ReadinessOwner, { label: string; className: string }> = {
  ENGINEERING: { label: 'Codex', className: 'border-sky-500/40 bg-sky-950/40 text-sky-300' },
  PREVIEW: { label: 'preview environment', className: 'border-violet-500/40 bg-violet-950/40 text-violet-300' },
  USER: { label: 'You', className: 'border-orange-500/40 bg-orange-950/40 text-orange-300' },
  SHARED: { label: 'Shared', className: 'border-cyan-500/40 bg-cyan-950/40 text-cyan-300' }
};

const ReadinessCard: React.FC<{
  node: ReadinessNode;
  expanded: boolean;
  onToggle: () => void;
}> = ({ node, expanded, onToggle }) => {
  const status = STATUS_META[node.status];
  const owner = OWNER_META[node.owner];
  const isBranch = Boolean(node.children?.length);

  return (
    <div className={`rounded-xl border ${status.className}`}>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-2 p-3 text-left">
        <span className="shrink-0">{status.icon}</span>
        {isBranch && (expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />)}
        <span className="min-w-0 flex-1 text-xs font-black text-slate-100">{node.title}</span>
        {node.blocksLive && <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[8px] font-black text-rose-300">LIVE BLOCKER</span>}
        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${owner.className}`}>{owner.label}</span>
        <span className="hidden text-[9px] font-bold uppercase sm:inline">{status.label}</span>
      </button>

      {expanded && (
        <div className="space-y-2 border-t border-white/10 px-3 py-2.5 text-[10px] leading-relaxed">
          <div><span className="font-black text-slate-300">Evidence: </span><span className="text-slate-400">{node.evidence}</span></div>
          <div><span className="font-black text-amber-300">Next action: </span><span className="text-slate-300">{node.action}</span></div>
          <div><span className="font-black text-cyan-300">How to verify: </span><span className="text-slate-400">{node.verification}</span></div>
        </div>
      )}
    </div>
  );
};

export const SystemReadinessTree: React.FC<SystemReadinessTreeProps> = ({
  quoteSource,
  lastQuoteSyncTime,
  liveQuotes,
  priceErrorCount,
  quotaErrorCount,
  shadowOrderCount,
  rejectedTradeCount,
  exportFileCount,
  reconciliationReport
}) => {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  const [remote, setRemote] = useState<RemoteEvidence>({
    serverHealthy: null,
    instrumentCount: null,
    riskStateAvailable: false,
    killSwitchActive: null,
    regressionErrorCount: null,
    alpacaConnected: null
  });
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['market-data', 'learning', 'risk', 'persistence', 'deployment', 'live']));
  const [ownerFilter, setOwnerFilter] = useState<ReadinessOwner | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<ReadinessStatus | 'ALL'>('ALL');

  const refreshRemoteEvidence = async () => {
    setLoading(true);
    const next: RemoteEvidence = {
      serverHealthy: null,
      instrumentCount: null,
      riskStateAvailable: false,
      killSwitchActive: null,
      regressionErrorCount: null,
      alpacaConnected: null
    };

    const [healthResult, instrumentResult, riskResult, regressionResult, alpacaResult] = await Promise.allSettled([
      fetch('/api/health').then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))),
      // Real Alpaca instrument (option-contract) endpoint — replaces the removed
      // Zerodha `/api/zerodha/instruments-status` route, which never existed in
      // this US/Alpaca build and made this readiness check always fail.
      fetch('/api/alpaca/options/contracts?underlying_symbols=SPY&limit=5', { headers: getTerminalAuthHeaders() }).then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))),
      fetch('/api/server/risk-state').then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))),
      fetch('/api/server/regression-errors?limit=100', { headers: getTerminalAuthHeaders() }).then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))),
      // Alpaca account connectivity — replaces the fork's dead Zerodha session
      // check, which could never clear in this US/Alpaca build.
      fetch('/api/alpaca/account', { headers: getTerminalAuthHeaders() }).then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
    ]);

    next.serverHealthy = healthResult.status === 'fulfilled' && healthResult.value?.status === 'ok';
    if (instrumentResult.status === 'fulfilled') next.instrumentCount = Array.isArray(instrumentResult.value?.contracts) ? instrumentResult.value.contracts.length : 0;
    if (riskResult.status === 'fulfilled' && riskResult.value?.riskState) {
      next.riskStateAvailable = true;
      next.killSwitchActive = Boolean(riskResult.value.riskState.isServerKillSwitchActive);
    }
    if (regressionResult.status === 'fulfilled') next.regressionErrorCount = (regressionResult.value?.errors || []).length;
    if (alpacaResult.status === 'fulfilled') next.alpacaConnected = alpacaResult.value?.account?.status === 'ACTIVE';
    setRemote(next);
    setLoading(false);
  };

  useEffect(() => { void refreshRemoteEvidence(); }, []);

  const tree = useMemo(() => buildReadinessTree({
    ...remote,
    isAlpacaConnected: remote.alpacaConnected === true,
    quoteSource,
    lastQuoteSyncTime,
    quotesCount: Object.keys(liveQuotes).length,
    priceErrorCount,
    quotaErrorCount,
    shadowOrderCount,
    rejectedTradeCount,
    exportFileCount,
    firestoreDurability: localStorage.getItem('marinedrive_firestore_durability_status') || 'UNKNOWN',
    firestoreContinuity: localStorage.getItem('marinedrive_firestore_continuity_status') || 'UNKNOWN',
    reconciliationReport,
    empiricalOutcomes: canonicalOutcomes ?? []
  }), [remote, quoteSource, lastQuoteSyncTime, liveQuotes, priceErrorCount, quotaErrorCount, shadowOrderCount, rejectedTradeCount, exportFileCount, reconciliationReport, canonicalOutcomes]);

  const allNodes = flattenReadinessTree(tree);
  const counts = (['VERIFIED', 'PARTIAL', 'BLOCKED', 'UNCHECKED'] as ReadinessStatus[]).reduce<Record<ReadinessStatus, number>>((result, status) => {
    result[status] = allNodes.filter((node) => node.status === status).length;
    return result;
  }, { VERIFIED: 0, PARTIAL: 0, BLOCKED: 0, UNCHECKED: 0 });

  const filteredTree = tree.filter((branch) => {
    const branchNodes = flattenReadinessTree([branch]);
    return branchNodes.some((node) => (
      (ownerFilter === 'ALL' || node.owner === ownerFilter) &&
      (statusFilter === 'ALL' || node.status === statusFilter)
    ));
  });

  const toggle = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-950/30 via-slate-950 to-violet-950/30 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-cyan-200">MarineDrive System Readiness Decision Tree</h3>
            <p className="mt-1 max-w-3xl text-[11px] text-slate-400">Green requires evidence. Grey means nobody has verified it yet. This view diagnoses known and detectable conditions; it does not promise that unknown bugs do not exist.</p>
          </div>
          <button type="button" onClick={() => void refreshRemoteEvidence()} disabled={loading} className="flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-950/50 px-2.5 py-1.5 text-[10px] font-black text-cyan-200 disabled:opacity-50">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh evidence
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(STATUS_META) as ReadinessStatus[]).map((status) => (
            <button key={status} type="button" onClick={() => setStatusFilter(statusFilter === status ? 'ALL' : status)} className={`rounded-lg border p-2 text-left ${STATUS_META[status].className} ${statusFilter === status ? 'ring-2 ring-white/40' : ''}`}>
              <div className="flex items-center gap-1.5 text-[9px] font-black uppercase">{STATUS_META[status].icon}{STATUS_META[status].label}</div>
              <div className="mt-1 text-lg font-black">{counts[status]}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['ALL', 'ENGINEERING', 'PREVIEW', 'USER', 'SHARED'] as const).map((owner) => (
          <button key={owner} type="button" onClick={() => setOwnerFilter(owner)} className={`rounded border px-2 py-1 text-[9px] font-black uppercase ${owner === 'ALL' ? 'border-slate-600 text-slate-300' : OWNER_META[owner].className} ${ownerFilter === owner ? 'ring-2 ring-white/30' : 'opacity-70'}`}>
            {owner === 'ALL' ? 'All owners' : OWNER_META[owner].label}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {filteredTree.map((root) => (
          <div key={root.id} className="rounded-2xl border border-slate-700 bg-slate-950/50 p-2.5">
            <ReadinessCard node={root} expanded={expanded.has(root.id)} onToggle={() => toggle(root.id)} />
            {expanded.has(root.id) && root.children && (
              <div className="ml-3 mt-2 space-y-2 border-l border-slate-700 pl-3">
                {root.children
                  .filter((node) => (ownerFilter === 'ALL' || node.owner === ownerFilter) && (statusFilter === 'ALL' || node.status === statusFilter))
                  .map((node) => <ReadinessCard key={node.id} node={node} expanded={expanded.has(node.id)} onToggle={() => toggle(node.id)} />)}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
