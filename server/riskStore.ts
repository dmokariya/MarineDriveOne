// server/riskStore.ts
// Persistent Server Risk Store & Risk Engine State (Multi-User Partitioned)
// Persists critical risk state across server restarts to enforce strict RMS protection per trader account

import fs from 'fs';
import path from 'path';
import { LIVE_DAILY_LOSS_LIMIT_PCT } from '../src/config/riskPolicy.js';
import { getTodayISTDateString } from '../src/utils/marketCalendar.js';
import { mirrorRiskStateToDurable, loadRiskStateFromDurable } from './riskStoreDurable.js';
import { getLiveControl } from './liveControlState.js';

export interface PersistentRiskState {
  userId?: string;
  isServerKillSwitchActive: boolean;
  killSwitchReason: string;
  killSwitchUpdatedAt: string;
  dailyRealizedPnlUSD: number;
  dailyLossLimitPct: number;
  consecutiveLossCount: number;
  maxConsecutiveLosses: number; // e.g. 3
  accountEquity: number; // default 100,000 INR
  maxPortfolioDirectionalLimit: number; // max 3 concurrent correlated positions
  riskPerTradePct: number; // default 0.5%
  slippageTolerancePct: number; // default 1.5%
  staleThresholdMs: number; // default 3000ms
  // YYYY-MM-DD in US/Eastern (ET). Name retained for persisted-schema
  // compatibility; `getTodayISTDateString` is an alias of `getTodayETDateString`.
  lastResetDateIST: string;
  lastTradeTimestamp: number;
  totalOrdersPlacedToday: number;
  updatedAt: string;
}

