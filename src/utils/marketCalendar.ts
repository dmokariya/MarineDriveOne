// src/utils/marketCalendar.ts
// Official US (NYSE/NASDAQ) Market Calendar & Session Architecture (GG-MD-CAL-001)
// Canonical session evaluator for US Equities & Options in America/New_York (ET).
// Bounded, DST-safe via etClock Intl conversion.

import { IndianHoliday, MarketCalendarStatus } from '../types.js';
import { etDateKey, ET_TIMEZONE } from './etClock.js';
import { US_TRADING_HOLIDAYS } from './usTradingCalendar.js';

export { US_TRADING_HOLIDAYS };

/**
 * Backward-compatibility export mapping US holidays to the legacy IndianHoliday interface
 * so legacy type consumers compile cleanly.
 */
export const INDIAN_TRADING_HOLIDAYS: IndianHoliday[] = Object.entries(US_TRADING_HOLIDAYS).map(
  ([date, name]) => ({
    date,
    name,
    exchange: 'ALL',
    isTradingHoliday: true
  })
);

/**
 * Returns today's ET calendar date string (YYYY-MM-DD).
 */
export function getTodayETDateString(overrideDate?: Date): string {
  return etDateKey(overrideDate ? overrideDate.getTime() : Date.now());
}

/**
 * Backward-compatibility alias for getTodayETDateString.
 */
export const getTodayISTDateString = getTodayETDateString;

/**
 * Evaluates whether the US equity/options market (NYSE/NASDAQ/OPRA) is currently open,
 * in pre-market discovery, in regular trading, or closed (weekends, holidays, or after-hours).
 */
export function evaluateMarketCalendar(overrideDate?: Date): MarketCalendarStatus {
  const now = overrideDate || new Date();
  const dateStr = getTodayETDateString(now);

  const timeString = now.toLocaleTimeString('en-US', {
    timeZone: ET_TIMEZONE,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

  const [hStr, mStr] = timeString.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const timeNum = h * 100 + m;

  const etDayStr = now.toLocaleDateString('en-US', {
    timeZone: ET_TIMEZONE,
    weekday: 'short'
  });

  const isWeekend = etDayStr === 'Sat' || etDayStr === 'Sun';
  const holidayName = US_TRADING_HOLIDAYS[dateStr];
  const isHoliday = Boolean(holidayName);
  const formattedTime = `${timeString} ET (${etDayStr})`;

  if (isWeekend) {
    return {
      isOpen: false,
      state: 'CLOSED',
      timeOfDayBucket: 'MARKET_CLOSED',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: `Exchange Closed for Weekend (${etDayStr})`
    };
  }

  if (isHoliday) {
    return {
      isOpen: false,
      state: 'CLOSED',
      timeOfDayBucket: 'MARKET_CLOSED',
      isHoliday: true,
      holidayName,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: `US Market Holiday: ${holidayName} (NYSE/NASDAQ Closed)`
    };
  }

  // Pre-market (04:00 - 09:30 ET)
  if (timeNum < 400) {
    return {
      isOpen: false,
      state: 'CLOSED',
      timeOfDayBucket: 'MARKET_CLOSED',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Market Closed (Overnight, before 04:00 ET)'
    };
  }

  if (timeNum >= 400 && timeNum < 930) {
    return {
      isOpen: false,
      state: 'PREOPEN',
      timeOfDayBucket: 'PRE_OPEN',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Pre-Market Discovery Session (04:00 - 09:30 ET)'
    };
  }

  // Regular Trading Hours: 09:30 - 16:00 ET
  // Opening Volatility Discovery (09:30 - 09:45 ET)
  if (timeNum >= 930 && timeNum < 945) {
    return {
      isOpen: true,
      state: 'OPEN',
      timeOfDayBucket: 'OPENING_DISCOVERY',
      isHoliday: false,
      isOpeningFilterActive: true,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Opening Volatility Discovery (09:30 - 09:45 ET). Volatility filter active.'
    };
  }

  // Morning Trend Session (09:45 - 11:30 ET)
  if (timeNum >= 945 && timeNum < 1130) {
    return {
      isOpen: true,
      state: 'OPEN',
      timeOfDayBucket: 'MORNING_TREND',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Morning Trend Session Active (09:45 - 11:30 ET)'
    };
  }

  // Midday Chop & Rangebound Session (11:30 - 14:00 ET)
  if (timeNum >= 1130 && timeNum < 1400) {
    return {
      isOpen: true,
      state: 'OPEN',
      timeOfDayBucket: 'MIDDAY_CHOP',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Midday Chop & Consolidation Session (11:30 - 14:00 ET)'
    };
  }

  // Afternoon Momentum & Institutional Power Hour (14:00 - 15:45 ET)
  if (timeNum >= 1400 && timeNum < 1545) {
    return {
      isOpen: true,
      state: 'OPEN',
      timeOfDayBucket: 'AFTERNOON_MOMENTUM',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Afternoon Momentum Session (14:00 - 15:45 ET)'
    };
  }

  // End-of-Day Intraday Entry Cutoff (15:45 - 16:00 ET)
  if (timeNum >= 1545 && timeNum < 1600) {
    return {
      isOpen: true,
      state: 'OPEN',
      timeOfDayBucket: 'CLOSING_EOD',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: true,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'EOD Entry Cutoff Active (15:45 - 16:00 ET). New intraday entries blocked.'
    };
  }

  // Post-Market Session (16:00 - 20:00 ET)
  if (timeNum >= 1600 && timeNum < 2000) {
    return {
      isOpen: false,
      state: 'CLOSED',
      timeOfDayBucket: 'MARKET_CLOSED',
      isHoliday: false,
      isOpeningFilterActive: false,
      isEodCutoffActive: false,
      istTimeFormatted: formattedTime,
      currentDateIST: dateStr,
      reason: 'Post-Market Session (16:00 - 20:00 ET). Regular trading closed.'
    };
  }

  // After-Hours / Overnight (20:00+ ET)
  return {
    isOpen: false,
    state: 'CLOSED',
    timeOfDayBucket: 'MARKET_CLOSED',
    isHoliday: false,
    isOpeningFilterActive: false,
    isEodCutoffActive: false,
    istTimeFormatted: formattedTime,
    currentDateIST: dateStr,
    reason: 'Market Closed (After-Market Hours)'
  };
}
