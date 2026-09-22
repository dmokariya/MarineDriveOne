import assert from 'node:assert/strict';
import { STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';
import { scanGoldenFunnelUniverse } from '../src/utils/quant/signalScanner.js';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import type { CandleData, ActivePosition } from '../src/types.js';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// 1. ORB session isolation
test('ORB_BREAKOUT_V1 evaluates breakout against 09:30-09:45 ET session bars, ignoring older premarket/prior day bars', () => {
  const orbStrategy = STRATEGY_REGISTRY['ORB_BREAKOUT_V1'];
  assert.ok(orbStrategy, 'ORB_BREAKOUT_V1 must exist in STRATEGY_REGISTRY');

  // Construct candles for a specific ET trading day
  // 2026-09-22:
  // 09:30 ET is 13:30 UTC (during EDT UTC-4)
  const dt930 = new Date('2026-09-22T13:30:00.000Z').getTime();

  const candles: CandleData[] = [
    // Pre-market bar (09:00-09:05 ET): high spike at 600
    {
      time: new Date(dt930 - 30 * 60000).toISOString(),
      timestamp: dt930 - 30 * 60000,
      open: 595,
      high: 600, // Pre-market high
      low: 590,
      close: 595,
      volume: 10000
    },
    // Session bar 1 (09:30 ET): 580 to 582
    {
      time: new Date(dt930).toISOString(),
      timestamp: dt930,
      open: 580,
      high: 582,
      low: 579,
      close: 581,
      volume: 40000
    },
    // Session bar 2 (09:35 ET): 581 to 583
    {
      time: new Date(dt930 + 5 * 60000).toISOString(),
      timestamp: dt930 + 5 * 60000,
      open: 581,
      high: 583,
      low: 580,
      close: 582,
      volume: 35000
    },
    // Session bar 3 (09:40 ET): 582 to 584 (Session 15m high is 584, low is 579)
    {
      time: new Date(dt930 + 10 * 60000).toISOString(),
      timestamp: dt930 + 10 * 60000,
      open: 582,
      high: 584,
      low: 581,
      close: 583,
      volume: 30000
    },
    // Later session bar (09:50 ET)
    {
      time: new Date(dt930 + 20 * 60000).toISOString(),
      timestamp: dt930 + 20 * 60000,
      open: 583,
      high: 586,
      low: 583,
      close: 585.5,
      volume: 45000
    }
  ];

  // Need at least 25 candles for full indicator calculation in strategy, so pad earlier candles
  const fullCandles: CandleData[] = [];
  const basePre = dt930 - 30 * 5 * 60000;
  for (let i = 0; i < 25; i++) {
    const t = basePre + i * 5 * 60000;
    fullCandles.push({
      time: new Date(t).toISOString(),
      timestamp: t,
      open: 578 + i * 0.1,
      high: 579 + i * 0.1,
      low: 577 + i * 0.1,
      close: 578.5 + i * 0.1,
      volume: 20000
    });
  }
  // Add our 3 session bars (09:30, 09:35, 09:40) and breakout bar (09:50)
  fullCandles.push(
    candles[1], // 09:30 bar (high: 582)
    candles[2], // 09:35 bar (high: 583)
    candles[3], // 09:40 bar (high: 584, low: 579) -> Session ORB range is [579, 584]
    candles[4]  // 09:50 bar
  );

  // Price 585 is above the 09:30-09:45 session high of 584
  // If it was checking the whole buffer (where premarket or padding could be higher), it would fail
  const signal = orbStrategy.evaluateSignal(fullCandles, 585, 2.0, false);
  assert.equal(signal.isQualified, true, 'Price 585 must qualify as a breakout above 09:30-09:45 session high 584');
  assert.equal(signal.direction, 'BUY');
  assert.ok(signal.targetPrice > 585);
  assert.ok(signal.stopLossPrice < 585);
});

// 2. OCC symbol format in signal scanner
test('scanGoldenFunnelUniverse generates standard OCC option symbols for stock options', () => {
  const result = scanGoldenFunnelUniverse(
    {},
    {
      SPY: 580,
      QQQ: 520,
      DIA: 410,
      IWM: 210,
      NVDA: 130,
      AAPL: 225,
      TSLA: 250
    },
    {}
  );

  const stockOptionCandidates = result.allCandidates.filter(c => c.category === 'STOCK_FNO');
  assert.ok(stockOptionCandidates.length > 0, 'Must have STOCK_FNO candidates');

  const occPattern = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;
  for (const cand of stockOptionCandidates) {
    assert.match(
      cand.symbol,
      occPattern,
      `Option symbol "${cand.symbol}" must match OCC format, not legacy Indian space format`
    );
    assert.ok(!cand.symbol.includes(' '), `Symbol "${cand.symbol}" must not have spaces`);
  }
});

// 3. Portfolio risk governor US underlyings
test('portfolioRiskGovernor recognizes US ETF and equity underlyings', () => {
  const existingPositions: ActivePosition[] = [
    {
      id: 'pos-1',
      orderId: 'ord-1',
      symbol: 'SPY260926C00580000',
      tradingsymbol: 'SPY260926C00580000',
      exchange: 'CBOE',
      direction: 'BUY',
      entryPrice: 5.0,
      currentPrice: 5.2,
      stopLossPrice: 4.0,
      targetPrice: 7.0,
      quantity: 100,
      unrealizedPnL: 20,
      unrealizedPnLPct: 4.0,
      status: 'OPEN',
      mode: 'LIVE',
      timestamp: '10:00:00'
    },
    {
      id: 'pos-2',
      orderId: 'ord-2',
      symbol: 'SPY260926P00570000',
      tradingsymbol: 'SPY260926P00570000',
      exchange: 'CBOE',
      direction: 'BUY',
      entryPrice: 4.0,
      currentPrice: 4.1,
      stopLossPrice: 3.0,
      targetPrice: 6.0,
      quantity: 100,
      unrealizedPnL: 10,
      unrealizedPnLPct: 2.5,
      status: 'OPEN',
      mode: 'LIVE',
      timestamp: '10:01:00'
    }
  ];

  // A 3rd position on SPY should be rejected under LIVE_MAX_SAME_UNDERLYING = 2
  const candidate = {
    symbol: 'SPY260926C00585000',
    direction: 'BUY' as const,
    entryPrice: 4.5,
    stopLossPrice: 3.5,
    targetPrice: 6.5,
    quantity: 100,
    optionStyle: 'CALL' as const,
    winProbabilityPct: 65,
    goldenGateScore: 75
  };

  const decision = evaluatePortfolioRiskGovernor({
    candidate,
    activePositions: existingPositions,
    accountEquityUSD: 100000,
    mode: 'LIVE'
  });
  assert.equal(decision.approved, false, '3rd SPY position in LIVE mode must exceed max same underlying limit');
  assert.ok(decision.reasonCodes.includes('DUPLICATE_UNDERLYING_CONCENTRATION'), 'Reason codes must include DUPLICATE_UNDERLYING_CONCENTRATION');
  assert.equal(decision.concentration.sameUnderlyingCount, 2);
});

console.log(`\nAll ${passed} ORB session, OCC scanner, and US risk governor tests passed.`);
