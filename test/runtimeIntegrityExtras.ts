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

test('server-owned LIVE management is ON by default with an explicit opt-out (S4)', async (t) => {
  const prev = process.env.ALPACA_SERVER_LIVE_EXITS;
  t.after(() => {
    if (prev === undefined) delete process.env.ALPACA_SERVER_LIVE_EXITS; else process.env.ALPACA_SERVER_LIVE_EXITS = prev;
  });

  // The required end state: the server autonomously manages EXISTING exposure.
  // Defaulting to off would strand a LIVE position with no browser attached.
  delete process.env.ALPACA_SERVER_LIVE_EXITS;
  assert.equal(isServerLiveExitPlacementEnabled(), true, 'management must default ON');
  assert.equal(isServerLiveExitPlacementImplemented(), true);

  process.env.ALPACA_SERVER_LIVE_EXITS = 'true';
  assert.equal(isServerLiveExitPlacementEnabled(), true, 'explicit opt-in still enables placement');
  assert.equal(isServerLiveExitPlacementImplemented(), true);

  // Escape hatch is preserved for operators who want observability only.
  process.env.ALPACA_SERVER_LIVE_EXITS = 'false';
  assert.equal(isServerLiveExitPlacementEnabled(), false, 'explicit opt-out returns to observability-only');
  assert.equal(isServerLiveExitPlacementImplemented(), false);
});
