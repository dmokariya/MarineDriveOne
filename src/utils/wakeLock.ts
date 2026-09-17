// src/utils/wakeLock.ts
// Screen Wake Lock utility for mobile & desktop. Prevents the OS from dimming the
// screen or sleeping the CPU while AutoTrader is active. Fails gracefully when the
// API is unsupported or permission is denied.

let wakeLockSentinel: any = null;
let isReacquiring = false;

/** Requests a screen wake lock. Returns true when acquired, false otherwise. */
export async function requestScreenWakeLock(): Promise<boolean> {
  if (typeof window === 'undefined' || !('wakeLock' in navigator)) {
    return false;
  }

  try {
    if (wakeLockSentinel && !wakeLockSentinel.released) {
      return true;
    }

    wakeLockSentinel = await (navigator as any).wakeLock.request('screen');

    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });

    return true;
  } catch (err) {
    console.warn('[WakeLock] Unable to acquire screen wake lock:', err);
    wakeLockSentinel = null;
    return false;
  }
}

/** Releases the active screen wake lock. */
export async function releaseScreenWakeLock(): Promise<void> {
  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {
      // Ignore release errors
    } finally {
      wakeLockSentinel = null;
    }
  }
}

/** Re-acquires the wake lock when the page becomes visible again. */
export function setupWakeLockReacquisition(isEnabled: () => boolean): () => void {
  if (typeof document === 'undefined') return () => {};

  const handleVisibilityChange = async () => {
    if (document.visibilityState === 'visible' && isEnabled() && !isReacquiring) {
      isReacquiring = true;
      try {
        await requestScreenWakeLock();
      } finally {
        isReacquiring = false;
      }
    }
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  return () => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}

/** True when the screen wake lock is currently active. */
export function isScreenWakeLockActive(): boolean {
  return Boolean(wakeLockSentinel && !wakeLockSentinel.released);
}
