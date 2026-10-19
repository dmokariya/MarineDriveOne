// server/autoTraderState.ts
// Server-authoritative AutoTrader desired state + heartbeat + stall watchdog.
//
// The browser still hosts the execution loop, but continuity is no longer the
// browser's private business: pressing START persists a DESIRED state on the
// server, every cycle reports a heartbeat, and a server watchdog detects when
// cycles stop, classifies the cause, and alerts. A stale browser therefore cannot
// claim RUNNING on its own — the UI reads this authoritative status.
//
// The desired state survives a restart (disk-backed), so after a restart the
// server knows what the operator intended and can say exactly why it is not
// running yet. It NEVER resumes live order placement by itself: the live arm is
// in-memory and empty after a restart, so recovery always lands SHADOW-safe until
// the operator re-arms.

import fs from 'fs';
import path from 'path';
import { isLiveArmed } from './liveArmStore.js';
import { notify } from './alertPipeline.js';

const DATA_DIR = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_FILE = path.join(DATA_DIR, 'autotrader_state.json');

/** Expected cycle cadence is 2.5s; a 15s gap is a genuine stall, not jitter. */
export const AUTOTRADER_STALL_THRESHOLD_MS = 15_000;
/** Heartbeat older than this during a desired-running state is classified STALLED. */
export const AUTOTRADER_HEARTBEAT_TTL_MS = 15_000;

export type AutoTraderMode = 'SHADOW' | 'LIVE';
export type AutoTraderActual = 'RUNNING' | 'STARTING' | 'STALLED' | 'STOPPED' | 'AWAITING_EXECUTOR';
export type AutoTraderRecoveryState = 'NONE' | 'AWAITING_EXECUTOR' | 'RECOVERED' | 'NEEDS_OPERATOR';

export interface AutoTraderLaunchConfig {
  maxConcurrentTrades?: number;
  targetSessionTrades?: number | null;
  scannerFilter?: string;
  /** Execution strategy filter (browser `shadowStrategyFilter`); 'ALL' = unfiltered. */
  strategyFilter?: string;
}

export interface AutoTraderHeartbeat {
  cycleAtMs: number;
  positions?: number;
  pendingOrders?: number;
  reconciliationClean?: boolean | null;
  feedAgeMs?: number | null;
  note?: string;
  /** Which executor reported this cycle. Server liveness must not be masked by a browser tab. */
  executor?: 'server' | 'browser';
}

export interface AutoTraderStatus {
  desiredRunning: boolean;
  desiredMode: AutoTraderMode;
  /** The mode that would actually be used right now (LIVE degrades to SHADOW after a restart). */
  effectiveMode: AutoTraderMode;
  actual: AutoTraderActual;
  stallReason: string | null;
  recoveryState: AutoTraderRecoveryState;
  updatedAtMs: number | null;
  updatedBy: string | null;
  lastHeartbeatAtMs: number | null;
  lastServerHeartbeatAtMs: number | null;
  lastCycleAtMs: number | null;
  heartbeatAgeMs: number | null;
  cycleCount: number;
  positions: number | null;
  pendingOrders: number | null;
  reconciliationClean: boolean | null;
  feedAgeMs: number | null;
  launchConfig: AutoTraderLaunchConfig;
  liveArmActive: boolean;
}

interface PersistedState {
  desiredRunning: boolean;
  desiredMode: AutoTraderMode;
  updatedAtMs: number | null;
  updatedBy: string | null;
  launchConfig: AutoTraderLaunchConfig;
  cycleCount: number;
}

const DEFAULT_STATE: PersistedState = {
  desiredRunning: false,
  desiredMode: 'SHADOW',
  updatedAtMs: null,
  updatedBy: null,
  launchConfig: {},
  cycleCount: 0
};

