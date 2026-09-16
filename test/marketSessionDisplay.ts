/**
 * Market-session + feed-liveness display proof (connection header).
 *
 * Pins the honest states the header must show: holiday/weekend are recognized
 * (the old client-side helper was holiday-blind), countdowns are correct, and an
 * idle transport off-hours reads "IDLE — market closed" rather than a fault,
 * while a dead transport during open reads "DOWN".
 */
import assert from 'node:assert/strict';
import {
  buildSessionDisplay,
  buildFeedDisplay,
  formatDuration,
  nextTradingDayLabel,
  AlpacaClockSnapshot,
  CalendarDay
} from '../src/utils/marketSessionDisplay.js';

// ---- duration formatting ----------------------------------------------------
assert.equal(formatDuration(134), '2h 14m');
assert.equal(formatDuration(45), '45m');
assert.equal(formatDuration(120), '2h');
assert.equal(formatDuration(-5), '0m');

// ---- unknown clock never guesses -------------------------------------------
assert.equal(buildSessionDisplay(null, []).tone, 'unknown');

const tradingToday: CalendarDay[] = [
  { date: '2026-06-15', isTradingDay: true },
  { date: '2026-06-16', isTradingDay: true }
];

// ---- regular session open ---------------------------------------------------
const openClock: AlpacaClockSnapshot = {
  etDateKey: '2026-06-15', etMinutesOfDay: 600, marketSession: 'OPEN',
  state: 'OPEN', isHoliday: false, reason: 'Regular Trading Session (09:30 - 16:00 ET)'
};
const open = buildSessionDisplay(openClock, tradingToday);
assert.equal(open.label, 'US MARKET: OPEN');
assert.equal(open.detail, 'closes in 6h (16:00 ET)');
assert.equal(open.tone, 'open');
assert.equal(open.isRegularOpen, true);

// ---- pre-market countdown to 09:30 ET --------------------------------------
const pre = buildSessionDisplay(
  { ...openClock, etMinutesOfDay: 540, marketSession: 'OPEN', state: 'PRE_MARKET' },
  tradingToday
);
assert.equal(pre.label, 'PRE-MARKET');
assert.equal(pre.detail, 'opens in 30m (09:30 ET)');
assert.equal(pre.isRegularOpen, false);

// ---- US holiday (the old client helper could not detect this) ---------------
const holidayCalendar: CalendarDay[] = [
  { date: '2026-11-26', isTradingDay: false },
  { date: '2026-11-27', isTradingDay: true }
];
const holiday = buildSessionDisplay(
  {
    etDateKey: '2026-11-26', etMinutesOfDay: 700, marketSession: 'CLOSED',
    state: 'CLOSED', isHoliday: true, reason: 'US Market Holiday: Thanksgiving'
  },
  holidayCalendar
);
assert.equal(holiday.label, 'MARKET HOLIDAY');
assert.equal(holiday.tone, 'holiday');
assert.equal(holiday.isRegularOpen, false);
assert.ok(holiday.detail.includes('Thanksgiving'), 'names the holiday');
assert.ok(holiday.detail.includes('09:30 ET'), 'points at the next open time');

// ---- weekend ----------------------------------------------------------------
const weekend = buildSessionDisplay(
  {
    etDateKey: '2026-11-28', etMinutesOfDay: 300, marketSession: 'CLOSED',
    state: 'CLOSED', isHoliday: false, reason: 'US Market Closed for Weekend'
  },
  [{ date: '2026-11-28', isTradingDay: false }, { date: '2026-11-30', isTradingDay: true }]
);
assert.equal(weekend.label, 'MARKET CLOSED');
assert.ok(weekend.detail.includes('Weekend'), 'names the weekend reason');
assert.ok(!weekend.detail.includes('opens in'), 'weekend never shows a same-day countdown');

assert.equal(nextTradingDayLabel(holidayCalendar, '2026-11-26'), 'Fri 11-27');

// ---- feed liveness: idle off-hours is calm, down during open is a fault -----
assert.equal(buildFeedDisplay('WS_CONNECTED', 'ALPACA_LIVE', true).tone, 'live');
assert.equal(buildFeedDisplay('HTTP_FALLBACK', 'ALPACA_LIVE', true).tone, 'fallback');
assert.equal(buildFeedDisplay('WS_DEGRADED', 'ALPACA_LIVE', true).label, 'FEED: DEGRADED');
assert.equal(buildFeedDisplay('WS_DEGRADED', 'ALPACA_LIVE', false).label, 'FEED: IDLE');
assert.equal(buildFeedDisplay('WS_DEGRADED', 'ALPACA_LIVE', false).detail, 'market closed');
assert.equal(buildFeedDisplay('DISCONNECTED', 'DISCONNECTED', true).label, 'FEED: DOWN');
assert.equal(buildFeedDisplay('DISCONNECTED', 'DISCONNECTED', false).label, 'FEED: IDLE');

console.log('Market session display: assertions passed (holiday-aware session, countdown, honest feed liveness).');
