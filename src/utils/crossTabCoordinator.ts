// src/utils/crossTabCoordinator.ts
// Cross-tab coordination for multi-tab browser sessions:
// 1. Synchronizes auth state and emergency latch clear events across all open tabs.
// 2. Single Leader Election: ensures only ONE active tab executes automated orders,
//    preventing duplicate orders if a user has multiple tabs open.
// US/Alpaca-adapted (marinedrive namespace; Web Locks ownership remains authoritative).

export type CrossTabMessageType =
  | 'AUTH_STATE_CHANGED'
  | 'EMERGENCY_LATCH_CLEARED'
  | 'LEADER_HEARTBEAT'
  | 'CLAIM_LEADER';

export interface CrossTabMessage {
  type: CrossTabMessageType;
  tabId: string;
  timestamp: number;
  payload?: any;
}

const TAB_ID = 'tab_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);
const CHANNEL_NAME = 'marinedrive_cross_tab';
const LEADER_LOCK_KEY = 'marinedrive_tab_leader_id';
const LEADER_HEARTBEAT_KEY = 'marinedrive_tab_leader_heartbeat';
const HEARTBEAT_INTERVAL_MS = 1200;
const LEADER_TIMEOUT_MS = 3000;

let channel: BroadcastChannel | null = null;
// Fail-closed leadership — a tab is NOT leader until positively confirmed.
let isLeader = false;
let leaderTimer: ReturnType<typeof setInterval> | null = null;
const leaderListeners = new Set<(isLeader: boolean) => void>();

export function userScopedLockScope(userKey?: string): string {
  if (userKey && userKey.trim()) {
    return userKey.trim().toLowerCase().replace(/[^a-z0-9@._-]/gi, '_');
  }
  const stored = typeof localStorage !== 'undefined'
    ? (localStorage.getItem('marinedrive_user_email') || '')
    : '';
  if (stored && stored.trim()) return stored.trim().toLowerCase().replace(/[^a-z0-9@._-]/gi, '_');
  return 'anon';
}

function leaderKeys(scope: string): { lock: string; heartbeat: string } {
  return { lock: `${LEADER_LOCK_KEY}:${scope}`, heartbeat: `${LEADER_HEARTBEAT_KEY}:${scope}` };
}

function notifyLeaderListeners(val: boolean) {
  if (isLeader !== val) {
    isLeader = val;
    leaderListeners.forEach((fn) => {
      try {
        fn(val);
      } catch (err) {
        console.error('[CrossTab] Error in leader listener:', err);
      }
    });
  }
}

export function getTabId(): string {
  return TAB_ID;
}

export function isTabExecutionLeader(): boolean {
  return isLeader;
}

export function subscribeToLeaderStatus(listener: (isLeader: boolean) => void): () => void {
  leaderListeners.add(listener);
  listener(isLeader);
  return () => {
    leaderListeners.delete(listener);
  };
}

export function broadcastCrossTabMessage(type: CrossTabMessageType, payload?: any): void {
  const msg: CrossTabMessage = { type, tabId: TAB_ID, timestamp: Date.now(), payload };

  try {
    if (channel) channel.postMessage(msg);
  } catch (err) {
    console.warn('[CrossTab] broadcast error:', err);
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('marinedrive_sync_event', JSON.stringify(msg));
    }
  } catch {}
}

function handleIncomingMessage(msg: CrossTabMessage) {
  if (!msg || msg.tabId === TAB_ID) return;

  if (msg.type === 'AUTH_STATE_CHANGED') {
    if (msg.payload?.email && typeof localStorage !== 'undefined') {
      localStorage.setItem('marinedrive_user_email', msg.payload.email);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('marinedrive:user-changed', { detail: msg.payload }));
    }
  } else if (msg.type === 'EMERGENCY_LATCH_CLEARED') {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('marinedrive:latch-cleared'));
    }
  } else if (msg.type === 'LEADER_HEARTBEAT') {
    if (isLeader && msg.tabId !== TAB_ID) {
      if (msg.tabId < TAB_ID) notifyLeaderListeners(false);
    }
  }
}

function checkAndClaimLeadership() {
  if (typeof localStorage === 'undefined') {
    notifyLeaderListeners(false);
    return;
  }

  try {
    const keys = leaderKeys(userScopedLockScope());
    const currentLeader = localStorage.getItem(keys.lock);
    const lastHeartbeatStr = localStorage.getItem(keys.heartbeat);
    const lastHeartbeat = lastHeartbeatStr ? parseInt(lastHeartbeatStr, 10) : 0;
    const now = Date.now();

    const leaderStale = !lastHeartbeat || (now - lastHeartbeat) > LEADER_TIMEOUT_MS;

    if (!currentLeader || currentLeader === TAB_ID || leaderStale) {
      localStorage.setItem(keys.lock, TAB_ID);
      localStorage.setItem(keys.heartbeat, now.toString());
      notifyLeaderListeners(true);
      broadcastCrossTabMessage('LEADER_HEARTBEAT');
    } else {
      notifyLeaderListeners(false);
    }
  } catch {
    // Fail-closed: storage unreadable -> not leader (never claim silently).
    notifyLeaderListeners(false);
  }
}

/** Initializes the cross-tab coordinator. Call once on application bootstrap. */
export function initCrossTabCoordinator(): () => void {
  if (typeof window === 'undefined') return () => {};

  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event) => {
        handleIncomingMessage(event.data);
      };
    }
  } catch (e) {
    console.warn('[CrossTab] BroadcastChannel unsupported, using storage events');
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === 'marinedrive_sync_event' && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        handleIncomingMessage(parsed);
      } catch {}
    }
  };
  window.addEventListener('storage', onStorage);

  checkAndClaimLeadership();
  leaderTimer = setInterval(() => {
    checkAndClaimLeadership();
  }, HEARTBEAT_INTERVAL_MS);

  const onUnload = () => {
    if (isLeader) {
      try {
        const keys = leaderKeys(userScopedLockScope());
        if (localStorage.getItem(keys.lock) === TAB_ID) {
          localStorage.removeItem(keys.lock);
          localStorage.removeItem(keys.heartbeat);
        }
      } catch {}
    }
  };
  window.addEventListener('beforeunload', onUnload);

  return () => {
    if (leaderTimer) clearInterval(leaderTimer);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('beforeunload', onUnload);
    if (channel) {
      try {
        channel.close();
      } catch {}
      channel = null;
    }
  };
}
