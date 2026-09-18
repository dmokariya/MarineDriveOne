// Extras for the deep audit follow-ups: server quote-observation corroboration
// (F-15) and the feature-flagged server-side LIVE exit placement (F-08).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordTrustedQuoteObservation,
  hasRecentTrustedQuoteObservation,
  getQuoteObservationCount,
  resetQuoteObservationRegistryForTests
} from '../server/quoteObservationRegistry.js';
import {
  isServerLiveExitPlacementEnabled,
  isServerLiveExitPlacementImplemented
} from '../server/liveExitMonitor.js';

test('server quote-observation corroboration (F-15)', async (t) => {
  t.after(() => resetQuoteObservationRegistryForTests());

  await t.test('a recorded trusted quote corroborates the symbol within the TTL', () => {
    resetQuoteObservationRegistryForTests();
    assert.equal(hasRecentTrustedQuoteObservation('SPY'), false, 'unknown symbol is not corroborated');
    recordTrustedQuoteObservation('SPY', 1_000);
    assert.equal(hasRecentTrustedQuoteObservation('spy', 1_500), true, 'case-insensitive match');
    assert.equal(hasRecentTrustedQuoteObservation('SPY', 1_000 + 13 * 60 * 60 * 1000), false, 'expires after the TTL');
    assert.equal(getQuoteObservationCount(), 1);
  });
});

test('server-side LIVE exit placement is OFF by default (F-08)', async (t) => {
  const prev = process.env.ALPACA_SERVER_LIVE_EXITS;
  t.after(() => {
    if (prev === undefined) delete process.env.ALPACA_SERVER_LIVE_EXITS; else process.env.ALPACA_SERVER_LIVE_EXITS = prev;
  });

  delete process.env.ALPACA_SERVER_LIVE_EXITS;
  assert.equal(isServerLiveExitPlacementEnabled(), false, 'placement must default OFF');
  assert.equal(isServerLiveExitPlacementImplemented(), false);

  process.env.ALPACA_SERVER_LIVE_EXITS = 'true';
  assert.equal(isServerLiveExitPlacementEnabled(), true, 'explicit opt-in enables placement');
  assert.equal(isServerLiveExitPlacementImplemented(), true);
});
