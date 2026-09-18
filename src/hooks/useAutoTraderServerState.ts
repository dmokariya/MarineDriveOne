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
  lastServerHeartbeatAtMs?: number | null;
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
  /** Tags the reporting executor so server liveness is never masked by the browser. */
  executor?: 'server' | 'browser';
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
  // Consecutive failed polls. After MAX_FAILURES the cached server status is
  // cleared so a stale snapshot cannot keep claiming the server owns execution
  // after the instance is gone (the browser then safely resumes its fallback).
  const failureCountRef = useRef(0);
  const MAX_FAILURES = 3;

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/autotrader/status', { headers: { ...getTerminalAuthHeaders() } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => null);
      if (!data) throw new Error('malformed status');
      failureCountRef.current = 0;
      if (data.status) setStatus(data.status as AutoTraderServerStatus);
      if (data.serverExecutor) setServerExecutor(data.serverExecutor as ServerExecutorStatus);
    } catch {
      failureCountRef.current += 1;
      if (failureCountRef.current >= MAX_FAILURES) {
        setStatus(null);
        setServerExecutor(null);
      }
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
        // A failed STOP/START must NOT be reported as success: surface it so the
        // caller (emergency stop / START) can keep the modal open and warn.
        if (!res.ok || data?.success === false) {
          throw new Error(data?.message || `AutoTrader state update failed (HTTP ${res.status})`);
        }
        if (data?.status) setStatus(data.status as AutoTraderServerStatus);
        if (data?.serverExecutor) setServerExecutor(data.serverExecutor as ServerExecutorStatus);
        return true;
      } catch (err) {
        // Re-throw so callers can react; the local executor behavior is unchanged.
        throw err instanceof Error ? err : new Error('AutoTrader state update failed');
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
      body: JSON.stringify({ ...hb, executor: hb.executor ?? 'browser' })
    }).catch(() => {});
  }, []);

  return { status, serverExecutor, refresh, syncDesiredState, sendHeartbeat };
}
