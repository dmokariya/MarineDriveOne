// src/utils/istClock.ts
// Canonical India Standard Time (IST = UTC+5:30) helpers.
// Leaf module: imports nothing project-specific so any client or server module can use
// it without creating a circular import. This is the single source of truth for IST
// convention (offset constant + YYYY-MM-DD date key + minutes-of-day), replacing the
// previously duplicated inline implementations across ~7 files.

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const IST_TIMEZONE = 'Asia/Kolkata';

/** IST calendar-date key (YYYY-MM-DD) for a UTC epoch-millis timestamp. */
export function istDateKey(ms: number = Date.now()): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Minutes since midnight in IST for a UTC epoch-millis timestamp (0..1439). */
export function istMinutesOfDay(ms: number = Date.now()): number {
  const ist = new Date(ms + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}
