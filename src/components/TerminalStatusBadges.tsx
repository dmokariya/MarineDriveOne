// src/components/TerminalStatusBadges.tsx
// Part H: the six standardized operator status badges that must be visible on
// every screen, in this order:
//   MODE | AUTOTRADER | BROKER | SERVER | LEARNING | BRAIN
//
// Rules this component obeys:
//   - SERVER state is truth for the AutoTrader badge, never the browser toggle.
//   - An unknown signal renders UNKNOWN. It is never smoothed into a healthy
//     colour, because a green badge the server did not confirm is a lie.
//   - Read-only. This component never fetches and never places an order.

import React from 'react';
import { Activity, Brain, Cpu, LineChart, Radio, Zap } from 'lucide-react';
import type { AutoTraderServerStatus, ServerExecutorStatus } from '../hooks/useAutoTraderServerState';
import type { TerminalStatusSignals } from '../hooks/useTerminalStatusSignals';

export type BadgeTone = 'ok' | 'warn' | 'bad' | 'idle' | 'unknown';

export interface TerminalBadge {
  key: string;
  label: string;
  value: string;
  tone: BadgeTone;
  detail?: string;
}

const TONE_CLASS: Record<BadgeTone, string> = {
  ok: 'border-emerald-500/60 bg-emerald-950/70 text-emerald-200',
  warn: 'border-amber-500/60 bg-amber-950/70 text-amber-200',
  bad: 'border-rose-500/70 bg-rose-950/70 text-rose-200',
  idle: 'border-slate-700 bg-slate-900 text-slate-400',
  unknown: 'border-slate-700 bg-slate-900 text-slate-500'
};

const DOT_CLASS: Record<BadgeTone, string> = {
  ok: 'bg-emerald-400',
  warn: 'bg-amber-400',
  bad: 'bg-rose-400',
  idle: 'bg-slate-600',
  unknown: 'bg-slate-700'
};

function modeBadge(tradingMode: 'SHADOW' | 'LIVE', brokerIsPaper: boolean, server: AutoTraderServerStatus | null | undefined): TerminalBadge {
  // The server's effective mode wins when it is known: a stale browser toggle
  // must never claim SHADOW while the server is actually trading LIVE.
  const effective = server?.effectiveMode ?? tradingMode;
  if (effective !== 'LIVE') {
    return { key: 'mode', label: 'MODE', value: 'SHADOW', tone: 'ok', detail: 'No real capital at risk.' };
  }
  if (brokerIsPaper) return { key: 'mode', label: 'MODE', value: 'LIVE · PAPER', tone: 'warn', detail: 'Live logic against a paper Alpaca account — no real capital.' };
  return { key: 'mode', label: 'MODE', value: 'LIVE · REAL', tone: 'bad', detail: 'REAL capital. Server-owned entry and management are active.' };
}

function autoTraderBadge(server: AutoTraderServerStatus | null | undefined): TerminalBadge {
  if (!server) return { key: 'autotrader', label: 'AUTOTRADER', value: 'UNKNOWN', tone: 'unknown', detail: 'No server status yet.' };
  const map: Record<string, TerminalBadge> = {
    RUNNING: { key: 'autotrader', label: 'AUTOTRADER', value: 'RUNNING', tone: 'ok' },
    STARTING: { key: 'autotrader', label: 'AUTOTRADER', value: 'STARTING', tone: 'warn' },
    AWAITING_EXECUTOR: { key: 'autotrader', label: 'AUTOTRADER', value: 'NO EXECUTOR', tone: 'bad', detail: server.stallReason || 'The server expects an executor and none is reporting.' },
    STALLED: { key: 'autotrader', label: 'AUTOTRADER', value: 'STALLED', tone: 'bad', detail: server.stallReason || 'Cycles stopped unexpectedly.' },
    STOPPED: { key: 'autotrader', label: 'AUTOTRADER', value: 'STOPPED', tone: 'idle' }
  };
  const base = map[server.actual] ?? { key: 'autotrader', label: 'AUTOTRADER', value: String(server.actual), tone: 'unknown' as BadgeTone };
  const detail = server.effectiveMode === 'LIVE' && !server.liveArmActive
    ? `${base.detail ? `${base.detail} ` : ''}LIVE arm inactive — no new entry.`
    : base.detail;
  return { ...base, detail, value: server.effectiveMode === 'LIVE' ? `${base.value} · ARM ${server.liveArmActive ? 'ON' : 'OFF'}` : base.value };
}

