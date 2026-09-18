// server/utils/usMarketSession.ts
// Canonical US/ET market-session helper (GG-MD-CLK-001). Extracted from the
// `getMarketSessionET` closure in `server/routes/alpacaRoutes.ts` so every
// server route shares ONE session gate — no IST/NSE logic may remain in the
// session path. DST-safe via `etClock` (Intl conversion, never a fixed offset).
// Bounded 30-entry calendar cache (free-tier safe).

import { etDateKey, etMinutesOfDay, ET_TIMEZONE } from '../../src/utils/etClock.js';

export interface USMarketSession {
  status: string;
  state: string;
  bucket: string;
  isHoliday: boolean;
  reason: string;
}

// Minutes since ET midnight (matching `etMinutesOfDay`, 0..1439). These were
// previously HHMM values (930/1600/400/2000) compared against a minutes value,
// so 09:42 ET (582) read as PRE_MARKET and after-hours never triggered.
export const ET_MARKET_OPEN = 570;   // 09:30 ET
export const ET_MARKET_CLOSE = 960;  // 16:00 ET
export const ET_PRE_MARKET = 240;    // 04:00 ET
export const ET_POST_MARKET = 1200;  // 20:00 ET

export const US_HOLIDAYS: Record<string, string> = {
  '2025-01-01': "New Year's Day", '2025-01-20': 'MLK Day', '2025-02-17': 'Presidents Day',
  '2025-04-18': 'Good Friday', '2025-05-26': 'Memorial Day', '2025-06-19': 'Juneteenth',
  '2025-07-04': 'Independence Day', '2025-09-01': 'Labor Day', '2025-11-27': 'Thanksgiving',
  '2025-12-25': "Christmas", '2026-01-01': "New Year's Day", '2026-01-19': 'MLK Day',
  '2026-02-16': 'Presidents Day', '2026-04-03': 'Good Friday', '2026-05-25': 'Memorial Day',
  '2026-06-19': 'Juneteenth', '2026-07-03': 'Independence Day (observed)', '2026-09-07': 'Labor Day',
  '2026-11-26': 'Thanksgiving', '2026-12-25': 'Christmas',
  '2027-01-01': "New Year's Day", '2027-01-18': 'MLK Day', '2027-02-15': 'Presidents Day',
  '2027-03-26': 'Good Friday', '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observed)',
  '2027-07-05': 'Independence Day (observed)', '2027-09-06': 'Labor Day',
  '2027-11-25': 'Thanksgiving', '2027-12-24': 'Christmas (observed)',
};

/**
 * US early-close sessions (13:00 ET). Kept explicit and bounded; unknown years
 * fall through to the normal 16:00 ET close rather than guessing.
 */
export const US_EARLY_CLOSE: Record<string, string> = {
  '2026-11-27': 'Day after Thanksgiving',
  '2026-12-24': 'Christmas Eve',
  '2027-11-26': 'Day after Thanksgiving',
};

/**
 * Bounded DATE-STATIC cache (max 30 entries keyed by etDateKey). Only the
 * calendar facts for a date (weekend/holiday) are cached. The time-dependent
 * session (PRE_MARKET/OPEN/POST_MARKET) MUST be recomputed on every call — caching
 * the whole session by date made the first call of the day (e.g. PRE_MARKET)
 * stick for the rest of the day, so the UI showed "PRE-MARKET" while the market
 * was OPEN.
 */
interface CalendarDay {
  isWeekend: boolean;
  isHoliday: boolean;
  holidayName: string | null;
}
const calendarCache = new Map<string, CalendarDay>();
function pruneCalendarCache(): void {
  if (calendarCache.size > 30) {
    const oldest = calendarCache.keys().next().value;
    if (oldest !== undefined) calendarCache.delete(oldest);
  }
}

function getCalendarDay(key: string, now: Date): CalendarDay {
  const cached = calendarCache.get(key);
  if (cached) return cached;
  const isWeekend = ['Sat', 'Sun'].includes(now.toLocaleDateString('en-US', { timeZone: ET_TIMEZONE, weekday: 'short' }));
  const holidayName = US_HOLIDAYS[key] ?? null;
  const day: CalendarDay = { isWeekend, isHoliday: Boolean(holidayName), holidayName };
  calendarCache.set(key, day);
  pruneCalendarCache();
  return day;
}

/**
 * Date-only trading-day test: a weekday that is not a holiday. Used by the
 * calendar endpoint so future dates are not misclassified by the *current*
 * time-of-day (the old code derived isTradingDay from the intraday session
 * status, which made every future weekday "non-trading" after 20:00 ET).
 */
export function isTradingDateET(dateKey: string): boolean {
  const weekday = new Date(`${dateKey}T12:00:00.000Z`).toLocaleDateString('en-US', {
    timeZone: ET_TIMEZONE,
    weekday: 'short'
  });
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  return !US_HOLIDAYS[dateKey];
}

export function getMarketSessionET(now: Date = new Date()): USMarketSession {
  const key = etDateKey(now.getTime());
  const { isWeekend, isHoliday, holidayName } = getCalendarDay(key, now);
  const timeNum = etMinutesOfDay(now.getTime());
  let status: string;
  let state: string;
  let bucket: string;
  let reason: string;
  if (isHoliday) {
    status = 'CLOSED'; state = 'CLOSED'; bucket = 'MARKET_CLOSED';
    reason = `US Market Holiday: ${holidayName}`;
  } else if (isWeekend) {
    status = 'CLOSED'; state = 'CLOSED'; bucket = 'MARKET_CLOSED';
    reason = 'US Market Closed for Weekend';
  } else if (timeNum < ET_PRE_MARKET) {
    status = 'CLOSED'; state = 'PREOPEN'; bucket = 'PRE_MARKET';
    reason = 'Pre-Market Session (before 04:00 ET)';
  } else if (timeNum < ET_MARKET_OPEN) {
    status = 'OPEN'; state = 'PRE_MARKET'; bucket = 'PRE_MARKET';
    reason = 'Pre-Market Session (04:00 - 09:30 ET)';
  } else if (timeNum < (US_EARLY_CLOSE[key] ? 13 * 60 : ET_MARKET_CLOSE)) {
    status = 'OPEN'; state = 'OPEN'; bucket = 'REGULAR';
    reason = US_EARLY_CLOSE[key]
      ? `Regular Trading Session — early close 13:00 ET (${US_EARLY_CLOSE[key]})`
      : 'Regular Trading Session (09:30 - 16:00 ET)';
  } else if (timeNum < ET_POST_MARKET) {
    status = 'OPEN'; state = 'POST_MARKET'; bucket = 'POST_MARKET';
    reason = 'Post-Market Session (16:00 - 20:00 ET)';
  } else {
    status = 'CLOSED'; state = 'CLOSED'; bucket = 'MARKET_CLOSED';
    reason = 'Market Closed (After 20:00 ET)';
  }
  return { status, state, bucket, isHoliday, reason };
}

/** Read-only cache size for verification (bounded 30-entry calendar cache). */
export function getMarketSessionCacheSize(): number {
  return calendarCache.size;
}
