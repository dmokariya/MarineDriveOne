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
  reapExpiredOpenPositions,
  resetServerExecutorForTests,
  runServerExecutionCycle,
  runServerManagementCycle,
  setServerExecutorConfig,
  setServerQuoteFetcherForTests
} = await import('../server/autoTraderExecutor.js');
const { getAutoTraderStatus, resetAutoTraderState, setDesiredState } = await import('../server/autoTraderState.js');
const { armLive, disarmLive } = await import('../server/liveArmStore.js');
const { etDateKey } = await import('../src/utils/etClock.js');
const { initTradeEvidenceStore, getOutcomesFromDb } = await import('../server/tradeEvidenceStore.js');
const { dispositionFunnelReconcile } = await import('../src/utils/autoTraderDisposition.js');
const { setServerAssetCacheForTests, resetServerAssetCacheForTests } = await import('../server/serverAssetProvider.js');

await initTradeEvidenceStore();

const STATE_FILE = path.join(dataDir, 'autotrader_executor_state.json');

function emptyBundle(errors: string[] = []) {
  return { quotes: {}, spotIndices: {}, requested: 0, returned: 0, trusted: 0, errors };
}

test('server executor: LIVE cycle never fabricates entries without a broker', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  armLive({ ttlMs: 60_000 });
  setDesiredState({ running: true, mode: 'LIVE' });
  const summary = await runServerExecutionCycle();
  // S3: LIVE is server-owned, but with no broker credentials/paper host the LIVE
  // entry path fails closed (no fabricated position, no real order).
  assert.equal(summary.entriesExecuted, 0);
  assert.equal(summary.exitsTriggered, 0);
  assert.equal(/LIVE server-side entry execution is not enabled/.test(summary.errors.join(' ')), false, 'the old SHADOW-only guard is gone (S3)');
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
  // Phase 1: the normalized disposition funnel is wired and internally consistent
  // even when a cycle observes zero candidates (no silent disappearance).
  assert.ok(summary.disposition, 'cycle summary carries a FULL disposition funnel');
  assert.equal(dispositionFunnelReconcile(summary.disposition!), true, 'FULL disposition funnel reconciles');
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
  // Future OCC expiry so Phase 3 recovery does not classify it as an expired contract.
  const symbol = 'SPY270116C00580000';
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

test('server executor: an open position with no trusted quote is surfaced as an exit block', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });

  assert.equal(getServerExecutorStatus().maxConcurrentPositions, 100, 'FULL default capacity raised to 100');

  const now = Date.now();
  const symbol = 'SPY270116C00590000';
  const position = {
    id: 'POS_SHD_SRV_NOQUOTE',
    orderId: 'SHD_NOQUOTE',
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
    openedAtMs: now - 60_000,
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    maxAllowedMins: 12
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [position],
    recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  // No quote for the held symbol: the fail-closed freeze is correct, but it must
  // be visible as an exit block rather than silently skipped.
  setServerQuoteFetcherForTests(async () => emptyBundle());
  const summary = await runServerExecutionCycle();
  assert.equal(summary.exitsTriggered, 0);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);
  const blocks = getServerExecutorStatus().exitBlocks || [];
  assert.ok(
    blocks.some((b: any) => b.symbol === symbol && /QUOTE_UNAVAILABLE_OR_UNTRUSTED/.test(b.reason)),
    'untrusted/missing quote must be surfaced as an exit block'
  );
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

test('server executor: an open position older than 24h is recovered (no arbitrary age discard)', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const savedAtMs = now - 50 * 60 * 60 * 1000; // > 2 days open (weekend-scale outage)
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs,
    sessionDateET: etDateKey(savedAtMs),
    sessionTradesCount: 0,
    openPositions: [{ id: 'OVERNIGHT', status: 'OPEN', symbol: 'AAPL', direction: 'BUY', quantity: 1, entryPrice: 100 }],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(now);
  assert.equal(result.positions, 1, 'a genuinely open position is not dropped because the checkpoint is old');
  assert.equal(result.skipped, false);
  const recovery = getServerExecutorStatus().lastHydration;
  assert.ok(recovery, 'recovery descriptor is exposed');
  assert.equal(recovery!.restoredPositions, 1);
  assert.ok((recovery!.persistedAgeMs ?? 0) >= 50 * 60 * 60 * 1000, 'persisted age is reported');
});

