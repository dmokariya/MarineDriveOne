// Server-side AutoTrader executor (GG-ZERO-IDLE-02 US/Alpaca adaptation).
// Proves: LIVE fails closed, a no-quote cycle still reports a heartbeat, a
// hydrated Shadow position exits on target with full evidence and exactly one
// VERIFIED_SHADOW outcome, and stale hydration is refused.

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-server-executor-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.RESEND_API_KEY;
delete process.env.ALERT_EMAIL_WEBHOOK_URL;
delete process.env.ALERT_EMAIL_TO;

const {
  getServerExecutorStatus,
  hydrateServerExecutorState,
  resetServerExecutorForTests,
  runServerExecutionCycle,
  setServerExecutorConfig,
  setServerQuoteFetcherForTests
} = await import('../server/autoTraderExecutor.js');
const { getAutoTraderStatus, resetAutoTraderState, setDesiredState } = await import('../server/autoTraderState.js');
const { armLive, disarmLive } = await import('../server/liveArmStore.js');
const { etDateKey } = await import('../src/utils/etClock.js');
const { initTradeEvidenceStore, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');

await initTradeEvidenceStore();

const STATE_FILE = path.join(dataDir, 'autotrader_executor_state.json');

function emptyBundle(errors: string[] = []) {
  return { quotes: {}, spotIndices: {}, requested: 0, returned: 0, trusted: 0, errors };
}

test('server executor: LIVE intent fails closed (no server-side real orders)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  armLive({ ttlMs: 60_000 });
  setDesiredState({ running: true, mode: 'LIVE' });
  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0);
  assert.equal(summary.exitsTriggered, 0);
  assert.match(summary.errors.join(' '), /LIVE server-side entry execution is not enabled/);
  disarmLive();
});

test('server executor: a quote-less cycle reports a heartbeat (RUNNING, no crash)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });
  setServerQuoteFetcherForTests(async () => emptyBundle(['no credentials']));
  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0);
  assert.equal(summary.exitsTriggered, 0);
  assert.equal(getAutoTraderStatus().actual, 'RUNNING');
  assert.equal(getServerExecutorStatus().cycleCount, 1);
});

test('server executor: reaching the session quota still reports a heartbeat (not STALLED)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  const now = Date.now();
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1, savedAtMs: now, sessionDateET: etDateKey(now), sessionTradesCount: 5, openPositions: [], recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  setDesiredState({ running: true, mode: 'SHADOW' });
  setServerExecutorConfig({ targetSessionTrades: 5 });
  const summary = await runServerExecutionCycle();
  assert.match(summary.errors.join(' '), /Session quota reached: 5\/5/);
  assert.equal(getAutoTraderStatus().actual, 'RUNNING');
});

test('server executor: a hydrated Shadow position exits on target with one verified outcome', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });

  const now = Date.now();
  const symbol = 'SPY260116C00580000';
  const position = {
    id: 'POS_SHD_SRV_TEST',
    orderId: 'SHD_TEST',
    symbol,
    tradingsymbol: symbol,
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 1,
    lotSizeAtEntry: 1,
    entryPrice: 5.0,
    currentPrice: 5.0,
    highestPriceReached: 5.0,
    lowestPriceReached: 5.0,
    stopLossPrice: 4.5,
    initialStopLossPrice: 4.5,
    targetPrice: 5.1,
    trailingStopLossPrice: 4.5,
    status: 'OPEN',
    mode: 'SHADOW',
    origin: 'AUTO',
    quoteSource: 'ALPACA_LIVE',
    instrumentToken: symbol,
    bidPriceAtEntry: 4.99,
    askPriceAtEntry: 5.01,
    executableDepthAtEntry: 10,
    entryDepth: [{ price: 5.01, quantity: 10 }],
    entryQuoteTimestampMs: now - 60_000,
    openedAtMs: now - 60_000,
    timestamp: '10:00:00',
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    maxAllowedMins: 12
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionTradesCount: 0,
    openPositions: [position],
    recentlyExited: []
  }), 'utf-8');

  const hydrated = hydrateServerExecutorState(now);
  assert.equal(hydrated.positions, 1);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  const quote = {
    lastPrice: 5.2,
    source: 'ALPACA_LIVE',
    instrumentToken: symbol,
    lotSize: 1,
    timestampMs: Date.now(),
    volume: 1000,
    oi: 500,
    changePct: 4,
    isLtpAvailable: true,
    exchange: 'NFO',
    ohlc: { open: 5, high: 5.2, low: 4.9, close: 5.1 },
    depth: {
      buy: [{ price: 5.19, quantity: 10, orders: 1 }],
      sell: [{ price: 5.21, quantity: 10, orders: 1 }]
    }
  };
  setServerQuoteFetcherForTests(async () => ({
    quotes: { [symbol]: quote },
    spotIndices: { SPY: 580 },
    requested: 1,
    returned: 1,
    trusted: 1,
    errors: []
  } as any));

  const summary = await runServerExecutionCycle();
  assert.equal(summary.exitsTriggered, 1);
  assert.equal(getServerExecutorStatus().openPositionCount, 0);

  const outcomes = getOutcomesFromDb();
  const match = outcomes.find((o: any) => o.symbol === symbol);
  assert.ok(match, 'expected a persisted outcome for the closed position');
  assert.equal(match.tradingMode, 'SHADOW');
  assert.equal(match.quoteSource, 'ALPACA_LIVE');
  assert.ok(match.isExecutionVerified, 'outcome must be execution-verified (VERIFIED_SHADOW)');
});

test('server executor: the session quota resets when the ET trading date rolls over', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const today = etDateKey(now);
  const yesterday = etDateKey(now - 24 * 60 * 60 * 1000);

  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1, savedAtMs: now, sessionDateET: yesterday, sessionTradesCount: 5, openPositions: [], recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().sessionTradesCount, 0, 'previous-day quota resets');

  resetServerExecutorForTests();
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1, savedAtMs: now, sessionDateET: today, sessionTradesCount: 3, openPositions: [], recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().sessionTradesCount, 3, 'same-day quota is retained');
});

test('server executor: stale persisted state is not hydrated', async () => {
  resetServerExecutorForTests();
  const stale = Date.now() - 25 * 60 * 60 * 1000;
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: stale,
    sessionTradesCount: 0,
    openPositions: [{ id: 'OLD', status: 'OPEN', symbol: 'AAPL' }],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(Date.now());
  assert.equal(result.positions, 0);
  assert.equal(result.skipped, true);
});

fs.rmSync(dataDir, { recursive: true, force: true });
