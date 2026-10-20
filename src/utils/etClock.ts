// src/utils/etClock.ts
// Canonical US Eastern Time (ET = America/New_York) helpers.
// Leaf module: imports nothing project-specific so any client or server module can use
// it without creating a circular import. Single source of truth for ET
// convention (offset derived via Intl, ET date key + minutes-of-day).

export const ET_TIMEZONE = 'America/New_York';

// Cached formatter: `toLocaleDateString` rebuilds an ICU formatter on every call,
// which is catastrophically slow when run per-row over a large evidence store.
const etDatePartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: ET_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** ET calendar-date key (YYYY-MM-DD) for a UTC epoch-millis timestamp. */
export function etDateKey(ms: number = Date.now()): string {
  const parts = etDatePartsFormatter.formatToParts(new Date(ms));
  let y = '', m = '', d = '';
  for (const p of parts) {
    if (p.type === 'year') y = p.value;
    else if (p.type === 'month') m = p.value;
    else if (p.type === 'day') d = p.value;
  }
  return `${y}-${m}-${d}`;
}

const etFormatter = new Intl.DateTimeFormat('en-US', {
  // hourCycle 'h23' avoids some ICU builds rendering midnight as hour 24.
  timeZone: ET_TIMEZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});

/** Minutes since midnight in ET for a UTC epoch-millis timestamp (0..1439). */
export function etMinutesOfDay(ms: number = Date.now()): number {
  const parts = etFormatter.formatToParts(new Date(ms));
  const h = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
  const m = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
  return h * 60 + m;
}

const etWallPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: ET_TIMEZONE, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit'
});

function etWallPartsAsUtcMs(utcMs: number): number {
  const parts = etWallPartsFormatter.formatToParts(new Date(utcMs));
  const get = (type: string) => parseInt(parts.find(p => p.type === type)?.value || '0', 10);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
}

function etOffsetMsAt(utcMs: number): number {
  const floored = Math.floor(utcMs / 1000) * 1000;
  return etWallPartsAsUtcMs(floored) - floored;
}

/**
 * UTC epoch-millis for an ET wall-clock date/time (DST-safe).
 * Resolves the ET offset at the target instant in two passes so summer (EDT) and
 * winter (EST) both map to the correct UTC moment.
 */
export function etWallTimeToUtcMs(
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute = 0
): number {
  const naive = Date.UTC(year, monthIndex, day, hour, minute, 0, 0);
  let candidate = naive - etOffsetMsAt(naive);
  candidate = naive - etOffsetMsAt(candidate);
  return candidate;
}

// Back-compat aliases — prefer etDateKey/etMinutesOfDay in new code.
export const IST_TIMEZONE = ET_TIMEZONE;
export const istDateKey = etDateKey;
export const istMinutesOfDay = etMinutesOfDay;
export const ET_OFFSET_MS = 0; // not constant (DST); use Intl conversion above instead
export const IST_OFFSET_MS = ET_OFFSET_MS;
