import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Cpu,
  Loader2,
  Play,
  PlugZap,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { getTerminalAuthHeaders, getTerminalIdentityStatus, getOperatorAuthHeaders } from '../utils/authSession';
import { runEmergencyStopFlow } from '../utils/emergencyStop';
import { emitKillSwitchActivated } from '../utils/alertEmit.js';
import { ShadowBookPanel } from './ShadowBookPanel';
import { LiteBookPanel } from './LiteBookPanel';
import { useMarineDriveBrain } from '../hooks/useMarineDriveBrain';
import type { ServerExecutorStatus } from '../hooks/useAutoTraderServerState';

type OpsLevel = 'OK' | 'WARN' | 'FAIL' | 'UNKNOWN';

interface AutoTraderStatus {
  desiredRunning: boolean;
  desiredMode: 'SHADOW' | 'LIVE';
  effectiveMode: 'SHADOW' | 'LIVE';
  actual: 'RUNNING' | 'STARTING' | 'STALLED' | 'STOPPED' | 'AWAITING_EXECUTOR';
  stallReason: string | null;
  recoveryState: string;
  lastHeartbeatAtMs: number | null;
  heartbeatAgeMs: number | null;
  cycleCount: number;
  positions: number | null;
  pendingOrders: number | null;
  reconciliationClean: boolean | null;
  feedAgeMs: number | null;
  liveArmActive: boolean;
}

interface OpsLine {
  key: string;
  label: string;
  value: string;
  level: OpsLevel;
  reason?: string;
  recovery?: 'AUTOMATIC' | 'OPERATOR' | 'NONE';
}

interface OperationsStatus {
  ok: boolean;
  generatedAtMs: number;
  buildSha: string;
  overall: OpsLevel;
  lines: OpsLine[];
}

interface AlertPipelineStatus {
  enabled: boolean;
  channels: Array<{ channel: string; configured: boolean; detail: string }>;
  queued: number;
  delivered: number;
  failed: number;
  dropped: number;
  lastDeliveryAtMs: number | null;
  lastError: string | null;
  activeIncidents: number;
}

const LEVEL_CLASS: Record<OpsLevel, string> = {
  OK: 'text-emerald-300 border-emerald-600/50 bg-emerald-950/40',
  WARN: 'text-amber-300 border-amber-600/50 bg-amber-950/40',
  FAIL: 'text-rose-300 border-rose-600/50 bg-rose-950/40',
  UNKNOWN: 'text-slate-300 border-slate-600/50 bg-slate-900/60',
};

const AUTO_TRADER_ACTUAL_STYLE: Record<string, { bg: string; text: string; icon: React.ComponentType<{ className?: string }> }> = {
  RUNNING: { bg: 'bg-emerald-500/20', text: 'text-emerald-400', icon: Activity },
  STARTING: { bg: 'bg-amber-500/20', text: 'text-amber-400', icon: Loader2 },
  STALLED: { bg: 'bg-rose-500/20', text: 'text-rose-400', icon: XCircle },
  STOPPED: { bg: 'bg-slate-500/20', text: 'text-slate-400', icon: Smartphone },
  AWAITING_EXECUTOR: { bg: 'bg-cyan-500/20', text: 'text-cyan-400', icon: Zap },
};

