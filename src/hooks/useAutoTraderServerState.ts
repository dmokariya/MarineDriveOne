// src/hooks/useAutoTraderServerState.ts
// The server owns the AutoTrader desired state and the authoritative RUNNING
// verdict. This hook persists START/STOP intent, streams cycle heartbeats, and
// exposes the server truth so the UI never claims RUNNING from local state alone.

import { useCallback, useEffect, useRef, useState } from 'react';
import { getTerminalAuthHeaders, getOperatorAuthHeaders } from '../utils/authSession';
import type { DispositionFunnel } from '../utils/autoTraderDisposition';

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
  /** MD-EXEC-04: the server executor's own Shadow book (read-only visibility). */
  openPositions?: Array<{
    id?: string;
    symbol?: string;
    status?: string;
    direction?: string;
    quantity?: number;
    entryPrice?: number;
    currentPrice?: number;
    strategyVersion?: string;
    openedAtMs?: number;
    unrealizedPnL?: number;
    mode?: string;
    origin?: string;
    quoteSource?: string;
    maxAllowedMins?: number;
    mfe?: number;
    mae?: number;
    mfePct?: number;
    maePct?: number;
    mfeR?: number;
    maeR?: number;
    entryTimeContext?: { marketRegime?: string } | null;
  }>;
  /** Last cycle funnel: scanned → eligible → entered (server-side truth). */
  lastSummary?: {
    quotesRequested?: number;
    quotesTrusted?: number;
    candidatesScanned?: number;
    candidatesEligible?: number;
    entriesExecuted?: number;
    exitsTriggered?: number;
    errors?: string[];
  } | null;
  /** Strategy-attribution diagnostic from the last scan (read-only). */
  strategyAttribution?: {
    candidates: number;
    validCandleCandidates: number;
    strategizedCandidates: number;
    unstrategizedCandidates: number;
    unstrategizedWithValidCandles: number;
    unstrategizedWithoutCandles: number;
    selectedByStrategy: Record<string, number>;
    gap: string;
  } | null;
  /** Read-only evidence-gated cohort penalties (INSTRUMENT|DIRECTION|REGIME -> GS delta). */
  cohortEdgeGates?: Record<string, number> | null;
  /** Count of captured entry->post-exit price paths (exit counterfactual data). */
  exitPathCount?: number;
  /** Phase 1: normalized FULL-book disposition funnel from the last cycle. */
  lastDisposition?: DispositionFunnel | null;
  /** Phase 3: how persisted state was recovered on the last hydration. */
  lastHydration?: {
    recoveredAtMs: number;
    persistedAgeMs: number | null;
    restoredPositions: number;
    expiredContracts: number;
    alreadyClosed: number;
    skipped: boolean;
  } | null;
  /** Phase 6: advisory Brain health (null = no evaluation yet; execution unaffected). */
  brain?: { health: string; healthReason: string | null; lastEvaluatedAtMs: number; trustedOutcomes: number } | null;
  /** S1: distributed executor ownership (LEADER / FOLLOWER / UNAVAILABLE). */
  ownership?: {
    role: 'LEADER' | 'FOLLOWER' | 'UNAVAILABLE';
    ownerIdAbbrev: string | null;
    generation: number | null;
    acquiredAtMs: number | null;
    renewedAtMs: number | null;
    expiresAtMs: number | null;
    lastError: string | null;
  } | null;
}

export interface ServerSelectionDecision {
  atMs: number;
  symbol: string;
  strategyVersion: string;
  direction: string;
  outcome: 'ACCEPTED' | 'REJECTED';
  reasonCode: string;
  status: string;
  label: string | null;
  paperNetPnlUSD: number | null;
}

/** Server-side decision trail: what the server considered, accepted and rejected. */
export interface ServerSelectionLedger {
  counts: { total: number; accepted: number; rejected: number; observing: number; completed: number };
  decisions: ServerSelectionDecision[];
}

const POLL_MS = 10_000;
const HEARTBEAT_MIN_INTERVAL_MS = 5_000;

