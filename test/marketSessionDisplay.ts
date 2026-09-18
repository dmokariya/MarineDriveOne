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
  buildAlpacaConnectionDisplay,
  formatVerifiedAge,
  formatDuration,
  nextTradingDayLabel,
  AlpacaClockSnapshot,
  CalendarDay,
  AlpacaHeartbeatInput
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

// ---- Alpaca heartbeat display (off-hours connected proof) -------------------
const NOW = 1_000_000;
assert.equal(formatVerifiedAge(null, NOW), 'not yet verified');
assert.equal(formatVerifiedAge(NOW - 8_000, NOW), 'verified 8s ago');
assert.equal(formatVerifiedAge(NOW - 180_000, NOW), 'verified 3m ago');
assert.equal(formatVerifiedAge(NOW - 7_200_000, NOW), 'verified 2h ago');

function hb(overrides: Partial<AlpacaHeartbeatInput> = {}): AlpacaHeartbeatInput {
  return {
    connected: true,
    probe: 'OK',
    accountStatus: 'ACTIVE',
    environment: 'PAPER',
    baseUrl: 'https://paper-api.alpaca.markets',
    lastVerifiedAtMs: NOW - 8_000,
    lastError: null,
    marketOpen: false,
    stream: { status: 'WS_DEGRADED', connected: false, transportUp: true, lastDataAgeMs: null },
    ...overrides
  };
}

// No heartbeat yet -> honest CHECKING, never a false CONNECTED.
assert.equal(buildAlpacaConnectionDisplay(null, NOW).label, 'ALPACA: CHECKING');
assert.equal(buildAlpacaConnectionDisplay(null, NOW).tone, 'idle');

// Off-hours, REST verified, quiet-but-authenticated stream -> connected + IDLE.
const offHours = buildAlpacaConnectionDisplay(hb(), NOW);
assert.equal(offHours.label, 'ALPACA: PAPER CONNECTED');
assert.equal(offHours.detail, 'verified 8s ago');
assert.equal(offHours.tone, 'live');
assert.equal(offHours.streamLabel, 'STREAM: IDLE');
assert.equal(offHours.streamTone, 'idle');

// Off-hours, stream transport down -> still IDLE (not a scary fault while closed).
assert.equal(buildAlpacaConnectionDisplay(hb({ stream: { status: 'DISCONNECTED', connected: false, transportUp: false, lastDataAgeMs: null } }), NOW).streamLabel, 'STREAM: OFF');

// Open hours: connected socket -> LIVE; authenticated-but-quiet -> CONNECTING; down -> DOWN.
assert.equal(buildAlpacaConnectionDisplay(hb({ marketOpen: true, stream: { status: 'WS_CONNECTED', connected: true, transportUp: true, lastDataAgeMs: 100 } }), NOW).streamLabel, 'STREAM: LIVE');
assert.equal(buildAlpacaConnectionDisplay(hb({ marketOpen: true, stream: { status: 'WS_DEGRADED', connected: false, transportUp: true, lastDataAgeMs: null } }), NOW).streamLabel, 'STREAM: CONNECTING');
assert.equal(buildAlpacaConnectionDisplay(hb({ marketOpen: true, stream: { status: 'DISCONNECTED', connected: false, transportUp: false, lastDataAgeMs: null } }), NOW).streamLabel, 'STREAM: DOWN');

// Failure modes are named, not collapsed into a bare NOT CONNECTED.
assert.equal(buildAlpacaConnectionDisplay(hb({ connected: false, probe: 'AUTH_REJECTED', lastError: 'HTTP 401' }), NOW).label, 'ALPACA: AUTH FAILED');
assert.equal(buildAlpacaConnectionDisplay(hb({ connected: false, probe: 'AUTH_REJECTED' }), NOW).tone, 'down');
assert.equal(buildAlpacaConnectionDisplay(hb({ connected: false, probe: 'NOT_RUN', lastError: 'keys missing' }), NOW).label, 'ALPACA: NOT CONFIGURED');
assert.equal(buildAlpacaConnectionDisplay(hb({ connected: false, probe: 'TRANSPORT_ERROR', lastError: 'timed out' }), NOW).label, 'ALPACA: UNREACHABLE');
assert.equal(buildAlpacaConnectionDisplay(hb({ connected: false, probe: 'RATE_LIMITED' }), NOW).tone, 'degraded');

console.log('Market session display: assertions passed (holiday-aware session, countdown, honest feed liveness, off-hours Alpaca heartbeat).');
