// test/marketCalendar.ts
// Verifies US NYSE/NASDAQ market calendar and session evaluation (GG-MD-CAL-001).
// Pins America/New_York (ET) trading hours, opening volatility filter, EOD cutoff,
// weekends, and US market holidays.

import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMarketCalendar, getTodayETDateString, getTodayISTDateString } from '../src/utils/marketCalendar.js';

test('getTodayETDateString resolves to YYYY-MM-DD in America/New_York', () => {
  const d = new Date('2026-06-15T14:30:00Z'); // 10:30 AM ET
  assert.equal(getTodayETDateString(d), '2026-06-15');
  assert.equal(getTodayISTDateString(d), '2026-06-15');
});

test('US Regular Market Hours: 10:30 AM ET on Monday is OPEN and MORNING_TREND', () => {
  const d = new Date('2026-06-15T14:30:00Z'); // Monday 10:30 AM ET (EDT UTC-4)
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, true);
  assert.equal(status.state, 'OPEN');
  assert.equal(status.timeOfDayBucket, 'MORNING_TREND');
  assert.equal(status.isHoliday, false);
  assert.equal(status.isOpeningFilterActive, false);
  assert.equal(status.isEodCutoffActive, false);
  assert.match(status.istTimeFormatted, /10:30:00 ET \(Mon\)/);
});

test('Opening Volatility Discovery: 09:35 AM ET has opening filter active', () => {
  const d = new Date('2026-06-15T13:35:00Z'); // Monday 09:35 AM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, true);
  assert.equal(status.state, 'OPEN');
  assert.equal(status.timeOfDayBucket, 'OPENING_DISCOVERY');
  assert.equal(status.isOpeningFilterActive, true);
  assert.equal(status.isEodCutoffActive, false);
});

test('EOD Entry Cutoff: 15:50 PM ET has EOD cutoff active (no new entries)', () => {
  const d = new Date('2026-06-15T19:50:00Z'); // Monday 15:50 PM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, true);
  assert.equal(status.state, 'OPEN');
  assert.equal(status.timeOfDayBucket, 'CLOSING_EOD');
  assert.equal(status.isOpeningFilterActive, false);
  assert.equal(status.isEodCutoffActive, true);
});

test('Midday Chop: 12:30 PM ET is MIDDAY_CHOP', () => {
  const d = new Date('2026-06-15T16:30:00Z'); // Monday 12:30 PM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, true);
  assert.equal(status.timeOfDayBucket, 'MIDDAY_CHOP');
});

test('Afternoon Momentum: 14:30 PM ET is AFTERNOON_MOMENTUM', () => {
  const d = new Date('2026-06-15T18:30:00Z'); // Monday 14:30 PM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, true);
  assert.equal(status.timeOfDayBucket, 'AFTERNOON_MOMENTUM');
});

test('Pre-Market: 08:00 AM ET is PREOPEN session', () => {
  const d = new Date('2026-06-15T12:00:00Z'); // Monday 08:00 AM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, false);
  assert.equal(status.state, 'PREOPEN');
  assert.equal(status.timeOfDayBucket, 'PRE_OPEN');
});

test('Post-Market / Closed: 17:00 PM ET is CLOSED', () => {
  const d = new Date('2026-06-15T21:00:00Z'); // Monday 17:00 PM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, false);
  assert.equal(status.state, 'CLOSED');
  assert.equal(status.timeOfDayBucket, 'MARKET_CLOSED');
});

test('Weekend: Saturday 11:00 AM ET is CLOSED', () => {
  const d = new Date('2026-06-20T15:00:00Z'); // Saturday 11:00 AM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, false);
  assert.equal(status.state, 'CLOSED');
  assert.match(status.reason, /Weekend \(Sat\)/);
});

test('US Holiday: Thanksgiving 2026 (2026-11-26) is CLOSED', () => {
  const d = new Date('2026-11-26T15:30:00Z'); // Thanksgiving 10:30 AM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, false);
  assert.equal(status.state, 'CLOSED');
  assert.equal(status.isHoliday, true);
  assert.equal(status.holidayName, 'Thanksgiving');
  assert.match(status.reason, /Thanksgiving/);
});

test('US Holiday: Christmas 2026 (2026-12-25) is CLOSED', () => {
  const d = new Date('2026-12-25T15:30:00Z'); // Christmas 10:30 AM ET
  const status = evaluateMarketCalendar(d);
  assert.equal(status.isOpen, false);
  assert.equal(status.isHoliday, true);
  assert.equal(status.holidayName, 'Christmas');
});