// MD-EXEC-09 / CONN-4: this hook is instantiated by both App and LiveTickerBar.
// Coalesce the polls into one request per TTL so the two consumers cannot hold
// different snapshots of the same server status.
const STATUS_TTL_MS = 5_000;
export interface ProviderProtectionStatus { symbol:string; state:'PROTECTED'|'UNPROTECTED'|'UNKNOWN'|'SERVER_MANAGED_OPTION'|'FLAT'; providerOrderId:string|null; qty:number; stop:number|null; target:number|null; updatedAtMs:number; detail?:string }
interface SharedStatus { status: AutoTraderServerStatus | null; serverExecutor: ServerExecutorStatus | null; providerProtection: ProviderProtectionStatus[]; selectionLedger: ServerSelectionLedger | null; killSwitchActive: boolean; killSwitchReason: string | null }
let statusInFlight: Promise<SharedStatus | null> | null = null;
let statusCache: { atMs: number; value: SharedStatus } | null = null;

async function fetchAutoTraderStatusShared(): Promise<SharedStatus | null> {
  const now = Date.now();
  if (statusCache && now - statusCache.atMs < STATUS_TTL_MS) return statusCache.value;
  if (statusInFlight) return statusInFlight;
  statusInFlight = (async () => {
    try {
      const res = await fetch('/api/autotrader/status', { headers: { ...getTerminalAuthHeaders() } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => null);
      if (!data) throw new Error('malformed status');
      const value: SharedStatus = {
        status: (data.status as AutoTraderServerStatus) ?? null,
        serverExecutor: (data.serverExecutor as ServerExecutorStatus) ?? null,
        providerProtection: Array.isArray(data.providerProtection) ? data.providerProtection : [],
        selectionLedger: (data.selectionLedger as ServerSelectionLedger) ?? null,
        killSwitchActive: data.killSwitchActive === true,
        killSwitchReason: typeof data.killSwitchReason === 'string' ? data.killSwitchReason : null
      };
      statusCache = { atMs: Date.now(), value };
      return value;
    } catch {
      return null;
    } finally {
      statusInFlight = null;
    }
  })();
  return statusInFlight;
}

export function useAutoTraderServerState() {
  const [status, setStatus] = useState<AutoTraderServerStatus | null>(null);
  const [serverExecutor, setServerExecutor] = useState<ServerExecutorStatus | null>(null);
  const [providerProtection, setProviderProtection] = useState<ProviderProtectionStatus[]>([]);
  const [selectionLedger, setSelectionLedger] = useState<ServerSelectionLedger | null>(null);
  const [killSwitchActive, setKillSwitchActive] = useState(false);
  const [killSwitchReason, setKillSwitchReason] = useState<string | null>(null);
  const lastHeartbeatSentMsRef = useRef(0);
  // Consecutive failed polls. After MAX_FAILURES the cached server status is
  // cleared so a stale snapshot cannot keep claiming the server owns execution
  // after the instance is gone (the browser then safely resumes its fallback).
  const failureCountRef = useRef(0);
  const MAX_FAILURES = 3;

  const refresh = useCallback(async () => {
    const shared = await fetchAutoTraderStatusShared();
    if (shared) {
      failureCountRef.current = 0;
      if (shared.status) setStatus(shared.status);
      if (shared.serverExecutor) setServerExecutor(shared.serverExecutor);
      setProviderProtection(shared.providerProtection);
      setSelectionLedger(shared.selectionLedger);
      // Fail-closed for entries: never clear a latched kill switch because of a
      // poll failure; only a successful poll reflecting an explicit reset clears it.
      setKillSwitchActive(shared.killSwitchActive);
      setKillSwitchReason(shared.killSwitchReason);
    } else {
      failureCountRef.current += 1;
      if (failureCountRef.current >= MAX_FAILURES) {
        setStatus(null);
        setServerExecutor(null);
        setProviderProtection([]);
        setSelectionLedger(null);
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
          headers: { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) },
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

  return { status, serverExecutor, providerProtection, selectionLedger, killSwitchActive, killSwitchReason, refresh, syncDesiredState, sendHeartbeat };
}
