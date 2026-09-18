// Regression: getMarketSessionET must recompute the time-dependent session on
// every call. It previously cached the whole session by ET date, so the first
// call of the day (e.g. PRE_MARKET) stuck for the rest of the day and the UI
// showed "PRE-MARKET" while the market was OPEN.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getMarketSessionET, getMarketSessionCacheSize, isTradingDateET } from '../server/utils/usMarketSession.js';

// Monday 2026-06-15 in ET (EDT = UTC-4): 08:30Z=04:30 ET, 14:00Z=10:00 ET, 21:00Z=17:00 ET.
const PRE_MARKET = new Date('2026-06-15T08:30:00Z');
const REGULAR_OPEN = new Date('2026-06-15T14:00:00Z');
const POST_MARKET = new Date('2026-06-15T21:00:00Z');

test('market session is recomputed across the same ET date', () => {
  const pre = getMarketSessionET(PRE_MARKET);
  assert.equal(pre.bucket, 'PRE_MARKET');
  assert.equal(pre.state, 'PRE_MARKET');

  const open = getMarketSessionET(REGULAR_OPEN);
  assert.equal(open.bucket, 'REGULAR', 'same-date OPEN must not be shadowed by the cached PRE_MARKET result');
  assert.equal(open.state, 'OPEN');
  assert.equal(open.status, 'OPEN');

  const post = getMarketSessionET(POST_MARKET);
  assert.equal(post.bucket, 'POST_MARKET');
  assert.equal(post.state, 'POST_MARKET');

  // Re-reading the earlier time still returns that time's session (not a cached one).
  assert.equal(getMarketSessionET(PRE_MARKET).bucket, 'PRE_MARKET');

  // The date-static calendar cache stays bounded.
  assert.ok(getMarketSessionCacheSize() <= 30);
});

test('isTradingDateET uses date facts, not the current time-of-day', () => {
  assert.equal(isTradingDateET('2026-06-15'), true, 'ordinary Monday is a trading day');
  assert.equal(isTradingDateET('2026-06-20'), false, 'Saturday is not');
  assert.equal(isTradingDateET('2026-06-21'), false, 'Sunday is not');
  assert.equal(isTradingDateET('2026-06-19'), false, 'Juneteenth is a holiday');
  // A future date must not depend on "now" (the old bug made future weekdays non-trading after 20:00 ET).
  assert.equal(isTradingDateET('2027-03-01'), true, 'future weekday is a trading day');
  assert.equal(isTradingDateET('2027-01-01'), false, '2027 New Year is a holiday');
});

test('early-close sessions end at 13:00 ET', () => {
  // 2026-11-27 (day after Thanksgiving, EST = UTC-5): 12:30 ET = 17:30Z, 13:30 ET = 18:30Z.
  assert.equal(getMarketSessionET(new Date('2026-11-27T17:30:00Z')).bucket, 'REGULAR');
  assert.equal(getMarketSessionET(new Date('2026-11-27T18:30:00Z')).bucket, 'POST_MARKET');
});
