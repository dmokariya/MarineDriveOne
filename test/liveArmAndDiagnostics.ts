// LIVE-arm lifecycle + layered Alpaca connectivity diagnostic.
//
// The arm is what replaced the old unconditional "live orders are blocked"
// prohibition: it must be explicit, expiring, and never survive a restart (it is
// in-memory). The diagnostic must name the failing layer without ever exposing a
// secret.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  armLive,
  disarmLive,
  getLiveArm,
  isLiveArmed,
  resetLiveArm,
  LIVE_ARM_DEFAULT_TTL_MS,
  LIVE_ARM_MAX_TTL_MS,
  LIVE_ARM_MIN_TTL_MS
} from '../server/liveArmStore.js';
import { runAlpacaDiagnostic, type AlpacaDiagnosticAdapter } from '../server/alpacaDiagnostics.js';

// --- live arm ---------------------------------------------------------------

test('live arm: disarmed by default (never auto-armed)', () => {
  resetLiveArm();
  assert.equal(isLiveArmed(), false);
  assert.equal(getLiveArm().armed, false);
  assert.equal(getLiveArm().expiresAtMs, null);
});

test('live arm: explicit arm has a bounded window', () => {
  resetLiveArm();
  const now = 1_000_000;
  const armed = armLive({ armedBy: 'operator@example.com', nowMs: now });
  assert.equal(armed.armed, true);
  assert.equal(armed.armedBy, 'operator@example.com');
  assert.equal(armed.expiresAtMs, now + LIVE_ARM_DEFAULT_TTL_MS);
  assert.equal(isLiveArmed(now), true);
});

test('live arm: expires on its own and self-clears', () => {
  resetLiveArm();
  const now = 2_000_000;
  const armed = armLive({ nowMs: now, ttlMs: 60_000 });
  assert.equal(isLiveArmed(now + 59_000), true);
  assert.equal(isLiveArmed(now + 60_001), false);
  // Expiry must clear state, not just report false.
  assert.equal(getLiveArm(now + 60_001).expiresAtMs, null);
  assert.equal(isLiveArmed(now + 120_000), false);
  assert.equal(armed.expiresAtMs, now + 60_000);
});

test('live arm: TTL is clamped to a safe range', () => {
  resetLiveArm();
  assert.equal(armLive({ nowMs: 0, ttlMs: 1 }).expiresAtMs, LIVE_ARM_MIN_TTL_MS);
  assert.equal(armLive({ nowMs: 0, ttlMs: 10 * 60 * 60 * 1000 }).expiresAtMs, LIVE_ARM_MAX_TTL_MS);
});

test('live arm: disarm is immediate', () => {
  resetLiveArm();
  armLive({ nowMs: 0 });
  assert.equal(isLiveArmed(0), true);
  const off = disarmLive();
  assert.equal(off.armed, false);
  assert.equal(isLiveArmed(0), false);
});

// --- diagnostic -------------------------------------------------------------

function makeAdapter(overrides: Partial<AlpacaDiagnosticAdapter> = {}): AlpacaDiagnosticAdapter {
  return {
    hasCredentials: () => true,
    isPaper: true,
    baseUrl: 'https://paper-api.alpaca.markets',
    wsUrl: 'wss://stream.data.alpaca.markets/v2/iex',
    dataUrl: 'https://data.alpaca.markets',
    dataFeed: 'IEX',
    feedTier: 'IEX_FREE',
    getEntitlements: async () => ({ options: true }),
    getAccount: async () => ({ status: 'ACTIVE' }),
    getStockSnapshot: async () => ({ latestTrade: { t: new Date().toISOString(), p: 500 } }),
    ...overrides
  };
}

test('diagnostic: missing credentials is NOT_CONFIGURED, not a crash', async () => {
  const report = await runAlpacaDiagnostic({ adapter: makeAdapter({ hasCredentials: () => false }) });
  assert.equal(report.overall, 'NOT_CONFIGURED');
  assert.equal(report.layers.find((l) => l.layer === 'alpaca_credentials')?.status, 'FAIL');
  assert.equal(report.layers.find((l) => l.layer === 'account_rest')?.status, 'SKIPPED');
  assert.ok(report.hints.some((h) => h.includes('ALPACA_API_KEY')));
});

test('diagnostic: healthy paper deployment is HEALTHY with no secrets', async () => {
  const report = await runAlpacaDiagnostic({ adapter: makeAdapter(), operatorIdentity: 'op@example.com' });
  assert.equal(report.overall, 'HEALTHY');
  assert.equal(report.environment.env, 'PAPER');
  const serialized = JSON.stringify(report);
  assert.ok(!/APCA-/.test(serialized), 'diagnostic must never emit credential material');
  assert.ok(report.layers.every((l) => l.status === 'PASS'));
});

test('diagnostic: 401 on the LIVE host names the env mismatch layer', async () => {
  const report = await runAlpacaDiagnostic({
    adapter: makeAdapter({
      isPaper: false,
      baseUrl: 'https://api.alpaca.markets',
      getAccount: async () => {
        throw new Error('Failed to fetch account: HTTP 401');
      }
    })
  });
  assert.equal(report.overall, 'FAILED');
  const account = report.layers.find((l) => l.layer === 'account_rest');
  assert.equal(account?.status, 'FAIL');
  assert.match(account?.detail || '', /HTTP 401/);
  assert.ok(
    report.hints.some((h) => h.includes('LIVE host') && h.includes('ALPACA_ENV=PAPER')),
    'must suggest the paper-key-against-live-host fix'
  );
});

test('diagnostic: 401 on the PAPER host suggests the live-key fix', async () => {
  const report = await runAlpacaDiagnostic({
    adapter: makeAdapter({
      getAccount: async () => {
        throw new Error('Failed to fetch account: HTTP 401');
      }
    })
  });
  assert.equal(report.overall, 'FAILED');
  assert.ok(report.hints.some((h) => h.includes('PAPER host') && h.includes('ALPACA_ENV=LIVE')));
});

test('diagnostic: reachable API but unreachable market data is FAILED', async () => {
  const report = await runAlpacaDiagnostic({
    adapter: makeAdapter({
      getStockSnapshot: async () => {
        throw new Error('Failed to fetch snapshot for SPY: HTTP 503');
      }
    })
  });
  assert.equal(report.overall, 'FAILED');
  assert.equal(report.layers.find((l) => l.layer === 'market_data_rest')?.status, 'FAIL');
});