const DATA_DIR = (process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_FILE_PATH = path.join(DATA_DIR, 'server_risk_state.json');
const BACKUP_FILE_PATH = path.join(DATA_DIR, 'server_risk_state.backup.json');

export const DEFAULT_USER_ID = 'default_user';

let stateRevision = 0;
let isFailClosedActive = false;
// Set true only when initRiskStore found NO local state and started fresh, so
// hydrateRiskStateFromDurable() knows whether to consult the durable backend.
let wasFreshInit = false;

// Global master kill switch for emergency infrastructure shutdowns
let globalMasterKillSwitch: { active: boolean; reason: string; updatedAt: string } = {
  active: false,
  reason: '',
  updatedAt: new Date().toISOString()
};

// In-memory partitioned risk state per user
const userRiskStates = new Map<string, PersistentRiskState>();

export function createDefaultUserRiskState(userId: string = DEFAULT_USER_ID): PersistentRiskState {
  return {
    userId,
    isServerKillSwitchActive: false,
    killSwitchReason: '',
    killSwitchUpdatedAt: new Date().toISOString(),
    dailyRealizedPnlUSD: 0,
    dailyLossLimitPct: LIVE_DAILY_LOSS_LIMIT_PCT,
    consecutiveLossCount: 0,
    maxConsecutiveLosses: 3,
    accountEquity: 100000,
    maxPortfolioDirectionalLimit: 3,
    riskPerTradePct: 0.5,
    slippageTolerancePct: 1.5,
    staleThresholdMs: 3000,
    lastResetDateIST: getTodayISTDateString(),
    lastTradeTimestamp: 0,
    totalOrdersPlacedToday: 0,
    updatedAt: new Date().toISOString()
  };
}

function sanitizeUserId(userId?: string | null): string {
  if (!userId || typeof userId !== 'string') return DEFAULT_USER_ID;
  const trimmed = userId.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_USER_ID;
}

function parseAndLoadState(parsed: any): boolean {
  if (!parsed || typeof parsed !== 'object') return false;

  if (typeof parsed.revision === 'number') {
    stateRevision = Math.max(stateRevision, parsed.revision);
  }

  if (parsed.users && typeof parsed.users === 'object') {
    if (parsed.globalMasterKillSwitch) {
      globalMasterKillSwitch = { ...parsed.globalMasterKillSwitch };
    }
    for (const [uid, uState] of Object.entries(parsed.users)) {
      userRiskStates.set(uid, {
        ...createDefaultUserRiskState(uid),
        ...(uState as any),
        userId: uid,
        dailyLossLimitPct: LIVE_DAILY_LOSS_LIMIT_PCT
      });
    }
    return true;
  } else if (parsed.dailyRealizedPnlUSD !== undefined || parsed.isServerKillSwitchActive !== undefined) {
    // Legacy single-user object format -> map to default_user
    userRiskStates.set(DEFAULT_USER_ID, {
      ...createDefaultUserRiskState(DEFAULT_USER_ID),
      ...parsed,
      userId: DEFAULT_USER_ID,
      dailyLossLimitPct: LIVE_DAILY_LOSS_LIMIT_PCT
    });
    return true;
  }
  return false;
}

/**
 * Initialize and load persisted states from disk with backup fallback and fail-closed defense
 */
export function initRiskStore(): PersistentRiskState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    let loadedSuccessfully = false;

    // 1. Try primary state file
    if (fs.existsSync(STATE_FILE_PATH)) {
      try {
        const fileData = fs.readFileSync(STATE_FILE_PATH, 'utf-8');
        const parsed = JSON.parse(fileData);
        if (parseAndLoadState(parsed)) {
          loadedSuccessfully = true;
          isFailClosedActive = false;
          console.log(`[Risk Store] Loaded persistent risk state from disk (rev ${stateRevision}, ${userRiskStates.size} user partition(s)).`);
        }
      } catch (primaryErr: any) {
        console.error(`[Risk Store] Corrupted primary state file:`, primaryErr.message);
      }
    }

    // 2. Try backup mirror if primary failed
    if (!loadedSuccessfully && fs.existsSync(BACKUP_FILE_PATH)) {
      try {
        const backupData = fs.readFileSync(BACKUP_FILE_PATH, 'utf-8');
        const parsedBackup = JSON.parse(backupData);
        if (parseAndLoadState(parsedBackup)) {
          loadedSuccessfully = true;
          isFailClosedActive = false;
          console.warn(`[Risk Store] Recovered risk state from backup mirror (rev ${stateRevision}).`);
          saveAllRiskStatesToDisk();
        }
      } catch (backupErr: any) {
        console.error(`[Risk Store] Corrupted backup state file:`, backupErr.message);
      }
    }

    if (!loadedSuccessfully) {
      if (fs.existsSync(STATE_FILE_PATH) || fs.existsSync(BACKUP_FILE_PATH)) {
        // Files existed but were corrupt -> FAIL CLOSED
        isFailClosedActive = true;
        globalMasterKillSwitch = {
          active: true,
          reason: 'FAIL_CLOSED: Authoritative risk state unreadable or corrupted',
          updatedAt: new Date().toISOString()
        };
        const failClosedState = createDefaultUserRiskState(DEFAULT_USER_ID);
        failClosedState.isServerKillSwitchActive = true;
        failClosedState.killSwitchReason = 'FAIL_CLOSED: Authoritative risk state unreadable or corrupted';
        userRiskStates.set(DEFAULT_USER_ID, failClosedState);
        console.error(`[Risk Store] FAIL CLOSED ENGAGED: Corrupted state prevented clean load.`);
      } else {
        // Fresh brand new initialization
        isFailClosedActive = false;
        wasFreshInit = true;
        userRiskStates.set(DEFAULT_USER_ID, createDefaultUserRiskState(DEFAULT_USER_ID));
        saveAllRiskStatesToDisk();
        console.log(`[Risk Store] Initialized fresh persistent risk state at ${STATE_FILE_PATH}`);
      }
    }
  } catch (err: any) {
    console.error(`[Risk Store] Critical error during init:`, err.message);
    isFailClosedActive = true;
    globalMasterKillSwitch = {
      active: true,
      reason: `FAIL_CLOSED: ${err.message}`,
      updatedAt: new Date().toISOString()
    };
    const failClosedState = createDefaultUserRiskState(DEFAULT_USER_ID);
    failClosedState.isServerKillSwitchActive = true;
    failClosedState.killSwitchReason = `FAIL_CLOSED: ${err.message}`;
    userRiskStates.set(DEFAULT_USER_ID, failClosedState);
  }

  const defaultState = getRiskState(DEFAULT_USER_ID);
  return defaultState;
}

/**
 * Check if the trading day in US/Eastern (ET) has changed for a user, and reset
 * daily stats if so. ET is the correct US-session boundary; an IST/UTC boundary
 * would reset the daily loss limit mid-session.
 */
function checkUserDailyRollover(state: PersistentRiskState): boolean {
  const todayET = getTodayISTDateString();
  if (state.lastResetDateIST !== todayET) {
    console.log(`[Risk Store] New trading day detected in ET for user ${state.userId || 'default'} (${todayET} vs previous ${state.lastResetDateIST}). Resetting daily stats.`);
    state.dailyRealizedPnlUSD = 0;
    state.consecutiveLossCount = 0;
    state.totalOrdersPlacedToday = 0;
    state.lastResetDateIST = todayET;
    state.updatedAt = new Date().toISOString();
    return true;
  }
  return false;
}

export function getRiskStoreRevision(): number {
  return stateRevision;
}

export function isRiskStoreFailClosed(): boolean {
  return isFailClosedActive;
}

