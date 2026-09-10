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

export const ET_MARKET_OPEN = 930;   // 09:30 ET
export const ET_MARKET_CLOSE = 1600; // 16:00 ET
export const ET_PRE_MARKET = 400;    // 04:00 ET
export const ET_POST_MARKET = 2000;  // 20:00 ET

export const US_HOLIDAYS: Record<string, string> = {
  '2025-01-01': "New Year's Day", '2025-01-20': 'MLK Day', '2025-02-17': 'Presidents Day',
  '2025-04-18': 'Good Friday', '2025-05-26': 'Memorial Day', '2025-06-19': 'Juneteenth',
  '2025-07-04': 'Independence Day', '2025-09-01': 'Labor Day', '2025-11-27': 'Thanksgiving',
  '2025-12-25': "Christmas", '2026-01-01': "New Year's Day", '2026-01-19': 'MLK Day',
  '2026-02-16': 'Presidents Day', '2026-04-03': 'Good Friday', '2026-05-25': 'Memorial Day',
  '2026-06-19': 'Juneteenth', '2026-07-03': 'Independence Day (observed)', '2026-09-07': 'Labor Day',
  '2026-11-26': 'Thanksgiving', '2026-12-25': 'Christmas',
};

/** Bounded calendar cache: max 30 entries keyed by etDateKey. */
const calendarCache = new Map<string, USMarketSession>();
function pruneCalendarCache(): void {
  if (calendarCache.size > 30) {
    const oldest = calendarCache.keys().next().value;
    if (oldest !== undefined) calendarCache.delete(oldest);
  }
}

export function getMarketSessionET(now: Date = new Date()): USMarketSession {
  const key = etDateKey(now.getTime());
  const cached = calendarCache.get(key);
  if (cached) return cached;
  const timeNum = etMinutesOfDay(now.getTime());
  const isWeekend = ['Sat', 'Sun'].includes(now.toLocaleDateString('en-US', { timeZone: ET_TIMEZONE, weekday: 'short' }));
  const holidayName = US_HOLIDAYS[key];
  const isHoliday = Boolean(holidayName);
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
  } else if (timeNum < ET_MARKET_CLOSE) {
    status = 'OPEN'; state = 'OPEN'; bucket = 'REGULAR';
    reason = 'Regular Trading Session (09:30 - 16:00 ET)';
  } else if (timeNum < ET_POST_MARKET) {
    status = 'OPEN'; state = 'POST_MARKET'; bucket = 'POST_MARKET';
    reason = 'Post-Market Session (16:00 - 20:00 ET)';
  } else {
    status = 'CLOSED'; state = 'CLOSED'; bucket = 'MARKET_CLOSED';
    reason = 'Market Closed (After 20:00 ET)';
  }
  const result: USMarketSession = { status, state, bucket, isHoliday, reason };
  calendarCache.set(key, result);
  pruneCalendarCache();
  return result;
}

/** Read-only cache size for verification (bounded 30-entry calendar cache). */
export function getMarketSessionCacheSize(): number {
  return calendarCache.size;
}
