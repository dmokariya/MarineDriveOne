// src/hooks/useAutoTraderServerState.ts
// The server owns the AutoTrader desired state and the authoritative RUNNING
// verdict. This hook persists START/STOP intent, streams cycle heartbeats, and
// exposes the server truth so the UI never claims RUNNING from local state alone.

import { useCallback, useEffect, useRef, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export interface AutoTraderServerStatus {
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

export interface HeartbeatInput {
  cycleAtMs: number;
  positions?: number;
  pendingOrders?: number;
  reconciliationClean?: boolean | null;
  feedAgeMs?: number | null;
  note?: string;
}

/** Server-side executor truth: when `active`, the server is the executor and the
 * browser must NOT dispatch AutoTrader entries (single-executor guarantee). */
export interface ServerExecutorStatus {
  running: boolean;
  mode: 'SHADOW' | 'LIVE';
  effectiveMode: 'SHADOW' | 'LIVE';
  active: boolean;
  lastCycleAtMs: number | null;
  cycleCount: number;
  maxConcurrentPositions: number;
  sessionTradesCount: number;
  targetSessionTrades: number | null;
  openPositionCount: number;
}

const POLL_MS = 10_000;
const HEARTBEAT_MIN_INTERVAL_MS = 5_000;

export function useAutoTraderServerState() {
  const [status, setStatus] = useState<AutoTraderServerStatus | null>(null);
  const [serverExecutor, setServerExecutor] = useState<ServerExecutorStatus | null>(null);
  const lastHeartbeatSentMsRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/autotrader/status', { headers: { ...getTerminalAuthHeaders() } });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.status) setStatus(data.status as AutoTraderServerStatus);
      if (data?.serverExecutor) setServerExecutor(data.serverExecutor as ServerExecutorStatus);
    } catch {
      // transient: keep the last known server status
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  /** Persist START/STOP intent server-side. Never resumes LIVE on its own. */
  const syncDesiredState = useCallback(
    async (running: boolean, mode: 'SHADOW' | 'LIVE', config?: Record<string, unknown>) => {
      try {
        const res = await fetch('/api/autotrader/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ running, mode, config })
        });
        const data = await res.json().catch(() => null);
        if (data?.status) setStatus(data.status as AutoTraderServerStatus);
        if (data?.serverExecutor) setServerExecutor(data.serverExecutor as ServerExecutorStatus);
      } catch {
        // The executor keeps running locally; the server will flag the stall.
      }
    },
    []
  );

  /** Report one cycle. Throttled so a 2.5s loop does not flood the server. */
  const sendHeartbeat = useCallback((hb: HeartbeatInput) => {
    const now = Date.now();
    if (now - lastHeartbeatSentMsRef.current < HEARTBEAT_MIN_INTERVAL_MS) return;
    lastHeartbeatSentMsRef.current = now;
    void fetch('/api/autotrader/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
      body: JSON.stringify(hb)
    }).catch(() => {});
  }, []);

  return { status, serverExecutor, refresh, syncDesiredState, sendHeartbeat };
}