/**
 * Build the serialized risk-state payload (increments the revision exactly once).
 */
function buildRiskStatePayload(): Record<string, unknown> {
  stateRevision++;
  const serializedUsers: Record<string, PersistentRiskState> = {};
  for (const [uid, state] of userRiskStates.entries()) {
    serializedUsers[uid] = state;
  }

  return {
    version: 'v2_multi_user',
    revision: stateRevision,
    globalMasterKillSwitch,
    users: serializedUsers,
    updatedAt: new Date().toISOString()
  };
}

/**
 * Save all risk states to disk atomically with backup mirror, and mirror to the
 * durable backend so kill-switch/daily-loss state survives a Cloud Run redeploy.
 */
function saveAllRiskStatesToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload = buildRiskStatePayload();
    const payloadJson = JSON.stringify(payload, null, 2);
    const tempFile = `${STATE_FILE_PATH}.tmp`;
    fs.writeFileSync(tempFile, payloadJson, 'utf-8');
    fs.renameSync(tempFile, STATE_FILE_PATH);

    // Also maintain a backup mirror
    const tempBackup = `${BACKUP_FILE_PATH}.tmp`;
    fs.writeFileSync(tempBackup, payloadJson, 'utf-8');
    fs.renameSync(tempBackup, BACKUP_FILE_PATH);

    // Durable mirror (Firestore): fire-and-forget, never blocks execution.
    mirrorRiskStateToDurable(payload);
  } catch (err: any) {
    console.error(`[Risk Store] Error saving risk state to disk:`, err.message);
  }
}

/**
 * Hydrate the in-memory risk store from a serialized payload (used by the durable
 * backend on a fresh Cloud Run instance where no local file exists).
 */
export function hydrateRiskStateFromPayload(payload: unknown): boolean {
  return parseAndLoadState(payload as any);
}

/**
 * Engage the fail-closed kill switch (used when authoritative state is
 * unreadable/unreachable so a prior emergency halt is never silently dropped).
 */
export function engageRiskStoreFailClosed(reason: string): void {
  isFailClosedActive = true;
  globalMasterKillSwitch = {
    active: true,
    reason,
    updatedAt: new Date().toISOString()
  };
  const failClosedState = createDefaultUserRiskState(DEFAULT_USER_ID);
  failClosedState.isServerKillSwitchActive = true;
  failClosedState.killSwitchReason = reason;
  userRiskStates.set(DEFAULT_USER_ID, failClosedState);
  saveAllRiskStatesToDisk();
  console.error(`[Risk Store] FAIL CLOSED ENGAGED: ${reason}`);
}

/**
 * On a fresh instance (no local state file), restore the risk store from the
 * durable backend. If the backend is configured but unreachable, fail closed so a
 * previously-engaged kill switch is never silently dropped.
 */
export async function hydrateRiskStateFromDurable(): Promise<boolean> {
  if (!wasFreshInit) return false; // local file was already authoritative
  const load = await loadRiskStateFromDurable();
  if (load.kind === 'unreachable') {
    engageRiskStoreFailClosed('Durable risk state unreachable on a fresh instance');
    return false;
  }
  if (load.kind === 'present' && load.payload && typeof load.payload === 'object') {
    if (hydrateRiskStateFromPayload(load.payload)) {
      saveAllRiskStatesToDisk();
      console.log('[Risk Store] Hydrated risk state from durable backend.');
      return true;
    }
  }
  return false;
}

/**
 * Get the risk state for a specific user (or default user).
 * Returns merged active kill-switch status if global master kill switch is engaged.
 */
export function getRiskState(userId?: string): PersistentRiskState {
  const uid = sanitizeUserId(userId);
  let state = userRiskStates.get(uid);
  if (!state) {
    state = createDefaultUserRiskState(uid);
    userRiskStates.set(uid, state);
    saveAllRiskStatesToDisk();
  }

  const rolledOver = checkUserDailyRollover(state);
  if (rolledOver) {
    saveAllRiskStatesToDisk();
  }

  // If global master kill switch is active, reflect it in the returned state
  const isKillSwitchActive = globalMasterKillSwitch.active || state.isServerKillSwitchActive;
  const killSwitchReason = globalMasterKillSwitch.active
    ? `[GLOBAL EMERGENCY] ${globalMasterKillSwitch.reason || 'Master emergency halt'}`
    : state.killSwitchReason;

  return {
    ...state,
    isServerKillSwitchActive: isKillSwitchActive,
    killSwitchReason: killSwitchReason
  };
}

/**
 * Update server emergency kill switch for a specific user (or global master)
 */
