// src/hooks/useAlpacaConnectionHeartbeat.ts
// Polls the terminal-authenticated /api/alpaca/heartbeat endpoint so the header
// can prove Alpaca connectivity at an interval even while the US market is closed
// and the market-data stream is quiet. Server-side REST truth + stream snapshot.
// Hidden tabs do not poll (PERF-007); a failed cycle keeps the last known state.

import { useState, useEffect } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export interface AlpacaHeartbeatStream {
  status: string;
  connected: boolean;
  transportUp: boolean;
  phase: string;
  lastDataAgeMs: number | null;
}

export interface AlpacaHeartbeatData {
  connected: boolean;
  probe: string;
  accountStatus: string | null;
  environment: string;
  baseUrl: string;
  lastAttemptAtMs: number | null;
  lastVerifiedAtMs: number | null;
  lastError: string | null;
  market: { status: string; state: string; isHoliday: boolean; reason: string };
  stream: AlpacaHeartbeatStream;
}

const DEFAULT_POLL_MS = 30_000;

export function useAlpacaConnectionHeartbeat(pollMs: number = DEFAULT_POLL_MS): AlpacaHeartbeatData | null {
  const [data, setData] = useState<AlpacaHeartbeatData | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch('/api/alpaca/heartbeat', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) return;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;
        const json = (await res.json()) as Record<string, any> | null;
        if (cancelled || !json || json.ok === false) return;
        setData(json as AlpacaHeartbeatData);
      } catch {
        /* fail-soft: keep the last known heartbeat */
      }
    };
    check();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      check();
    }, pollMs);
    const onAuth = () => check();
    window.addEventListener('marinedrive:authenticated', onAuth);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('marinedrive:authenticated', onAuth);
    };
  }, [pollMs]);

  return data;
}
