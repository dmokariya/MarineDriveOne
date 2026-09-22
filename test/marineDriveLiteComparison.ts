import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';
import { computeLiteComparison } from '../src/utils/marineDriveLiteComparison.js';

const NOW = Date.UTC(2026, 8, 22, 12, 0, 0);

function trusted(id: string, strategy: string, net: number, direction: 'BUY' | 'SELL' = 'BUY'): EmpiricalTradeOutcome {
  const entry = 100;
  const exit = net >= 0 ? 101 : 99;
  return {
    id,
    strategyVersion: strategy,
    symbol: 'AAPL',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: entry,
    exitPrice: exit,
    quantity: 1,
    grossPnlUSD: net + 1,
    netPnlUSD: net,
    rMultiple: net / 250,
    costsUSD: 1,
    result: net > 0 ? 'WIN' : net < 0 ? 'LOSS' : 'BREAKEVEN',
    timestampMs: NOW,
    tradingMode: 'SHADOW',
    isExecutionVerified: 1,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: 1,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    evidenceProof: {
      direction,
      openedAtMs: NOW - 60000,
      instrumentToken: 1,
      exitInstrumentToken: 1,
      lotSizeAtEntry: 1,
      bidPriceAtEntry: direction === 'BUY' ? entry - 0.1 : entry,
      askPriceAtEntry: direction === 'BUY' ? entry : entry + 0.1,
      bidPriceAtExit: direction === 'BUY' ? exit : exit - 0.1,
      askPriceAtExit: direction === 'BUY' ? exit + 0.1 : exit,
      executableDepthAtEntry: 10,
      executableDepthAtExit: 10,
      entryQuoteTimestampMs: NOW - 60000,
      exitQuoteTimestampMs: NOW
    }
  } as unknown as EmpiricalTradeOutcome;
}

test('retrospective comparison splits FULL into the LITE subset and the rest', () => {
  const c = computeLiteComparison([
    trusted('1', 'EMA_CROSS_MOMENTUM_V1', 10),
    trusted('2', 'ORB_BREAKOUT_V1', -5),
    trusted('3', 'MACD_SIGNAL_CROSS_V1', 4),
    trusted('4', 'DONCHIAN_BREAKOUT_V1', -3),
    { ...trusted('5', 'EMA_CROSS_MOMENTUM_V1', 100), quoteSource: 'ESTIMATED_TICK' }
  ]);
  assert.equal(c.trustedOutcomes, 4, 'untrusted evidence is excluded');
  assert.equal(c.full.trades, 4);
  assert.equal(c.lite.trades, 2);
  assert.equal(c.other.trades, 2);
  assert.equal(c.liteSharePct, 50);
  assert.equal(c.full.costsUSD, 4, 'costs = gross - net per row');
  assert.equal(c.lite.netPnlUSD, 5);
  assert.equal(c.lite.netExpectancyUSD, 2.5);
  assert.deepEqual(c.byLiteStrategy.map((r) => r.strategyVersion), ['EMA_CROSS_MOMENTUM_V1', 'ORB_BREAKOUT_V1']);
});

test('comparison is research-only and never alters trading', () => {
  const c = computeLiteComparison([]);
  assert.equal(c.mayAlterTrading, false);
  assert.equal(c.researchOnly, true);
  assert.equal(c.basis, 'RETROSPECTIVE_TRUSTED_FULL_EVIDENCE');
  assert.equal(c.full.trades, 0);
  assert.equal(c.full.profitFactor, null);
  assert.equal(c.full.netExpectancyUSD, null);
  assert.equal(c.liteSharePct, 0);
  assert.deepEqual(c.byLiteStrategy, []);
});