function brokerBadge(server: AutoTraderServerStatus | null | undefined, brokerIsPaper: boolean): TerminalBadge {
  if (!server) return { key: 'broker', label: 'BROKER', value: 'UNKNOWN', tone: 'unknown', detail: 'No server broker status yet.' };
  if (server.actual === 'STALLED' || server.actual === 'AWAITING_EXECUTOR') {
    return { key: 'broker', label: 'BROKER', value: 'UNVERIFIED', tone: 'bad', detail: server.stallReason || 'Broker truth is not being confirmed; entry fails closed.' };
  }
  const reconciliation = server.reconciliationClean === true ? ' · RECONCILED' : server.reconciliationClean === false ? ' · DRIFT' : '';
  const stale = typeof server.feedAgeMs === 'number' && server.feedAgeMs > 120_000;
  return {
    key: 'broker',
    label: 'BROKER',
    value: `${brokerIsPaper ? 'ALPACA PAPER' : 'ALPACA LIVE'}${reconciliation}`,
    tone: stale ? 'warn' : 'ok',
    detail: stale ? `Market data is ${Math.round((server.feedAgeMs ?? 0) / 1000)}s old.` : `Heartbeat ${server.heartbeatAgeMs == null ? 'unknown' : `${Math.round(server.heartbeatAgeMs / 1000)}s`} ago.`
  };
}

function serverBadge(serverExecutor: ServerExecutorStatus | null | undefined, server: AutoTraderServerStatus | null | undefined): TerminalBadge {
  if (!serverExecutor) return { key: 'server', label: 'SERVER', value: 'UNKNOWN', tone: 'unknown', detail: 'No executor status yet.' };
  if (!serverExecutor.active) {
    return { key: 'server', label: 'SERVER', value: 'FOLLOWER', tone: 'idle', detail: 'Another instance holds the executor lease; this one must not trade.' };
  }
  const last = serverExecutor.lastCycleAtMs == null ? 'no cycle yet' : `${Math.round((Date.now() - serverExecutor.lastCycleAtMs) / 1000)}s ago`;
  return {
    key: 'server',
    label: 'SERVER',
    value: `LEADER · ${serverExecutor.effectiveMode}`,
    tone: 'ok',
    detail: `Single executor, cycle ${last}, ${serverExecutor.cycleCount} total.${server?.positions != null ? ` ${server.positions} open.` : ''}`
  };
}

function signalBadge(
  key: string,
  label: string,
  state: string | undefined,
  summary: string | null | undefined,
  detail: string | undefined,
  failed: boolean
): TerminalBadge {
  // Unknown / not-yet-reported stays unknown or idle. It is NEVER promoted to a
  // healthy tone just because no error was reported.
  if (!state || !summary) {
    return { key, label, value: failed ? 'NO DATA' : 'UNKNOWN', tone: failed ? 'bad' : 'unknown', detail: detail || (failed ? 'Status source unavailable.' : 'Not reported yet.') };
  }
  if (state === 'HEALTHY') return { key, label, value: summary, tone: failed ? 'warn' : 'ok', detail: detail };
  if (state === 'IDLE') return { key, label, value: summary, tone: 'idle', detail: detail };
  if (state === 'PAUSED') return { key, label, value: summary, tone: 'warn', detail: detail };
  return { key, label, value: summary, tone: 'bad', detail: detail };
}

export interface TerminalStatusBadgesProps {
  tradingMode: 'SHADOW' | 'LIVE';
  brokerIsPaper: boolean;
  serverAutoTrader?: AutoTraderServerStatus | null;
  serverExecutor?: ServerExecutorStatus | null;
  /**
   * The one shared learning/brain poll. Null = not reported yet, which renders
   * UNKNOWN/NO DATA rather than a healthy colour.
   */
  signals?: TerminalStatusSignals | null;
}

const TerminalStatusBadgesComponent: React.FC<TerminalStatusBadgesProps> = ({
  tradingMode,
  brokerIsPaper,
  serverAutoTrader,
  serverExecutor,
  signals = null
}) => {
  const stale = Boolean(signals?.error);
  const badges: TerminalBadge[] = [
    modeBadge(tradingMode, brokerIsPaper, serverAutoTrader),
    autoTraderBadge(serverAutoTrader),
    brokerBadge(serverAutoTrader, brokerIsPaper),
    serverBadge(serverExecutor, serverAutoTrader),
    signalBadge('learning', 'LEARNING', signals?.learning?.state, signals?.learning?.summary, signals?.learning?.detail, stale),
    signalBadge('brain', 'BRAIN', signals?.brain?.state, signals?.brain?.summary, signals?.brain?.detail, stale)
  ];
  const icons: Record<string, React.ElementType> = {
    mode: Zap,
    autotrader: Activity,
    broker: Radio,
    server: Cpu,
    learning: LineChart,
    brain: Brain
  };

  return (
    <div
      className="bg-[#080c16] px-2 sm:px-6 py-1.5 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar border-b border-[#1E293B]/50"
      role="status"
      aria-label="Terminal status"
    >
      {badges.map((b) => {
        const Icon = icons[b.key] ?? Activity;
        return (
          <div
            key={b.key}
            title={b.detail}
            data-testid={`status-badge-${b.key}`}
            className={`shrink-0 flex items-center gap-1.5 px-2 py-1 rounded border text-[10.5px] font-black uppercase tracking-wider ${TONE_CLASS[b.tone]}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_CLASS[b.tone]}`} aria-hidden="true" />
            <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="text-slate-500">{b.label}</span>
            <span>{b.value}</span>
          </div>
        );
      })}
    </div>
  );
};

export const TerminalStatusBadges = React.memo(TerminalStatusBadgesComponent);
export default TerminalStatusBadges;
