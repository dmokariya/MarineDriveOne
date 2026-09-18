// src/hooks/useAlpacaConnectionState.ts
// Polls the server's canonical /api/alpaca/connection-state. The server owns the
// connection; this hook only displays it. Header, diagnostics and AutoTrader all
// read the same state so they cannot disagree.

import { useState, useEffect } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession';

export type AlpacaConnectionPhase =
  | 'NO_CREDENTIALS'
  | 'CREDENTIALS_SAVED'
  | 'CONNECTING'
  | 'REST_READY'
  | 'DATA_READY'
  | 'WS_CONNECTING'
  | 'READY'
  | 'DEGRADED'
  | 'AUTH_FAILED'
  | 'ENTITLEMENT_LIMITED'
  | 'RECONNECTING'
  | 'BLOCKED';

export interface AlpacaConnectionStateData {
  phase: AlpacaConnectionPhase;
  label: string;
  credentials: {
    configured: boolean;
    source: string;
    durable: boolean;
    isPaper: boolean;
    baseUrl: string;
    maskedKey: string;
  };
  account: {
    status: string | null;
    restReady: boolean;
    lastVerifiedAtMs: number | null;
    lastError: string | null;
  };
  data: {
    feed: string;
    feedTier: string;
    equityReady: boolean;
    optionsEntitled: boolean | null;
  };
  stream: { status: string; transportUp: boolean; phase: string; lastDataAgeMs: number | null };
  market: { status: string };
  executionReady: boolean;
  liveTradingReady: boolean;
  reasons: string[];
  updatedAtMs: number;
}

export interface CanonicalConnectionDisplay {
  label: string;
  detail: string;
  tone: 'live' | 'degraded' | 'down' | 'idle' | 'fallback';
}

/** Map the canonical phase to the header badge's {label, detail, tone}. */
export function buildCanonicalConnectionDisplay(state: AlpacaConnectionStateData): CanonicalConnectionDisplay {
  const env = state.credentials.isPaper ? 'PAPER' : 'LIVE';
  switch (state.phase) {
    case 'READY':
      return {
        label: `ALPACA: ${env} READY`,
        detail: state.data.optionsEntitled === true ? 'REST + stream + OPRA' : `${state.data.feedTier}`,
        tone: 'live'
      };
    case 'ENTITLEMENT_LIMITED':
      return {
        label: `ALPACA: ${env} EQUITY READY`,
        detail: 'OPTIONS NOT ENTITLED',
        tone: 'degraded'
      };
    case 'DATA_READY':
    case 'WS_CONNECTING':
    case 'REST_READY':
      return { label: `ALPACA: ${state.label}`, detail: state.data.feedTier, tone: 'degraded' };
    case 'CONNECTING':
    case 'RECONNECTING':
    case 'CREDENTIALS_SAVED':
      return { label: `ALPACA: ${state.label}`, detail: 'recovering', tone: 'degraded' };
    case 'DEGRADED':
      return { label: 'ALPACA: DEGRADED', detail: 'stream stalled', tone: 'degraded' };
    case 'AUTH_FAILED':
      return { label: 'ALPACA: AUTH FAILED', detail: 'credentials rejected', tone: 'down' };
    case 'BLOCKED':
      return { label: 'ALPACA: ACCOUNT BLOCKED', detail: state.account.status || 'not active', tone: 'down' };
    case 'NO_CREDENTIALS':
    default:
      return { label: 'ALPACA: NO CREDENTIALS', detail: 'server keys missing', tone: 'down' };
  }
}

export function useAlpacaConnectionState(pollMs = 30000): AlpacaConnectionStateData | null {
  const [state, setState] = useState<AlpacaConnectionStateData | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch('/api/alpaca/connection-state', { headers: { ...getTerminalAuthHeaders() } });
        if (!res.ok) return;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;
        const json = (await res.json()) as (AlpacaConnectionStateData & { ok?: boolean }) | null;
        if (cancelled || !json || json.ok === false) return;
        setState(json);
      } catch {
        /* fail-soft: keep the last known canonical state */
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

  return state;
}