let state: PersistedState = { ...DEFAULT_STATE };
let lastHeartbeat: AutoTraderHeartbeat | null = null;
let lastHeartbeatAtMs: number | null = null;
// Server-executor liveness is tracked separately so a browser tab's heartbeat
// cannot mask a dead server executor.
let lastServerHeartbeatAtMs: number | null = null;
let serverExecutorOwnsExecution = false;
let recoveryState: AutoTraderRecoveryState = 'NONE';
let stallReason: string | null = null;
// When the operator requested this START. Used to bound the STARTING state:
// desired-running with zero heartbeats must become an actionable STALLED after
// the grace window instead of showing "starting..." forever.
let startRequestedAtMs: number | null = null;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let lastStallNotified = false;

function ensureDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    // best effort; the store is still usable in memory
  }
}

function clampConfig(config: AutoTraderLaunchConfig | undefined): AutoTraderLaunchConfig {
  if (!config) return {};
  const out: AutoTraderLaunchConfig = {};
  if (Number.isFinite(config.maxConcurrentTrades as number)) out.maxConcurrentTrades = Math.max(1, Math.min(100, Math.floor(config.maxConcurrentTrades as number)));
  if (config.targetSessionTrades === null || Number.isFinite(config.targetSessionTrades as number)) {
    out.targetSessionTrades = config.targetSessionTrades === null ? null : Math.max(0, Math.min(10_000, Math.floor(config.targetSessionTrades as number)));
  }
  if (typeof config.scannerFilter === 'string') out.scannerFilter = config.scannerFilter.slice(0, 32);
  if (typeof config.strategyFilter === 'string') out.strategyFilter = config.strategyFilter.slice(0, 64);
  return out;
}

function persist(): void {
  ensureDir();
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Never let a persistence failure stop trading or recovery.
  }
}

/** Load the desired state from disk. Called once at boot. */
export function initAutoTraderState(): AutoTraderStatus {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Partial<PersistedState>;
      state = {
        desiredRunning: parsed.desiredRunning === true,
        desiredMode: parsed.desiredMode === 'LIVE' ? 'LIVE' : 'SHADOW',
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : null,
        updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : null,
        launchConfig: clampConfig(parsed.launchConfig),
        cycleCount: Number.isFinite(parsed.cycleCount as number) ? Math.max(0, Math.floor(parsed.cycleCount as number)) : 0
      };
    }
  } catch {
    state = { ...DEFAULT_STATE };
  }
  // Restart recovery: the operator's intent survives, but nothing resumes live.
  if (state.desiredRunning) {
    recoveryState = 'AWAITING_EXECUTOR';
    stallReason = 'Server restarted; waiting for an executor to resume the intended running state.';
    notify({
      severity: 'WARNING',
      component: 'AUTOTRADER',
      eventCode: 'RECOVERY_PENDING',
      title: 'AutoTrader recovery pending after restart',
      whatHappened: 'The server restarted while AutoTrader was intended to be running.',
      impact: 'Cycles are not executing until an executor resumes.',
      automaticActionTaken: 'Desired state retained; live arming intentionally NOT restored.',
      humanActionRequired: 'Open the terminal so the executor can resume, or press STOP.',
      suggestedFix: 'Re-open MarineDrive; live orders require re-arming if LIVE was intended.'
    });
  }
  return getAutoTraderStatus();
}

export function setDesiredState(input: {
  running: boolean;
  mode?: AutoTraderMode;
  config?: AutoTraderLaunchConfig;
  updatedBy?: string;
  nowMs?: number;
}): AutoTraderStatus {
  const wasRunning = state.desiredRunning;
  const nowMs = input.nowMs ?? Date.now();
  state = {
    desiredRunning: input.running === true,
    desiredMode: input.mode === 'LIVE' ? 'LIVE' : input.mode === 'SHADOW' ? 'SHADOW' : state.desiredMode,
    updatedAtMs: nowMs,
    updatedBy: (input.updatedBy || '').trim() || null,
    launchConfig: input.config ? clampConfig(input.config) : state.launchConfig,
    cycleCount: state.cycleCount
  };
  if (!state.desiredRunning) {
    recoveryState = 'NONE';
    stallReason = null;
    startRequestedAtMs = null;
  } else if (!wasRunning) {
    recoveryState = 'NONE';
    stallReason = null;
    startRequestedAtMs = nowMs;
  }
  persist();
  return getAutoTraderStatus(nowMs);
}