export const MobileOperatorDashboard: React.FC = () => {
  const [ops, setOps] = useState<OperationsStatus | null>(null);
  const [autoTrader, setAutoTrader] = useState<AutoTraderStatus | null>(null);
  const [alerts, setAlerts] = useState<AlertPipelineStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [killSwitchBusy, setKillSwitchBusy] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [pnl, setPnl] = useState<{ equity: number | null; unrealizedPl: number | null; openPositions: number }>({
    equity: null,
    unrealizedPl: null,
    openPositions: 0
  });
  const [runtime, setRuntime] = useState<any>(null);
  const [serverExecutor, setServerExecutor] = useState<ServerExecutorStatus | null>(null);
  const { snapshot: brainSnapshot } = useMarineDriveBrain();

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const headers = { ...getTerminalAuthHeaders() };
      const [opsRes, atRes, alertsRes, acctRes, posRes, rtRes] = await Promise.all([
        fetch('/api/operations/status', { headers }),
        fetch('/api/autotrader/status', { headers }),
        fetch('/api/alerts/status', { headers }),
        fetch('/api/alpaca/account', { headers }).catch(() => null),
        fetch('/api/alpaca/positions', { headers }).catch(() => null),
        fetch('/api/operations/runtime', { headers }).catch(() => null),
      ]);

      if (opsRes.ok) {
        const data = await opsRes.json();
        if (data?.ok) setOps(data);
      }
      if (atRes.ok) {
        const data = await atRes.json();
        if (data?.status) setAutoTrader(data.status);
        if (data?.serverExecutor) setServerExecutor(data.serverExecutor);
      }
      if (alertsRes.ok) {
        const data = await alertsRes.json();
        if (data) setAlerts(data);
      }
      // Honest P&L: real Alpaca account equity + summed position unrealized P&L.
      let equity: number | null = null;
      if (acctRes?.ok) {
        const acct = await acctRes.json().catch(() => null);
        const raw = acct?.account?.equity ?? acct?.raw?.equity;
        if (raw !== undefined && Number.isFinite(Number(raw))) equity = Number(raw);
      }
      let unrealizedPl: number | null = null;
      let openPositions = 0;
      if (posRes?.ok) {
        const pos = await posRes.json().catch(() => null);
        const list = Array.isArray(pos?.positions) ? pos.positions : [];
        openPositions = list.length;
        if (list.length > 0) {
          const sum = list.reduce((acc: number, p: any) => acc + (Number(p?.unrealized_pl) || 0), 0);
          unrealizedPl = +sum.toFixed(2);
        } else {
          unrealizedPl = 0;
        }
      }
      setPnl({ equity, unrealizedPl, openPositions });
      if (rtRes?.ok) {
        const rt = await rtRes.json().catch(() => null);
        if (rt?.ok) setRuntime(rt);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  const runEmergencyStop = async () => {
    setKillSwitchBusy(true);
    try {
      // Single EMERGENCY STOP contract (shared with desktop): halt server engine +
      // disarm LIVE + stop AutoTrader + cancel open broker orders + unhook API.
      const flow = await runEmergencyStopFlow('Mobile emergency stop');
      if (!flow.killSwitch) {
        throw new Error(flow.errors.find((e) => e.startsWith('kill-switch')) || `Emergency stop failed: ${flow.errors.join('; ')}`);
      }
      emitKillSwitchActivated(autoTrader?.positions || 0);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Emergency stop failed');
    } finally {
      setKillSwitchBusy(false);
    }
  };

  const toggleAutoTrader = async () => {
    setModeBusy(true);
    try {
      const running = !autoTrader?.desiredRunning;
      const headers = { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) };
      const res = await fetch('/api/autotrader/state', {
        method: 'POST',
        headers,
        body: JSON.stringify({ running, mode: autoTrader?.desiredMode || 'SHADOW' })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || data?.error || `AutoTrader ${running ? 'START' : 'STOP'} failed (HTTP ${res.status})`);
      }
      if (data?.status) setAutoTrader(data.status);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'AutoTrader toggle failed');
    } finally {
      setModeBusy(false);
    }
  };

  useEffect(() => {
    loadAll();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadAll();
    }, 10_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  if (loading) {
    return (
      <div className="bg-[#0A101D] border border-cyan-800/50 rounded-lg p-4 space-y-3 text-slate-200 text-xs font-mono">
        <div className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
          <span className="font-bold">Loading Mobile Dashboard...</span>
        </div>
      </div>
    );
  }

  const getAutoTraderCard = () => {
    if (!autoTrader) return null;
    const style = AUTO_TRADER_ACTUAL_STYLE[autoTrader.actual] || AUTO_TRADER_ACTUAL_STYLE.STOPPED;
    const Icon = style.icon;
    return (
      <div className={`border rounded-lg p-3 ${style.bg} border-slate-700`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon className={`w-4 h-4 ${style.text}`} />
            <span className="font-bold text-white">AUTOTRADER</span>
          </div>
          <span className={`font-black text-xs ${style.text}`}>{autoTrader.actual}</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">MODE</div>
            <div className="font-bold text-white">{autoTrader.effectiveMode}</div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">CYCLES</div>
            <div className="font-bold text-white">{autoTrader.cycleCount}</div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">HEARTBEAT</div>
            <div className="font-bold text-white">
              {autoTrader.heartbeatAgeMs === null ? '—' : `${Math.round(autoTrader.heartbeatAgeMs / 1000)}s`}
            </div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">LIVE ARM</div>
            <div className="font-bold">{autoTrader.liveArmActive ? '⚠️ ARMED' : 'SAFE'}</div>
          </div>
        </div>
        {autoTrader.stallReason && (
          <div className="mt-2 p-2 bg-rose-500/10 border border-rose-500/30 rounded text-[10px] text-rose-300">
            {autoTrader.stallReason}
          </div>
        )}
      </div>
    );
  };

  const getOpsCard = (key: string, label: string, Icon: React.ComponentType<{ className?: string }>) => {
    const line = ops?.lines.find((l) => l.key === key);
    if (!line) return null;
    const levelColor = LEVEL_CLASS[line.level].split(' ')[0].replace('text-', 'text-');
    return (
      <div className={`border rounded-lg p-3 ${LEVEL_CLASS[line.level]} border-slate-700`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon className={`w-4 h-4 ${levelColor}`} />
            <span className="font-bold text-white text-xs">{label}</span>
          </div>
          <span className="font-black text-xs">{line.value}</span>
        </div>
        {line.reason && <div className="mt-1 text-[10px] text-slate-400">{line.reason}</div>}
      </div>
    );
  };

  const getAlertCard = () => {
    if (!alerts) return null;
    const tg = alerts.channels.find((c) => c.channel === 'telegram');
    const em = alerts.channels.find((c) => c.channel === 'email');
    return (
      <div className="border border-slate-700 rounded-lg p-3 bg-slate-900/40">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-cyan-400" />
            <span className="font-bold text-white">ALERTS</span>
          </div>
          <span className={`font-black text-xs ${alerts.enabled ? 'text-emerald-400' : 'text-amber-400'}`}>
            {alerts.enabled ? 'ENABLED' : 'DISABLED'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">TELEGRAM</div>
            <div className="font-bold">{tg?.configured ? '✓ CONFIGURED' : '✗ NOT CONFIGURED'}</div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">EMAIL</div>
            <div className="font-bold">{em?.configured ? '✓ CONFIGURED' : '✗ NOT CONFIGURED'}</div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">DELIVERED</div>
            <div className="font-bold text-emerald-400">{alerts.delivered}</div>
          </div>
          <div className="bg-slate-900/30 rounded p-2">
            <div className="text-slate-400">FAILED</div>
            <div className="font-bold text-rose-400">{alerts.failed}</div>
          </div>
        </div>
        {alerts.lastError && (
          <div className="mt-2 p-2 bg-rose-500/10 border border-rose-500/30 rounded text-[10px] text-rose-300">
            Last error: {alerts.lastError}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-[#0A101D] border border-slate-700/60 rounded-lg p-4 space-y-3 text-slate-200 text-xs font-mono overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded bg-slate-800/60 text-cyan-400/80 border border-slate-700/60">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-white text-sm uppercase tracking-wider">Mobile Ops</h3>
            <p className="text-[10px] text-slate-500">
              build {ops?.buildSha?.slice(0, 7) || 'unknown'} · {autoTrader?.effectiveMode || 'SHADOW'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {(() => {
            const identity = getTerminalIdentityStatus();
            const tone = !identity.terminalSessionActive
              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
              : !identity.googleIdentityActive
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
              : 'bg-emerald-950/40 text-emerald-300/90 border border-emerald-800/50';
            const label = !identity.terminalSessionActive
              ? 'NOT SIGNED IN'
              : !identity.googleIdentityActive
              ? 'GOOGLE INACTIVE'
              : 'SIGNED IN';
            return (
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${tone}`} title={identity.googleEmail || ''}>
                {label}
              </span>
            );
          })()}
        </div>
      </div>

      {error && (
        <div className="p-2 bg-rose-500/10 border border-rose-500/30 rounded text-rose-300 text-[10px]">
          {error}
        </div>
      )}

      {/* AutoTrader Card */}
      {getAutoTraderCard()}

      {/* START/STOP — server-authoritative desired state. Touch target >=44px. */}
      <button
        onClick={toggleAutoTrader}
        disabled={modeBusy}
        className={`w-full min-h-[44px] py-3 rounded-lg border font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 ${
          autoTrader?.desiredRunning
            ? 'bg-amber-600/20 border-amber-500/50 text-amber-200 hover:bg-amber-600/30'
            : 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200 hover:bg-emerald-600/30'
        }`}
      >
        {autoTrader?.desiredRunning ? <Square className="w-5 h-5" /> : <Play className="w-5 h-5" />}
        <span className="text-sm">{autoTrader?.desiredRunning ? 'STOP AUTO-TRADE' : 'START AUTO-TRADE'}</span>
        {modeBusy && <Loader2 className="w-4 h-4 animate-spin" />}
      </button>

      {/* P&L at a glance — real Alpaca account equity + summed position uPL. */}
      <div className="grid grid-cols-3 gap-2 text-[10px]">
        <div className="bg-slate-900/30 rounded p-2 border border-slate-800/70">
          <div className="text-slate-400">OPEN POS</div>
          <div className="font-bold text-white text-sm">{pnl.openPositions}</div>
        </div>
        <div className="bg-slate-900/30 rounded p-2 border border-slate-800/70">
          <div className="text-slate-400">UNREALIZED</div>
          <div className={`font-bold text-sm ${(pnl.unrealizedPl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {pnl.unrealizedPl === null ? '—' : `$${pnl.unrealizedPl.toFixed(2)}`}
          </div>
        </div>
        <div className="bg-slate-900/30 rounded p-2 border border-slate-800/70">
          <div className="text-slate-400">EQUITY</div>
          <div className="font-bold text-white text-sm">{pnl.equity === null ? '—' : `$${pnl.equity.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}</div>
        </div>
      </div>

      {/* Core Operations Grid */}
      <div className="grid grid-cols-2 gap-2">
        {getOpsCard('alpaca', 'ALPACA', PlugZap)}
        {getOpsCard('feed', 'FEED', Activity)}
        {getOpsCard('market', 'MARKET', Activity)}
        {getOpsCard('reconciliation', 'RECON', ShieldCheck)}
      </div>

      {/* Positions & Orders */}
      <div className="grid grid-cols-2 gap-2">
        {getOpsCard('positions', 'POSITIONS', Activity)}
        {getOpsCard('pendingOrders', 'PENDING', Activity)}
      </div>

      {/* FULL Shadow + LITE research books (read-only, same panels as the Positions desk) */}
      <div className="space-y-3">
        <ShadowBookPanel serverExecutor={serverExecutor} selectionLedger={null} />
        {brainSnapshot?.liteBook && <LiteBookPanel book={brainSnapshot.liteBook} />}
      </div>

      {/* Learning & Persistence */}
      <div className="grid grid-cols-2 gap-2">
        {getOpsCard('learning', 'LEARNING', Zap)}
        {getOpsCard('persistence', 'PERSIST', Activity)}
      </div>

      {/* Alert Channels */}
      {getAlertCard()}

      {/* Server background runtime (live-exit monitor / learning scheduler / guardian) */}
      {runtime && (
        <div className="border border-slate-700 rounded-lg p-3 bg-slate-900/40 space-y-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <span className="font-bold text-white">SERVER RUNTIME</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[10px]">
            <div className="bg-slate-900/30 rounded p-2">
              <div className="text-slate-400">LIVE EXIT MONITOR</div>
              <div className={`font-bold ${runtime.liveExitMonitor?.placementImplemented ? 'text-amber-400' : 'text-slate-300'}`}>
                {runtime.liveExitMonitor?.placementImplemented ? 'AUTO-EXIT ON' : 'OBSERVE ONLY'}
              </div>
              {runtime.liveExitMonitor?.lastResult && (
                <div className="text-slate-500">eval {runtime.liveExitMonitor.lastResult.evaluated} · breach {runtime.liveExitMonitor.lastResult.breaches}</div>
              )}
            </div>
            <div className="bg-slate-900/30 rounded p-2">
              <div className="text-slate-400">LEARNING SCHEDULER</div>
              <div className={`font-bold ${runtime.learningScheduler?.running ? 'text-emerald-400' : 'text-slate-300'}`}>
                {runtime.learningScheduler?.running ? 'RUNNING' : 'STOPPED'}
              </div>
              {runtime.learningScheduler?.lastRunResult && (
                <div className="text-slate-500">{runtime.learningScheduler.lastRunResult.success ? 'ok' : 'failed'} · {runtime.learningScheduler.lastRunResult.outcomesCount} outcomes</div>
              )}
            </div>
            <div className="bg-slate-900/30 rounded p-2 col-span-2">
              <div className="text-slate-400">GUARDIAN</div>
              <div className={`font-bold ${runtime.guardian?.overall === 'HEALTHY' ? 'text-emerald-400' : runtime.guardian?.overall ? 'text-amber-400' : 'text-slate-300'}`}>
                {runtime.guardian?.overall || runtime.guardianError ? (runtime.guardian?.overall ?? 'ERROR') : 'NO READOUT'}
              </div>
            </div>
            <div className="bg-slate-900/30 rounded p-2 col-span-2">
              <div className="text-slate-400">TELEMETRY</div>
              <div className={`font-bold ${runtime.observability?.telemetryEnabled ? 'text-emerald-400' : 'text-slate-300'}`}>
                {runtime.observability?.telemetryEnabled ? 'ENABLED' : 'DISABLED'} · {runtime.observability?.status}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Emergency Stop - Touch friendly, full width */}
      <button
        onClick={runEmergencyStop}
        disabled={killSwitchBusy}
        className="w-full py-3 bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 hover:from-rose-600 hover:to-red-500 text-white font-black rounded-lg border border-rose-400 transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
      >
        <ShieldAlert className="w-5 h-5" />
        <span className="text-sm uppercase tracking-wider">EMERGENCY STOP</span>
        {killSwitchBusy && <Loader2 className="w-4 h-4 animate-spin" />}
      </button>

      {/* Build info */}
      <div className="text-[10px] text-slate-500 text-center border-t border-slate-800 pt-2">
        MarineDrive Mobile Ops · {new Date().toLocaleTimeString()}
      </div>
    </div>
  );
};