test('server executor: a future-expiry option held over a >48h outage is recovered', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const savedAtMs = now - 60 * 60 * 60 * 1000;
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs,
    sessionDateET: etDateKey(savedAtMs),
    sessionTradesCount: 0,
    openPositions: [{ id: 'WKND', status: 'OPEN', symbol: 'SPY270116C00580000', tradingsymbol: 'SPY270116C00580000', direction: 'BUY', quantity: 1, entryPrice: 5 }],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(now);
  assert.equal(result.positions, 1, 'a live contract survives a weekend-scale outage');
  assert.equal(getServerExecutorStatus().lastHydration!.expiredContracts, 0);
});

test('server executor: a position older than 24h is not restored (bounded stale backlog)', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const savedAtMs = now - 2 * 60 * 60 * 1000;
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs,
    sessionDateET: etDateKey(savedAtMs),
    sessionTradesCount: 0,
    openPositions: [
      { id: 'STALE', status: 'OPEN', symbol: 'AAPL', direction: 'BUY', quantity: 1, entryPrice: 100, openedAtMs: now - 30 * 60 * 60 * 1000 },
      { id: 'FRESH', status: 'OPEN', symbol: 'MSFT', direction: 'BUY', quantity: 1, entryPrice: 100, openedAtMs: now - 60 * 60 * 1000 }
    ],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(now);
  assert.equal(result.positions, 1, 'only the fresh position is restored');
  assert.equal(getServerExecutorStatus().lastHydration!.staleCrossSession, 1, 'the stale position is counted, not silently dropped');
  const ids = (getServerExecutorStatus().openPositions || []).map((p) => p.id);
  assert.ok(ids.includes('FRESH') && !ids.includes('STALE'));
});

test('server executor: an option whose contract expired during the outage is classified, not resurrected', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const savedAtMs = now - 60 * 60 * 60 * 1000;
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs,
    sessionDateET: etDateKey(savedAtMs),
    sessionTradesCount: 0,
    // 2020 expiry: dead contract that can never produce verified exit evidence.
    openPositions: [{ id: 'DEAD', status: 'OPEN', symbol: 'SPY200116C00580000', tradingsymbol: 'SPY200116C00580000', direction: 'BUY', quantity: 1, entryPrice: 5 }],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(now);
  assert.equal(result.positions, 0, 'expired contract is not put back on the open book');
  assert.equal(getServerExecutorStatus().lastHydration!.expiredContracts, 1, 'expired contract is counted/classified');
});

test('server executor: an already-closed position is never resurrected as OPEN', async () => {
  resetServerExecutorForTests();
  const now = Date.now();
  const { recordOutcomeToDb } = await import('../server/tradeEvidenceStore.js');
  const recorded = recordOutcomeToDb({
    id: 'srv-POS_ALREADY_CLOSED',
    tradingMode: 'SHADOW',
    strategyVersion: 'SHADOW_EXPLORATION_V1',
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'CHOPPY_SIDEWAYS',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 1,
    grossPnlUSD: 1,
    netPnlUSD: 0.8,
    rMultiple: 0.2,
    costsUSD: 0.2,
    result: 'BREAKEVEN',
    timestampMs: now
  }, { silent: true });
  assert.equal(recorded.success, true, 'close outcome recorded');
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [{ id: 'POS_ALREADY_CLOSED', status: 'OPEN', symbol: 'AAPL', direction: 'BUY', quantity: 1, entryPrice: 100 }],
    recentlyExited: []
  }), 'utf-8');
  const result = hydrateServerExecutorState(now);
  assert.equal(result.positions, 0, 'a position with recorded close evidence is not restored');
  assert.equal(getServerExecutorStatus().lastHydration!.alreadyClosed, 1, 'already-closed skip is surfaced');
});

test('server executor: exits continue while new automatic entries are blocked', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  // AutoTrader STOPPED: automatic entries must be blocked, but exits must not.
  setDesiredState({ running: false, mode: 'SHADOW' });

  const now = Date.now();
  const symbol = 'SPY270116C00580000';
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [{
      id: 'POS_EXIT_WHILE_BLOCKED', orderId: 'SHD_X', symbol, tradingsymbol: symbol, exchange: 'CBOE',
      direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 5.0, currentPrice: 5.0,
      highestPriceReached: 5.0, lowestPriceReached: 5.0, stopLossPrice: 4.5, initialStopLossPrice: 4.5,
      targetPrice: 5.1, trailingStopLossPrice: 4.5, status: 'OPEN', mode: 'SHADOW', origin: 'AUTO',
      quoteSource: 'ALPACA_LIVE', instrumentToken: symbol, bidPriceAtEntry: 4.99, askPriceAtEntry: 5.01,
      executableDepthAtEntry: 10, entryQuoteTimestampMs: now - 60_000, openedAtMs: now - 60_000,
      timestamp: '10:00:00', strategyVersion: 'SHADOW_EXPLORATION_V1', maxAllowedMins: 12
    }],
    recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  setServerQuoteFetcherForTests(async () => ({
    quotes: {
      [symbol]: {
        lastPrice: 5.2, source: 'ALPACA_LIVE', instrumentToken: symbol, lotSize: 1, timestampMs: Date.now(),
        volume: 1000, oi: 500, changePct: 4, isLtpAvailable: true, exchange: 'CBOE',
        ohlc: { open: 5, high: 5.2, low: 4.9, close: 5.1 },
        depth: { buy: [{ price: 5.19, quantity: 10, orders: 1 }], sell: [{ price: 5.21, quantity: 10, orders: 1 }] }
      }
    },
    spotIndices: { SPY: 580 }, requested: 1, returned: 1, trusted: 1, errors: []
  } as any));

  const summary = await runServerExecutionCycle();
  assert.equal(summary.entriesExecuted, 0, 'no new automatic entries while STOPPED');
  assert.ok(summary.errors.join(' ').match(/desired state is STOPPED/i), 'entry block is explicit');
  assert.equal(summary.exitsTriggered, 1, 'the open position is still exited while entries are blocked');
  assert.equal(getServerExecutorStatus().openPositionCount, 0);
});

