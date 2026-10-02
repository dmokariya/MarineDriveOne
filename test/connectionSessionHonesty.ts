import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCanonicalConnectionDisplay } from '../src/hooks/useAlpacaConnectionState.js';
import { buildSessionDisplay } from '../src/utils/marketSessionDisplay.js';

// The server marks pre-market as status:'OPEN' (extended session). Only the
// regular-session bucket state:'OPEN' may read as US MARKET: OPEN.
function clock(state: string, etMinutesOfDay: number) {
  return { etDateKey: '2026-10-02', etMinutesOfDay, marketSession: 'OPEN', state, isHoliday: false, reason: 'test' };
}

const preOpen = buildSessionDisplay(clock('PRE_MARKET', 7 * 60 + 24), [{ date: '2026-10-02', isTradingDay: true }]);
assert.equal(preOpen.isRegularOpen, false, 'pre-market is never the regular open session');
assert.equal(preOpen.label, 'PRE-MARKET');
assert.notEqual(preOpen.label, 'US MARKET: OPEN');

const regularOpen = buildSessionDisplay(clock('OPEN', 11 * 60), [{ date: '2026-10-02', isTradingDay: true }]);
assert.equal(regularOpen.isRegularOpen, true);
assert.equal(regularOpen.label, 'US MARKET: OPEN');

function connectionState(overrides: any = {}) {
  return {
    phase: 'DEGRADED',
    label: 'DEGRADED',
    credentials: { configured: true, source: 'DURABLE', durable: true, isPaper: true, baseUrl: 'https://paper-api.alpaca.markets', maskedKey: 'PK***' },
    account: { status: 'ACTIVE', restReady: true, lastVerifiedAtMs: Date.now(), lastError: null },
    data: { feed: 'IEX', feedTier: 'IEX', equityReady: true, optionsEntitled: true },
    stream: { status: 'WS_DEGRADED', transportUp: true, phase: 'STREAMING', lastDataAgeMs: 60_000 },
    market: { status: 'OPEN', state: 'PRE_MARKET' },
    executionReady: true,
    liveTradingReady: false,
    reasons: [],
    updatedAtMs: Date.now(),
    ...overrides
  } as any;
}

// 1. Off-hours (pre-market) with a quiet/degraded stream and healthy REST must
//    read as connected/idle, not a scary degraded stream fault.
const offHours = buildCanonicalConnectionDisplay(connectionState());
assert.equal(offHours.tone, 'idle', 'off-hours quiet stream is idle, not degraded');
assert.match(offHours.label, /CONNECTED/);
assert.equal(offHours.streamLabel, 'STREAM: IDLE');

// 2. During the regular session the same degraded stream IS a real fault.
const regularDegraded = buildCanonicalConnectionDisplay(connectionState({ market: { status: 'OPEN', state: 'OPEN' } }));
assert.equal(regularDegraded.tone, 'degraded', 'degraded stream during regular hours stays degraded');
assert.equal(regularDegraded.label, 'ALPACA: DEGRADED');

// 3. The off-hours override must never mask a genuinely bad account.
const blocked = buildCanonicalConnectionDisplay(connectionState({
  phase: 'BLOCKED',
  account: { status: 'ACCOUNT_BLOCKED', restReady: true, lastVerifiedAtMs: Date.now(), lastError: null }
}));
assert.equal(blocked.tone, 'down', 'a blocked/non-active account is not hidden by the off-hours override');

// 4. When the server does not report the regular-session state, do not infer it.
const unknownState = buildCanonicalConnectionDisplay(connectionState({ market: { status: 'OPEN' } }));
assert.equal(unknownState.tone, 'degraded', 'unknown market state keeps the honest phase tone');

// 5. Lock the ticker regression: it must read market.state, never market.status.
const ticker = fs.readFileSync('src/components/LiveTickerBar.tsx', 'utf8');
assert.ok(ticker.includes("connectionState.market.state === 'OPEN'"), 'LiveTickerBar must gate on market.state');
assert.ok(!ticker.includes("connectionState.market.status === 'OPEN'"), 'LiveTickerBar must not gate on extended-session status');

console.log('✓ Connection/session honesty (off-hours not "OPEN", not "DEGRADED") verified.');
