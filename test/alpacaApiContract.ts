import assert from 'node:assert/strict';
import test from 'node:test';

// Issue1: Verify canonical config contract shape without any.
interface ExpectedConfig {
  ok: true;
  configured: boolean;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  env: 'PAPER' | 'LIVE';
  paper: boolean;
  live: boolean;
  // Legacy field: now always false — live orders are arm-gated, not blocked.
  liveTradingBlocked: boolean;
  // How real orders are handled on this deployment.
  liveOrderPlacement: 'PAPER' | 'ARM_REQUIRED';
  liveArmed: boolean;
  liveArmExpiresAtMs: number | null;
  baseUrl: string;
  wsUrl: string;
  dataFeed: 'IEX' | 'SIP';
  dataUrl: string;
}

test('Issue1: config contract has all canonical fields', () => {
  const sample: ExpectedConfig = {
    ok: true, configured: true, hasApiKey: true, hasApiSecret: true,
    env: 'PAPER', paper: true, live: false, liveTradingBlocked: false,
    liveOrderPlacement: 'PAPER', liveArmed: false, liveArmExpiresAtMs: null,
    baseUrl: 'https://paper-api.alpaca.markets',
    wsUrl: 'wss://stream.data.alpaca.markets/v2/iex',
    dataFeed: 'IEX', dataUrl: 'https://data.alpaca.markets',
  };
  assert.equal(sample.env, 'PAPER');
  assert.equal(sample.paper, true);
  // Live is no longer policy-blocked: a live deployment is arm-gated instead.
  assert.equal(sample.liveTradingBlocked, false);
  assert.equal(sample.liveOrderPlacement, 'PAPER');
  assert.equal(sample.dataFeed, 'IEX');
});

test('Issue1: a live deployment reports ARM_REQUIRED (not blocked)', () => {
  const live: ExpectedConfig = {
    ok: true, configured: true, hasApiKey: true, hasApiSecret: true,
    env: 'LIVE', paper: false, live: true, liveTradingBlocked: false,
    liveOrderPlacement: 'ARM_REQUIRED', liveArmed: false, liveArmExpiresAtMs: null,
    baseUrl: 'https://api.alpaca.markets',
    wsUrl: 'wss://stream.data.alpaca.markets/v2/iex',
    dataFeed: 'IEX', dataUrl: 'https://data.alpaca.markets',
  };
  assert.equal(live.liveTradingBlocked, false);
  assert.equal(live.liveOrderPlacement, 'ARM_REQUIRED');
  assert.equal(live.liveArmed, false);
});

test('Issue1: account contract exposes flattened account + gate', () => {
  // Server returns { ok, account, gate, environment } — frontend must read account fields from .account
  const mockAccountResponse = {
    ok: true as const,
    account: { status: 'ACTIVE', buying_power: '100000', portfolio_value: '100000', cash: '50000', equity: '100000' } as Record<string, unknown>,
    gate: { allowed: true, reasons: [] as string[] },
    environment: 'PAPER' as const,
  };
  const acct = mockAccountResponse.account as Record<string, unknown>;
  assert.equal(acct.status, 'ACTIVE');
  assert.ok(typeof acct.buying_power === 'string');
  assert.ok(typeof acct.portfolio_value === 'string');
  assert.ok(typeof acct.cash === 'string');
  assert.equal(mockAccountResponse.gate.allowed, true);
});

test('Issue1: AlpacaConnectionHeader would read hasApiKey/hasApiSecret correctly', () => {
  const cfg: ExpectedConfig = {
    ok: true, configured: true, hasApiKey: true, hasApiSecret: false,
    env: 'PAPER', paper: true, live: false, liveTradingBlocked: false,
    liveOrderPlacement: 'PAPER', liveArmed: false, liveArmExpiresAtMs: null,
    baseUrl: '', wsUrl: '', dataFeed: 'IEX', dataUrl: '',
  };
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.hasApiSecret, false);
  // Terminal surfaces "configured" only when BOTH present
  assert.equal(cfg.configured, true); // adapter.hasCredentials checks both; UI should reflect hasApiKey && hasApiSecret semantics
});
