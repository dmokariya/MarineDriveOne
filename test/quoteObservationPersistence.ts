import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A1: the server's trusted-quote observation memory must survive a restart, or a
// genuine verified Shadow trade recorded after restart is silently downgraded to
// UNVERIFIED_SHADOW and dropped from learning.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-quoteobs-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;
process.env.MARINEDRIVE_DURABLE_STORE = 'file';

const {
  recordTrustedQuoteObservation,
  hasRecentTrustedQuoteObservation,
  flushQuoteObservationRegistry,
  hydrateQuoteObservationRegistry,
  resetQuoteObservationRegistryForTests
} = await import('../server/quoteObservationRegistry.js');

const NOW = Date.now();

test('trusted-quote observations survive a simulated restart', async () => {
  resetQuoteObservationRegistryForTests();
  await hydrateQuoteObservationRegistry(NOW); // arms persistence
  recordTrustedQuoteObservation('SPY', NOW);
  recordTrustedQuoteObservation('aapl', NOW);
  await flushQuoteObservationRegistry(NOW);

  // Simulate a process restart: memory cleared, then re-hydrated from disk.
  resetQuoteObservationRegistryForTests();
  assert.equal(hasRecentTrustedQuoteObservation('SPY', NOW), false, 'memory is empty before hydrate');
  const restored = await hydrateQuoteObservationRegistry(NOW);
  assert.ok(restored >= 2, `expected the observations to be restored, got ${restored}`);
  assert.equal(hasRecentTrustedQuoteObservation('SPY', NOW), true, 'SPY corroborated after restart');
  assert.equal(hasRecentTrustedQuoteObservation('AAPL', NOW), true, 'case-insensitive symbol corroborated after restart');
});

test('expired observations are pruned and never persisted', async () => {
  resetQuoteObservationRegistryForTests();
  await hydrateQuoteObservationRegistry(NOW);
  recordTrustedQuoteObservation('OLD', NOW - 13 * 60 * 60 * 1000); // older than the 12h TTL
  recordTrustedQuoteObservation('FRESH', NOW);
  await flushQuoteObservationRegistry(NOW);

  resetQuoteObservationRegistryForTests();
  await hydrateQuoteObservationRegistry(NOW);
  assert.equal(hasRecentTrustedQuoteObservation('OLD', NOW), false, 'stale symbol is not restored');
  assert.equal(hasRecentTrustedQuoteObservation('FRESH', NOW), true, 'fresh symbol is restored');
});

console.log('✓ Trusted-quote observation persistence verified.');
