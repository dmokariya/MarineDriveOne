// S1 integration: the server executor respects distributed ownership.
// Proves follower/unavailable instances do not produce NEW entries while exits
// still run, exposes ownership status, and fences a stale previous leader.

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-exec-lease-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;
// Force the local-file durable backend so this test never touches Firestore.
process.env.MARINEDRIVE_DURABLE_STORE = 'file';

const {
  getServerExecutorStatus,
  hydrateServerExecutorState,
  resetServerExecutorForTests,
  runServerExecutionCycle,
  setServerQuoteFetcherForTests,
  setServerExecutorConfig
} = await import('../server/autoTraderExecutor.js');
const { getAutoTraderStatus, resetAutoTraderState, setDesiredState } = await import('../server/autoTraderState.js');
const { initTradeEvidenceStore } = await import('../server/tradeEvidenceStore.js');
const { etDateKey } = await import('../src/utils/etClock.js');
const {
  InMemoryLeaseStore,
  createExecutorLease,
  setExecutorLeaseForTests
} = await import('../server/executorLease.js');

await initTradeEvidenceStore();

const STATE_FILE = path.join(dataDir, 'autotrader_executor_state.json');
const LEASE_NAME = 'server_executor';
const SYMBOL = 'SPY270116C00580000';
const TTL = 180_000;

function writeOpenPosition(now: number, id: string, sessionTradesCount = 0): void {
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount,
    openPositions: [{
      id, orderId: 'SHD_L', symbol: SYMBOL, tradingsymbol: SYMBOL, exchange: 'CBOE',
      direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 5.0, currentPrice: 5.0,
      highestPriceReached: 5.0, lowestPriceReached: 5.0, stopLossPrice: 4.5, initialStopLossPrice: 4.5,
      targetPrice: 5.1, trailingStopLossPrice: 4.5, status: 'OPEN', mode: 'SHADOW', origin: 'AUTO',
      quoteSource: 'ALPACA_LIVE', instrumentToken: SYMBOL, bidPriceAtEntry: 4.99, askPriceAtEntry: 5.01,
      executableDepthAtEntry: 10, entryQuoteTimestampMs: now - 60_000, openedAtMs: now - 60_000,
      timestamp: '10:00:00', strategyVersion: 'SHADOW_EXPLORATION_V1', maxAllowedMins: 12
    }],
    recentlyExited: []
  }), 'utf-8');
}

function installTargetQuoteFetcher(): void {
  setServerQuoteFetcherForTests(async (symbols: string[]) => {
    const quotes: Record<string, any> = {};
    if (symbols.includes(SYMBOL) || symbols.includes('SPY')) {
      quotes[SYMBOL] = {
        lastPrice: 5.2, source: 'ALPACA_LIVE', instrumentToken: SYMBOL, lotSize: 1, timestampMs: Date.now(),
        volume: 1000, oi: 500, changePct: 4, isLtpAvailable: true, exchange: 'CBOE',
        ohlc: { open: 5, high: 5.2, low: 4.9, close: 5.1 },
        depth: { buy: [{ price: 5.19, quantity: 10, orders: 1 }], sell: [{ price: 5.21, quantity: 10, orders: 1 }] }
      };
    }
    return { quotes, spotIndices: { SPY: 580 }, requested: symbols.length, returned: Object.keys(quotes).length, trusted: Object.keys(quotes).length, errors: [] } as any;
  });
}

function freshEnvironment(positionId: string, sessionTradesCount = 0): void {
  resetAutoTraderState();
  resetServerExecutorForTests();
  setDesiredState({ running: true, mode: 'SHADOW' });
  const now = Date.now();
  writeOpenPosition(now, positionId, sessionTradesCount);
  hydrateServerExecutorState(now);
  installTargetQuoteFetcher();
}