export function recordHeartbeat(hb: AutoTraderHeartbeat, nowMs: number = Date.now()): AutoTraderStatus {
  lastHeartbeat = {
    cycleAtMs: Number.isFinite(hb.cycleAtMs) ? hb.cycleAtMs : nowMs,
    positions: Number.isFinite(hb.positions as number) ? Math.max(0, Math.floor(hb.positions as number)) : undefined,
    pendingOrders: Number.isFinite(hb.pendingOrders as number) ? Math.max(0, Math.floor(hb.pendingOrders as number)) : undefined,
    reconciliationClean: typeof hb.reconciliationClean === 'boolean' ? hb.reconciliationClean : null,
    feedAgeMs: Number.isFinite(hb.feedAgeMs as number) ? Math.max(0, Math.floor(hb.feedAgeMs as number)) : null,
    note: typeof hb.note === 'string' ? hb.note.slice(0, 200) : undefined,
    executor: hb.executor === 'server' ? 'server' : 'browser'
  };
  lastHeartbeatAtMs = nowMs;
  if (hb.executor === 'server') {
    lastServerHeartbeatAtMs = nowMs;
    serverExecutorOwnsExecution = true;
  }
  state = { ...state, cycleCount: state.cycleCount + 1 };
  const wasRecovering = recoveryState === 'AWAITING_EXECUTOR' || recoveryState === 'NEEDS_OPERATOR';
  if (wasRecovering) {
    recoveryState = 'RECOVERED';
    // AutoTrader RECOVER alert: cycles resumed after a stall/awaiting-executor gap.
    notify({
      severity: 'RECOVERY',
      component: 'AUTOTRADER',
      eventCode: 'AUTOTRADER_RECOVERED',
      title: 'AutoTrader recovered',
      whatHappened: 'Cycles resumed and are reporting on cadence after a stall.',
      impact: 'None.',
      automaticActionTaken: 'Recovery detected from a fresh cycle heartbeat.',
      humanActionRequired: 'None.',
      suggestedFix: 'No action required.'
    });
  }
  if (stallReason) stallReason = null;
  lastStallNotified = false;
  return getAutoTraderStatus(nowMs);
}

function classifyActual(nowMs: number): { actual: AutoTraderActual; reason: string | null } {
  if (!state.desiredRunning) return { actual: 'STOPPED', reason: null };
  // When the server executor owns execution, judge liveness by the SERVER
  // heartbeat, not the browser's — otherwise an open tab hides a dead server.
  const source = serverExecutorOwnsExecution ? lastServerHeartbeatAtMs : lastHeartbeatAtMs;
  if (source === null) {
    if (recoveryState === 'AWAITING_EXECUTOR') {
      return { actual: 'AWAITING_EXECUTOR', reason: stallReason };
    }
    // A START with no heartbeat must not report STARTING forever: that hides a
    // dead executor behind an animated "starting..." button. After the grace
    // window classify it STALLED with the actual likely causes so the operator
    // (and the watchdog alert) can act on it.
    const startedAt = startRequestedAtMs ?? state.updatedAtMs;
    const age = startedAt === null ? 0 : Math.max(0, nowMs - startedAt);
    if (age > AUTOTRADER_STALL_THRESHOLD_MS) {
      return {
        actual: 'STALLED',
        reason: `AutoTrader START was requested ${Math.round(age / 1000)}s ago but no executor has reported a cycle. No tab is executing: another open tab may own automation, the browser may lack Web Locks (non-HTTPS/unsupported), the tab may be offline, or local AutoTrader is off.`
      };
    }
    return { actual: 'STARTING', reason: stallReason };
  }
  const age = nowMs - source;
  if (age > AUTOTRADER_STALL_THRESHOLD_MS) {
    const who = serverExecutorOwnsExecution ? 'server executor' : 'AutoTrader';
    return { actual: 'STALLED', reason: `No ${who} cycle for ${Math.round(age / 1000)}s (expected every 2.5s).` };
  }
  return { actual: 'RUNNING', reason: null };
}