test('server executor: the STOPPED tick path still manages exits (never strands exposure)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: false, mode: 'SHADOW' });

  const now = Date.now();
  const symbol = 'SPY270116P00580000';
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [{
      id: 'POS_MGMT_WHILE_STOPPED', orderId: 'SHD_M', symbol, tradingsymbol: symbol, exchange: 'CBOE',
      direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 5.0, currentPrice: 5.0,
      highestPriceReached: 5.0, lowestPriceReached: 5.0, stopLossPrice: 4.5, initialStopLossPrice: 4.5,
      targetPrice: 5.1, trailingStopLossPrice: 4.5, status: 'OPEN', mode: 'SHADOW', origin: 'AUTO',
      quoteSource: 'ALPACA_LIVE', instrumentToken: symbol, bidPriceAtEntry: 4.99, askPriceAtEntry: 5.01,
      executableDepthAtEntry: 10, entryQuoteTimestampMs: now - 60_000, openedAtMs: now - 60_000,
      timestamp: '10:00:00', strategyVersion: 'SHADOW_EXPLORATION_V1', maxAllowedMins: 12
    }],
    recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  setServerQuoteFetcherForTests(async () => ({
    quotes: {
      [symbol]: {
        lastPrice: 5.2, source: 'ALPACA_LIVE', instrumentToken: symbol, lotSize: 1, timestampMs: Date.now(),
        volume: 1000, oi: 500, changePct: 4, isLtpAvailable: true, exchange: 'CBOE',
        ohlc: { open: 5, high: 5.2, low: 4.9, close: 5.1 },
        depth: { buy: [{ price: 5.19, quantity: 10, orders: 1 }], sell: [{ price: 5.21, quantity: 10, orders: 1 }] }
      }
    },
    spotIndices: { SPY: 580 }, requested: 1, returned: 1, trusted: 1, errors: []
  } as any));

  const mgmt = await runServerManagementCycle();
  assert.equal(mgmt.exitsTriggered, 1, 'STOPPED management pass exits the open position');
  assert.equal(getServerExecutorStatus().openPositionCount, 0);

  const idle = await runServerManagementCycle();
  assert.equal(idle.exitsTriggered, 0, 'management pass is a no-op with no open exposure');
});

test('server executor: overlapping cycle invocations are skipped (single-executor guard)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });
  setServerQuoteFetcherForTests(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    return emptyBundle();
  });
  const [a, b] = await Promise.all([runServerExecutionCycle(), runServerExecutionCycle()]);
  const skipped = [a, b].filter((s) => s.errors.join(' ').includes('Overlapping cycle invocation skipped'));
  assert.equal(skipped.length, 1, 'exactly one concurrent cycle is skipped, never both');
  setServerQuoteFetcherForTests(async () => emptyBundle());
});