test('follower: does not produce new entries, still exits open exposure, exposes status', async () => {
  freshEnvironment(`POS_LEASE_${Math.random().toString(36).slice(2, 8)}`);
  const store = new InMemoryLeaseStore();
  const other = createExecutorLease({ store, ownerId: 'other-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  assert.equal(await other.acquire(Date.now()), true, 'another instance owns a valid lease');
  const me = createExecutorLease({ store, ownerId: 'me-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);

  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0, 'follower executes no new entries');
  assert.match(summary.errors.join(' '), /follower/i, 'follower state is explicit');
  assert.equal(summary.exitsTriggered, 1, 'exits still run for existing exposure');
  assert.equal(getServerExecutorStatus().ownership?.role, 'FOLLOWER');
});

test('leader: a sole instance acquires ownership and is reported as LEADER', async () => {
  freshEnvironment(`POS_LEASE_${Math.random().toString(36).slice(2, 8)}`);
  const store = new InMemoryLeaseStore();
  const me = createExecutorLease({ store, ownerId: 'me-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);

  await runServerExecutionCycle();
  assert.equal(getServerExecutorStatus().ownership?.role, 'LEADER', 'sole instance is leader');
  assert.ok((getServerExecutorStatus().ownership?.generation ?? 0) >= 1);
  // UI truth: the status-route payload must match the controller's own status.
  assert.equal(getServerExecutorStatus().ownership?.ownerId, me.getStatus().ownerId, 'owner matches server truth');
  assert.equal(getServerExecutorStatus().ownership?.generation, me.getStatus().generation, 'generation matches server truth');
  assert.ok(getServerExecutorStatus().ownership?.expiresAtMs, 'expiry is exposed');
});

test('lease store unavailable: new entries fail closed as EXECUTOR_OWNERSHIP_UNAVAILABLE, exits continue', async () => {
  freshEnvironment(`POS_LEASE_${Math.random().toString(36).slice(2, 8)}`);
  const store = new InMemoryLeaseStore();
  store.failWith = 'firestore unavailable';
  const me = createExecutorLease({ store, ownerId: 'me-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);

  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0, 'no entries when ownership cannot be established');
  assert.match(summary.errors.join(' '), /EXECUTOR_OWNERSHIP_UNAVAILABLE/, 'unavailable ownership is explicit');
  assert.equal(summary.exitsTriggered, 1, 'exits/reconciliation are not blocked by ownership');
  assert.equal(getServerExecutorStatus().ownership?.role, 'UNAVAILABLE');
});

test('stale leader: a previous owner cannot produce new entries after another instance takes over', async () => {
  freshEnvironment(`POS_LEASE_${Math.random().toString(36).slice(2, 8)}`);
  const store = new InMemoryLeaseStore();
  const me = createExecutorLease({ store, ownerId: 'instance-A', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);
  assert.equal(await me.acquire(Date.now()), true, 'A acquires leadership');

  // B legitimately reclaims (simulated takeover record with a newer generation).
  const now = Date.now();
  store.seedForTests({
    name: LEASE_NAME, ownerId: 'instance-B', generation: 2,
    acquiredAtMs: now, renewedAtMs: now, expiresAtMs: now + TTL
  });

  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0, 'stale leader A cannot produce new entries after takeover');
  assert.match(summary.errors.join(' '), /follower/i, 'A is demoted to follower by the fresh ownership read');
  assert.equal(summary.exitsTriggered, 1, 'A still safely exits its tracked exposure');
  assert.equal(getServerExecutorStatus().ownership?.ownerIdAbbrev?.startsWith('…'), true, 'owner is abbreviated for UI');
});

test('restored follower does not self-promote while a valid lease is held elsewhere', async () => {
  freshEnvironment(`POS_LEASE_${Math.random().toString(36).slice(2, 8)}`);
  const store = new InMemoryLeaseStore();
  const now = Date.now();
  store.seedForTests({
    name: LEASE_NAME, ownerId: 'leader-elsewhere', generation: 5,
    acquiredAtMs: now, renewedAtMs: now, expiresAtMs: now + TTL
  });
  const me = createExecutorLease({ store, ownerId: 'me-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);
  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0);
  assert.equal(getServerExecutorStatus().ownership?.generation, 5, 'observes the other instance generation');
});

test('session quota blocks NEW entries but still exits open exposure', async () => {
  freshEnvironment(`POS_QUOTA_${Math.random().toString(36).slice(2, 8)}`, 5);
  setServerExecutorConfig({ targetSessionTrades: 5 });
  const store = new InMemoryLeaseStore();
  const me = createExecutorLease({ store, ownerId: 'me-instance', ttlMs: TTL, renewIntervalMs: 45_000 });
  setExecutorLeaseForTests(me);

  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0, 'quota reached => no new entries');
  assert.equal(summary.exitsTriggered, 1, 'quota reached => exits still run (halt must flatten, not freeze)');
  assert.match(summary.errors.join(' '), /Session quota reached/, 'quota block is explicit');
});

fs.rmSync(dataDir, { recursive: true, force: true });
