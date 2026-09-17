// src/swingLab/calendar.ts
// SWING LAB — trading-day helpers (ET). Uses the client-side US holiday registry.

import { isUsTradingDay } from '../utils/usTradingCalendar.js';
import { etDateKey } from '../utils/etClock.js';

/** True when the given ET date (default today) is a US equity trading day. */
export function isSwingTradingDay(dateKey: string = etDateKey()): boolean {
  return isUsTradingDay(dateKey);
}

/** Reject any bar dated on a holiday/weekend so only real trading days are counted. */
export function isTradingDateCandle(dateKey: string): boolean {
  return isSwingTradingDay(dateKey);
}