test('server executor: held-position symbols are never dropped by the asset filter', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });

  const now = Date.now();
  const held = 'AAPL';
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [{
      id: 'POS_HELD_NONTRADABLE', orderId: 'SHD_HELD', symbol: held, tradingsymbol: held, exchange: 'NASDAQ',
      direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 100, currentPrice: 100,
      highestPriceReached: 100, lowestPriceReached: 100, stopLossPrice: 98, initialStopLossPrice: 98,
      targetPrice: 104, trailingStopLossPrice: 98, status: 'OPEN', mode: 'SHADOW', origin: 'AUTO',
      quoteSource: 'ALPACA_LIVE', instrumentToken: held, openedAtMs: now - 60_000, strategyVersion: 'SHADOW_EXPLORATION_V1', maxAllowedMins: 12
    }],
    recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  // Broker reports the HELD symbol non-tradable (halt) AND a non-held symbol too.
  setServerAssetCacheForTests([
    ['AAPL', { tradable: false, shortable: true, easyToBorrow: true, fractionable: true, minOrderSize: 1, minTradeIncrement: 1 }],
    ['MSFT', { tradable: false, shortable: true, easyToBorrow: true, fractionable: true, minOrderSize: 1, minTradeIncrement: 1 }]
  ]);

  const requested: string[] = [];
  setServerQuoteFetcherForTests(async (syms: string[]) => { requested.push(...syms); return emptyBundle(); });

  await runServerExecutionCycle();
  assert.ok(requested.includes(held), 'a held position must always be quote-fetched so its exit can be evaluated');
  resetServerAssetCacheForTests();
});

test('server executor: LITE-book held symbols are always quote-fetched for exits', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });

  const now = Date.now();
  const liteSymbol = 'SPY270116P00580000';
  fs.writeFileSync(path.join(dataDir, 'marinedrive_lite_book.json'), JSON.stringify({
    state: {
      positions: [{
        id: 'POS_LITE_HELD', orderId: 'LITE_HELD', symbol: liteSymbol, tradingsymbol: liteSymbol,
        exchange: 'CBOE', direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 5,
        currentPrice: 5, highestPriceReached: 5, lowestPriceReached: 5, stopLossPrice: 4.5,
        initialStopLossPrice: 4.5, targetPrice: 5.5, trailingStopLossPrice: 4.5, status: 'OPEN',
        mode: 'SHADOW', origin: 'AUTO', quoteSource: 'ALPACA_LIVE', instrumentToken: liteSymbol,
        openedAtMs: now - 60_000, strategyVersion: 'VWAP_PULLBACK_V1', maxAllowedMins: 30, expiryDate: '2027-01-16'
      }],
      seq: 1
    },
    closed: [], rejections: [], buckets: {}, disposition: null, updatedAtMs: now
  }), 'utf-8');

  const requested: string[] = [];
  setServerQuoteFetcherForTests(async (syms: string[]) => { requested.push(...syms); return emptyBundle(); });
  process.env.MARINEDRIVE_LITE_BOOK = '1';
  try {
    await runServerExecutionCycle();
  } finally {
    delete process.env.MARINEDRIVE_LITE_BOOK;
  }
  assert.ok(requested.includes(liteSymbol), 'an open LITE position must always be quote-fetched so its exit can be evaluated');
});

test('server executor: an option that expires while running is reaped from the open book (no fake exit)', async () => {
  resetAutoTraderState();
  resetServerExecutorForTests();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });

  const now = Date.now();
  // Unique expiry so the shared outcome DB cannot be contaminated by another test.
  const symbol = 'SPY280121C00580000';
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    version: 1,
    savedAtMs: now,
    sessionDateET: etDateKey(now),
    sessionTradesCount: 0,
    openPositions: [{
      id: 'POS_EXPIRES_WHILE_RUNNING', orderId: 'SHD_EXP', symbol, tradingsymbol: symbol, exchange: 'CBOE',
      direction: 'BUY', quantity: 1, lotSizeAtEntry: 1, entryPrice: 5.0, currentPrice: 5.0,
      highestPriceReached: 5.0, lowestPriceReached: 5.0, stopLossPrice: 4.5, initialStopLossPrice: 4.5,
      targetPrice: 5.1, trailingStopLossPrice: 4.5, status: 'OPEN', mode: 'SHADOW', origin: 'AUTO',
      quoteSource: 'ALPACA_LIVE', instrumentToken: symbol, openedAtMs: now - 60_000,
      strategyVersion: 'SHADOW_EXPLORATION_V1', maxAllowedMins: 12
    }],
    recentlyExited: []
  }), 'utf-8');
  hydrateServerExecutorState(now);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  // A still-live contract is never reaped.
  assert.equal(reapExpiredOpenPositions(now), 0);
  assert.equal(getServerExecutorStatus().openPositionCount, 1);

  // Past its expiry (2028-01-21) the contract is reaped from the open book ...
  assert.equal(reapExpiredOpenPositions(Date.UTC(2802, 0, 1)), 1);
  assert.equal(getServerExecutorStatus().openPositionCount, 0);
  // ... and NO exit outcome is fabricated for a contract that can never be exited.
  assert.equal(getOutcomesFromDb().some((o: any) => o.symbol === symbol), false);
});

fs.rmSync(dataDir, { recursive: true, force: true });
