// src/utils/usTradingCalendar.ts
// Client-side US (NYSE/NASDAQ) trading-day helper for research features.
// Mirrors the server-side US_HOLIDAYS registry in server/utils/usMarketSession.ts
// (research-only client modules must not import server code).

import { etDateKey } from './etClock.js';

export const US_TRADING_HOLIDAYS: Record<string, string> = {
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
  '2027-11-25': 'Thanksgiving', '2027-12-24': 'Christmas (observed)'
};

function etWeekday(dateKey: string): string {
  // Noon UTC avoids any DST/offset edge for the ET date.
  const d = new Date(`${dateKey}T12:00:00.000Z`);
  return d.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short' });
}

/** True when the given ET date (default today) is a US equity trading day. */
export function isUsTradingDay(dateKey: string = etDateKey()): boolean {
  const weekday = etWeekday(dateKey);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  if (US_TRADING_HOLIDAYS[dateKey]) return false;
  return true;
}
