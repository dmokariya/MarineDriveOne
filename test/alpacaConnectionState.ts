// Canonical Alpaca connection-state derivation: phases, capability separation
// (an absent OPRA entitlement must not read as "disconnected"), and the
// execution/live readiness gates.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveAlpacaConnectionState,
  type AlpacaConnectionStateInput
} from '../server/alpacaConnectionState.js';
import { buildCanonicalConnectionDisplay } from '../src/hooks/useAlpacaConnectionState.js';

function baseInput(overrides: Partial<AlpacaConnectionStateInput> = {}): AlpacaConnectionStateInput {
  return {
    nowMs: 1_700_000_000_000,
    credentials: {
      configured: true,
      source: 'DURABLE',
      durable: true,
      isPaper: true,
      baseUrl: 'https://paper-api.alpaca.markets',
      maskedKey: 'PK1***DEF'
    },
    account: { probe: 'OK', status: 'ACTIVE', lastVerifiedAtMs: 1_700_000_000_000, lastError: null },
    entitlements: { feed: 'IEX', feedTier: 'IEX_FREE', optionsEntitled: true },
    stream: { status: 'WS_CONNECTED', transportUp: true, phase: 'STREAMING', lastDataAgeMs: 500 },
    market: { status: 'OPEN' },
    liveArmed: false,
    ...overrides
  };
}

test('canonical Alpaca connection state', async (t) => {
  await t.test('no credentials => NO_CREDENTIALS, not execution ready', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      credentials: { configured: false, source: 'NONE', durable: false, isPaper: true, baseUrl: 'https://paper-api.alpaca.markets', maskedKey: 'NOT_CONFIGURED' }
    }));
    assert.equal(s.phase, 'NO_CREDENTIALS');
    assert.equal(s.executionReady, false);
    assert.equal(s.liveTradingReady, false);
  });

  await t.test('auth rejection => AUTH_FAILED', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      account: { probe: 'AUTH_REJECTED', status: null, lastVerifiedAtMs: null, lastError: 'credentials rejected' }
    }));
    assert.equal(s.phase, 'AUTH_FAILED');
    assert.equal(s.executionReady, false);
  });

  await t.test('configured but not probed => CONNECTING', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      account: { probe: 'NOT_RUN', status: null, lastVerifiedAtMs: null, lastError: null }
    }));
    assert.equal(s.phase, 'CONNECTING');
  });

  await t.test('REST ok + stream down => REST_READY and execution ready', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      stream: { status: 'DISCONNECTED', transportUp: false, phase: 'CLOSED', lastDataAgeMs: null }
    }));
    assert.equal(s.phase, 'REST_READY');
    assert.equal(s.executionReady, true, 'REST + ACTIVE is enough to execute');
  });

  await t.test('stream stalled => DEGRADED', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      stream: { status: 'WS_DEGRADED', transportUp: true, phase: 'STREAMING', lastDataAgeMs: 60_000 }
    }));
    assert.equal(s.phase, 'DEGRADED');
  });

  await t.test('OPRA absent => ENTITLEMENT_LIMITED, still execution ready (equities)', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      entitlements: { feed: 'IEX', feedTier: 'IEX_FREE', optionsEntitled: false }
    }));
    assert.equal(s.phase, 'ENTITLEMENT_LIMITED');
    assert.equal(s.executionReady, true);
    assert.equal(s.data.equityReady, true);
    assert.equal(s.data.optionsEntitled, false);
    assert.notEqual(s.phase, 'AUTH_FAILED');
    assert.notEqual(s.phase, 'BLOCKED');
  });

  await t.test('account not active => BLOCKED', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      account: { probe: 'OK', status: 'ACCOUNT_BLOCKED', lastVerifiedAtMs: Date.now(), lastError: null }
    }));
    assert.equal(s.phase, 'BLOCKED');
    assert.equal(s.executionReady, false);
  });

  await t.test('transport error => RECONNECTING', () => {
    const s = deriveAlpacaConnectionState(baseInput({
      account: { probe: 'TRANSPORT_ERROR', status: null, lastVerifiedAtMs: null, lastError: 'network' }
    }));
    assert.equal(s.phase, 'RECONNECTING');
  });

  await t.test('all ready => READY', () => {
    const s = deriveAlpacaConnectionState(baseInput());
    assert.equal(s.phase, 'READY');
    assert.equal(s.executionReady, true);
  });

  await t.test('liveTradingReady requires LIVE credentials AND an explicit arm', () => {
    const paperArmed = deriveAlpacaConnectionState(baseInput({ liveArmed: true }));
    assert.equal(paperArmed.liveTradingReady, false, 'paper never becomes live-trading ready');

    const liveNotArmed = deriveAlpacaConnectionState(baseInput({
      credentials: { configured: true, source: 'DURABLE', durable: true, isPaper: false, baseUrl: 'https://api.alpaca.markets', maskedKey: 'AK1***DEF' }
    }));
    assert.equal(liveNotArmed.liveTradingReady, false, 'live credentials alone must not enable live trading');

    const liveArmed = deriveAlpacaConnectionState(baseInput({
      credentials: { configured: true, source: 'DURABLE', durable: true, isPaper: false, baseUrl: 'https://api.alpaca.markets', maskedKey: 'AK1***DEF' },
      liveArmed: true
    }));
    assert.equal(liveArmed.liveTradingReady, true);
  });

  await t.test('header display separates entitlement limits from disconnection', () => {
    const ready = deriveAlpacaConnectionState(baseInput());
    assert.equal(buildCanonicalConnectionDisplay(ready).tone, 'live');

    const limited = deriveAlpacaConnectionState(baseInput({
      entitlements: { feed: 'IEX', feedTier: 'IEX_FREE', optionsEntitled: false }
    }));
    const limitedDisplay = buildCanonicalConnectionDisplay(limited);
    assert.equal(limitedDisplay.tone, 'degraded');
    assert.match(limitedDisplay.label, /EQUITY READY/);
    assert.match(limitedDisplay.detail, /OPTIONS NOT ENTITLED/);

    const authFailed = deriveAlpacaConnectionState(baseInput({
      account: { probe: 'AUTH_REJECTED', status: null, lastVerifiedAtMs: null, lastError: 'x' }
    }));
    assert.equal(buildCanonicalConnectionDisplay(authFailed).tone, 'down');
  });
});
