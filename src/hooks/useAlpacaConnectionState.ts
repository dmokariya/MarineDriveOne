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
  /** `state` is the regular-session bucket: only 'OPEN' means 09:30–16:00 ET. */
  market: { status: string; state?: string };
  executionReady: boolean;
  liveTradingReady: boolean;
  reasons: string[];
  updatedAtMs: number;
}

export interface CanonicalConnectionDisplay {
  label: string;
  detail: string;
  tone: 'live' | 'degraded' | 'down' | 'idle' | 'fallback';
  reason: string;
  streamLabel: string;
  streamDetail: string;
}

/**
 * Map the canonical phase to the display shape shared by the header AND the
 * modal, so the same screen can never disagree about connection state (CONN-1).
 */
export function buildCanonicalConnectionDisplay(state: AlpacaConnectionStateData): CanonicalConnectionDisplay {
  const env = state.credentials.isPaper ? 'PAPER' : 'LIVE';
  const streamLabel = state.stream.status === 'WS_CONNECTED'
    ? 'STREAM: LIVE'
    : state.stream.transportUp ? 'STREAM: CONNECTING' : 'STREAM: DOWN';
  const streamDetail = state.stream.transportUp
    ? (state.stream.lastDataAgeMs !== null ? `${Math.round(state.stream.lastDataAgeMs / 1000)}s ago` : 'no fresh ticks')
    : 'not connected';
  const reason = state.reasons.length > 0 ? state.reasons.join(' · ') : 'Connection healthy.';
  const base = { reason, streamLabel, streamDetail };

  // Off-hours honesty: an extended/closed session with a quiet stream is not a
  // fault. When REST + account are healthy but the regular session is not open,
  // report connected/idle instead of a scary DEGRADED/stream fault. Only applies
  // when the server actually told us the regular-session state.
  const marketStateKnown = typeof state.market?.state === 'string';
  if (marketStateKnown && state.market.state !== 'OPEN' && state.account.restReady && state.account.status === 'ACTIVE') {
    const offHoursStream = state.stream.transportUp
      ? { streamLabel: 'STREAM: IDLE', streamDetail: 'market closed' }
      : { streamLabel: 'STREAM: OFF', streamDetail: 'market closed' };
    return {
      label: `ALPACA: ${env} CONNECTED`,
      detail: 'market closed · REST verified',
      tone: 'idle',
      reason,
      ...offHoursStream
    };
  }

  switch (state.phase) {
    case 'READY':
      return {
        label: `ALPACA: ${env} READY`,
        detail: state.data.optionsEntitled === true ? 'REST + stream + OPRA' : `${state.data.feedTier}`,
        tone: 'live',
        ...base
      };
    case 'ENTITLEMENT_LIMITED':
      return { label: `ALPACA: ${env} EQUITY READY`, detail: 'OPTIONS NOT ENTITLED', tone: 'degraded', ...base };
    case 'DATA_READY':
    case 'WS_CONNECTING':
    case 'REST_READY':
      return { label: `ALPACA: ${state.label}`, detail: state.data.feedTier, tone: 'degraded', ...base };
    case 'CONNECTING':
    case 'RECONNECTING':
    case 'CREDENTIALS_SAVED':
      return { label: `ALPACA: ${state.label}`, detail: 'recovering', tone: 'degraded', ...base };
    case 'DEGRADED':
      return { label: 'ALPACA: DEGRADED', detail: 'stream stalled', tone: 'degraded', ...base };
    case 'AUTH_FAILED':
      return { label: 'ALPACA: AUTH FAILED', detail: 'credentials rejected', tone: 'down', ...base };
    case 'BLOCKED':
      return { label: 'ALPACA: ACCOUNT BLOCKED', detail: state.account.status || 'not active', tone: 'down', ...base };
    case 'NO_CREDENTIALS':
    default:
      return { label: 'ALPACA: NO CREDENTIALS', detail: 'server keys missing', tone: 'down', ...base };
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