/** Called by the server executor when it stops owning execution. */
export function markServerExecutorInactive(): void {
  serverExecutorOwnsExecution = false;
}

export function getAutoTraderStatus(nowMs: number = Date.now()): AutoTraderStatus {
  const { actual, reason } = classifyActual(nowMs);
  const liveArmActive = isLiveArmed(nowMs);
  const effectiveMode: AutoTraderMode = state.desiredMode === 'LIVE' && liveArmActive ? 'LIVE' : 'SHADOW';
  return {
    desiredRunning: state.desiredRunning,
    desiredMode: state.desiredMode,
    effectiveMode,
    actual,
    stallReason: reason,
    recoveryState,
    updatedAtMs: state.updatedAtMs,
    updatedBy: state.updatedBy,
    lastHeartbeatAtMs,
    lastServerHeartbeatAtMs,
    lastCycleAtMs: lastHeartbeat?.cycleAtMs ?? null,
    heartbeatAgeMs: (serverExecutorOwnsExecution ? lastServerHeartbeatAtMs : lastHeartbeatAtMs) === null
      ? null
      : Math.max(0, nowMs - (serverExecutorOwnsExecution ? lastServerHeartbeatAtMs! : lastHeartbeatAtMs!)),
    cycleCount: state.cycleCount,
    positions: lastHeartbeat?.positions ?? null,
    pendingOrders: lastHeartbeat?.pendingOrders ?? null,
    reconciliationClean: lastHeartbeat?.reconciliationClean ?? null,
    feedAgeMs: lastHeartbeat?.feedAgeMs ?? null,
    launchConfig: { ...state.launchConfig },
    liveArmActive
  };
}

/**
 * One watchdog tick: classify, alert on transition into STALLED, and never stay
 * silent about it. Bounded work; safe to call from an interval or a scheduler.
 */
export function runAutoTraderWatchdog(nowMs: number = Date.now()): AutoTraderStatus {
  const status = getAutoTraderStatus(nowMs);
  if (status.actual === 'STALLED') {
    stallReason = status.stallReason;
    if (!lastStallNotified) {
      lastStallNotified = true;
      notify({
        severity: 'CRITICAL',
        component: 'AUTOTRADER',
        eventCode: 'CYCLE_STALLED',
        title: 'AutoTrader cycles STOPPED',
        whatHappened: status.stallReason || 'No heartbeat received within the expected cadence.',
        impact: 'No scanning, evaluation, exits or reconciliation are running.',
        automaticActionTaken: 'Server flagged the stall; awaiting executor recovery.',
        humanActionRequired: 'Open the terminal to resume, or press STOP and restart.',
        suggestedFix: 'Ensure a browser tab is open and signed in, or configure always-on server execution (see deployment TODO).'
      });
      recoveryState = 'NEEDS_OPERATOR';
    }
    // Re-read so the RETURNED status carries the recovery classification.
    return getAutoTraderStatus(nowMs);
  }
  return status;
}

/** Start the bounded watchdog. Idempotent; the timer never keeps the process alive. */
export function startAutoTraderWatchdog(intervalMs = 10_000): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    try {
      runAutoTraderWatchdog();
    } catch {
      // a watchdog failure must never crash the server
    }
  }, intervalMs);
  if (typeof (watchdogTimer as { unref?: () => void }).unref === 'function') {
    (watchdogTimer as { unref: () => void }).unref();
  }
}

export function stopAutoTraderWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

/** Test/dev helper: forget all in-memory state and remove the persisted file. */
export function resetAutoTraderState(): void {
  state = { ...DEFAULT_STATE };
  lastHeartbeat = null;
  lastHeartbeatAtMs = null;
  lastServerHeartbeatAtMs = null;
  serverExecutorOwnsExecution = false;
  recoveryState = 'NONE';
  stallReason = null;
  startRequestedAtMs = null;
  lastStallNotified = false;
  try {
    if (fs.existsSync(STATE_FILE)) fs.rmSync(STATE_FILE, { force: true });
  } catch {
    // ignore
  }
}
