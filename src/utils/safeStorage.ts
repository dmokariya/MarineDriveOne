// src/utils/safeStorage.ts
// MarineDrive Safe Storage & Quota Shield
// GG-065 / GG-066: Storage quota protection, diagnostics, and graceful auto-prune

export interface StorageUsageReport {
  usedBytes: number;
  usedKB: number;
  usedMB: number;
  itemCount: number;
  topKeys: Array<{ key: string; sizeKB: number }>;
}

export interface PruneResult {
  freedBytes: number;
  freedKB: number;
  itemsPruned: number;
  preservedKeys: string[];
}

// Critical keys that MUST NEVER be pruned during automatic or manual cleanup
const PROTECTED_KEYS = new Set([
  'zerodha_api_key',
  'zerodha_api_secret',
  'zerodha_access_token',
  'zerodha_user_id',
  'zerodha_is_connected',
  'alpaca_api_key',
  'alpaca_api_secret',
  'alpaca_environment',
  'marinedrive_master_password',
  'marinedrive_master_password',
  'marinedrive_auth_token',
  'marinedrive_trading_mode',
  'marinedrive_trading_mode',
  'marinedrive_settings',
  'marinedrive_terminal_settings',
  'marinedrive_terminal_settings'
]);

// Keys prioritized for pruning when storage space is low
const DISPOSABLE_KEY_PREFIXES = [
  'marinedrive_opportunity_replays',
  'marinedrive_counterfactuals',
  'marinedrive_execution_logs',
  'marinedrive_historical_matches',
  'marinedrive_regression_errors',
  'marinedrive_raw_depth_evidence',
  'marinedrive_option_chain_cache',
  'marinedrive_candles_cache',
  'marinedrive_opportunity_replays',
  'marinedrive_execution_logs',
  'marinedrive_candles_cache',
  'temp_',
  'debug_'
];

/**
 * Calculates current localStorage total usage in Kilobytes (KB).
 */
export function getLocalStorageUsageKB(): number {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 0;
  }
  try {
    let totalBytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        const val = localStorage.getItem(key) || '';
        // 2 bytes per UTF-16 code unit
        totalBytes += (key.length + val.length) * 2;
      }
    }
    return Math.round((totalBytes / 1024) * 100) / 100;
  } catch {
    return 0;
  }
}

/**
 * Returns a detailed report of storage usage and top consumers.
 */
export function getDetailedStorageReport(): StorageUsageReport {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { usedBytes: 0, usedKB: 0, usedMB: 0, itemCount: 0, topKeys: [] };
  }
  try {
    let totalBytes = 0;
    const items: Array<{ key: string; sizeKB: number }> = [];

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        const val = localStorage.getItem(key) || '';
        const sizeBytes = (key.length + val.length) * 2;
        totalBytes += sizeBytes;
        items.push({ key, sizeKB: Math.round((sizeBytes / 1024) * 100) / 100 });
      }
    }

    items.sort((a, b) => b.sizeKB - a.sizeKB);

    return {
      usedBytes: totalBytes,
      usedKB: Math.round((totalBytes / 1024) * 100) / 100,
      usedMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
      itemCount: items.length,
      topKeys: items.slice(0, 8)
    };
  } catch {
    return { usedBytes: 0, usedKB: 0, usedMB: 0, itemCount: 0, topKeys: [] };
  }
}

/**
 * Performs a safe prune of disposable caches and excess historical logs
 * while guaranteeing broker credentials, trading modes, and master PINs remain intact.
 */
export function performManualStoragePrune(): PruneResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { freedBytes: 0, freedKB: 0, itemsPruned: 0, preservedKeys: [] };
  }

  const initialKB = getLocalStorageUsageKB();
  let itemsPruned = 0;
  const preservedKeys: string[] = [];

  const keysToRemove: string[] = [];
  const keysToTrim: string[] = [];

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;

    if (PROTECTED_KEYS.has(key)) {
      preservedKeys.push(key);
      continue;
    }

    const isDisposable = DISPOSABLE_KEY_PREFIXES.some(prefix => key.startsWith(prefix) || key.includes(prefix));
    if (isDisposable) {
      keysToRemove.push(key);
    } else if (key.includes('positions') || key.includes('order_history') || key.includes('trade_journal')) {
      keysToTrim.push(key);
    }
  }

  // 1. Remove disposable items
  for (const key of keysToRemove) {
    try {
      localStorage.removeItem(key);
      itemsPruned++;
    } catch {
      // Ignore removal failure
    }
  }

  // 2. Trim large bounded history collections to latest 50 items
  for (const key of keysToTrim) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 50) {
          const trimmed = parsed.slice(-50);
          localStorage.setItem(key, JSON.stringify(trimmed));
          itemsPruned++;
        }
      }
    } catch {
      // Ignore parse failure
    }
  }

  const finalKB = getLocalStorageUsageKB();
  const freedKB = Math.max(0, Math.round((initialKB - finalKB) * 100) / 100);
  const freedBytes = Math.round(freedKB * 1024);

  return {
    freedBytes,
    freedKB,
    itemsPruned,
    preservedKeys
  };
}

let isShieldInstalled = false;
let originalSetItem: ((key: string, value: string) => void) | null = null;

/**
 * Installs a global defensive interceptor on window.Storage.prototype.setItem
 * to catch QuotaExceededError, auto-prune disposable data, and prevent white-screen crashes.
 */
export function installGlobalStorageQuotaShield(): () => void {
  if (isShieldInstalled || typeof window === 'undefined' || !window.Storage) {
    return () => {};
  }

  try {
    originalSetItem = Storage.prototype.setItem;

    Storage.prototype.setItem = function (key: string, value: string) {
      try {
        originalSetItem!.call(this, key, value);
      } catch (err: any) {
        const isQuotaError = 
          err?.name === 'QuotaExceededError' ||
          err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
          err?.code === 22 ||
          err?.code === 1014;

        if (isQuotaError && this === window.localStorage) {
          console.warn(`[SafeStorage Shield] QuotaExceededError on key "${key}". Running emergency prune...`);
          try {
            performManualStoragePrune();
            // Retry write after emergency prune
            originalSetItem!.call(this, key, value);
            console.info(`[SafeStorage Shield] Successfully wrote "${key}" after emergency prune.`);
            return;
          } catch (retryErr) {
            console.error(`[SafeStorage Shield] Critical: Storage full even after emergency prune. Suppressing write crash for "${key}".`, retryErr);
            return;
          }
        }
        throw err;
      }
    };

    isShieldInstalled = true;
  } catch (e) {
    console.error('[SafeStorage Shield] Failed to install storage quota shield', e);
  }

  return () => {
    if (isShieldInstalled && originalSetItem && typeof window !== 'undefined' && window.Storage) {
      Storage.prototype.setItem = originalSetItem;
      isShieldInstalled = false;
      originalSetItem = null;
    }
  };
}