export function setServerKillSwitch(
  active: boolean,
  reason?: string,
  userId?: string,
  isGlobalMaster: boolean = false
): PersistentRiskState {
  const uid = sanitizeUserId(userId);

  if (isGlobalMaster) {
    globalMasterKillSwitch = {
      active: !!active,
      reason: reason || (active ? 'Global Master Emergency Halt' : ''),
      updatedAt: new Date().toISOString()
    };
    saveAllRiskStatesToDisk();
    // A kill switch engaged on ONE instance must stop NEW exposure on EVERY
    // instance. This is the single choke point every kill-switch writer uses, so
    // no caller can forget to publish the halt.
    void getLiveControl().setRiskHalt(!!active, { reason: reason || 'Global Master Emergency Halt' }).catch(() => {});
    console.log(`[Risk Store] Global Master Kill Switch updated: active=${globalMasterKillSwitch.active}`);
    return getRiskState(uid);
  }

  let state = userRiskStates.get(uid);
  if (!state) {
    state = createDefaultUserRiskState(uid);
    userRiskStates.set(uid, state);
  }

  checkUserDailyRollover(state);
  state.isServerKillSwitchActive = !!active;
  state.killSwitchReason = reason || (active ? 'User Emergency Stop Engaged' : '');
  state.killSwitchUpdatedAt = new Date().toISOString();
  state.updatedAt = new Date().toISOString();
  saveAllRiskStatesToDisk();
  void getLiveControl().setRiskHalt(!!active, { reason: state.killSwitchReason }).catch(() => {});

  console.log(`[Risk Store] Kill switch updated for user ${uid}: active=${state.isServerKillSwitchActive}, reason="${state.killSwitchReason}"`);
  return getRiskState(uid);
}

/**
 * Update risk management parameters for a specific user
 */
export function updateRiskParameters(
  params: Partial<PersistentRiskState>,
  userId?: string
): PersistentRiskState {
  const uid = sanitizeUserId(userId);
  let state = userRiskStates.get(uid);
  if (!state) {
    state = createDefaultUserRiskState(uid);
    userRiskStates.set(uid, state);
  }

  checkUserDailyRollover(state);
  Object.assign(state, params, {
    userId: uid,
    dailyLossLimitPct: LIVE_DAILY_LOSS_LIMIT_PCT,
    updatedAt: new Date().toISOString()
  });

  saveAllRiskStatesToDisk();
  return getRiskState(uid);
}

/**
 * Record a completed trade result to update daily PnL and consecutive loss tracking for a user
 */
export function recordTradeResult(pnlUSD: number, userId?: string): PersistentRiskState {
  const uid = sanitizeUserId(userId);
  let state = userRiskStates.get(uid);
  if (!state) {
    state = createDefaultUserRiskState(uid);
    userRiskStates.set(uid, state);
  }

  checkUserDailyRollover(state);
  state.dailyRealizedPnlUSD = +(state.dailyRealizedPnlUSD + pnlUSD).toFixed(2);
  state.lastTradeTimestamp = Date.now();
  state.totalOrdersPlacedToday += 1;

  if (pnlUSD < 0) {
    state.consecutiveLossCount += 1;
    console.warn(`[Risk Store] Loss recorded for ${uid}: -$${Math.abs(pnlUSD)}. Consecutive loss count: ${state.consecutiveLossCount}`);
  } else if (pnlUSD > 0) {
    state.consecutiveLossCount = 0;
    console.log(`[Risk Store] Profit recorded for ${uid}: +$${pnlUSD}. Consecutive loss count reset to 0.`);
  }

  state.updatedAt = new Date().toISOString();
  saveAllRiskStatesToDisk();
  return getRiskState(uid);
}

/**
 * Record an order placement for a user
 */
export function recordOrderPlaced(userId?: string): PersistentRiskState {
  const uid = sanitizeUserId(userId);
  let state = userRiskStates.get(uid);
  if (!state) {
    state = createDefaultUserRiskState(uid);
    userRiskStates.set(uid, state);
  }

  checkUserDailyRollover(state);
  state.totalOrdersPlacedToday += 1;
  state.lastTradeTimestamp = Date.now();
  state.updatedAt = new Date().toISOString();
  saveAllRiskStatesToDisk();
  return getRiskState(uid);
}

/**
 * Reset risk and trade metrics for a clean Day 1 start for a specific user (or all users)
 */
export function resetRiskStateToDayOne(userId?: string): PersistentRiskState {
  const uid = sanitizeUserId(userId);
  const fresh = createDefaultUserRiskState(uid);
  userRiskStates.set(uid, fresh);
  saveAllRiskStatesToDisk();
  console.log(`[Risk Store] Reset risk state to Day 1 fresh start for user ${uid}.`);
  return getRiskState(uid);
}
