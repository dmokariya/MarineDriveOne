import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDynamicOptionLadder, TOP_LIQUID_EQUITIES, getDynamicTradeableContracts } from '../src/data/contracts';
import { parseContractSymbol } from '../src/utils/quant/symbolParser';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator';
import { buildLiveRibbonItems } from '../src/utils/liveMarketPresentation';
import { scanGoldenFunnelUniverse } from '../src/utils/quant/signalScanner';

test('Stock F&O: generates symmetric CE and PE option ladders for liquid equities with STOCK_FNO classification', () => {
  const relianceLadder = generateDynamicOptionLadder('AAPL', 220);
  assert.ok(relianceLadder.length >= 6, 'Should generate at least 6 strikes for AAPL ladder');

  const peContracts = relianceLadder.filter(c => /P\d{8}$/.test(c.symbol));
  const ceContracts = relianceLadder.filter(c => /C\d{8}$/.test(c.symbol));
  assert.ok(peContracts.length > 0, 'Should generate PE contracts');
  assert.ok(ceContracts.length > 0, 'Should generate CE contracts');
  assert.equal(peContracts.length, ceContracts.length, 'PE and CE contracts should be symmetric');

  // Verify STOCK_FNO category and lot sizes
  for (const c of relianceLadder) {
    assert.equal(c.category, 'STOCK_FNO', `Contract ${c.symbol} should have STOCK_FNO category`);
    assert.equal(c.lotSize, 100, 'AAPL contract lot size should be 100 (OCC)');
    assert.equal(c.exchange, 'CBOE', 'Stock option contracts should trade on CBOE');
  }
});

test('Symbol Parser: extracts underlying, strike, and option type from Stock F&O contracts', () => {
  const parsedRelPE = parseContractSymbol('AAPL 220 PE');
  assert.equal(parsedRelPE.underlying, 'AAPL');
  assert.equal(parsedRelPE.strike, 220);
  assert.equal(parsedRelPE.optionType, 'PE');
  assert.equal(parsedRelPE.isOption, true);

  const parsedHdfcCE = parseContractSymbol('HDFCBANK 1700 CE');
  assert.equal(parsedHdfcCE.underlying, 'HDFCBANK');
  assert.equal(parsedHdfcCE.strike, 1700);
  assert.equal(parsedHdfcCE.optionType, 'CE');
  assert.equal(parsedHdfcCE.isOption, true);

  const parsedTcsPE = parseContractSymbol('TCS 4250 PE');
  assert.equal(parsedTcsPE.underlying, 'TCS');
  assert.equal(parsedTcsPE.strike, 4250);
  assert.equal(parsedTcsPE.optionType, 'PE');
  assert.equal(parsedTcsPE.isOption, true);
});

test('Contract Evaluator: classifies stock options as STOCK_FNO and applies option pricing dynamics', () => {
  const evaluated = evaluateContractQuantMetrics(
    'AAPL 220 PE',
    6.5,
    {
      lastPrice: 6.5,
      changePct: -1.2,
      depth: {
        buy: [{ price: 6.4, quantity: 500, orders: 2 }],
        sell: [{ price: 6.6, quantity: 500, orders: 2 }]
      }
    },
    { AAPL: 220 },
    []
  );

  assert.equal(evaluated.category, 'STOCK_FNO');
  assert.equal(evaluated.underlyingSymbol, 'AAPL');
  assert.equal(evaluated.optionStyle, 'PUT');
  assert.ok(typeof evaluated.executableEntryPrice === 'number' && evaluated.executableEntryPrice > 0);
  assert.ok(evaluated.greeks && typeof evaluated.greeks.delta === 'number');
});

test('Multi-Expiry Ribbon: filters near-week vs monthly vs all option strikes accurately', () => {
  const spot = 580;
  // Deterministic reference instant BEFORE the mocked near-week expiry (2026-09-18)
  // so the ribbon's "expired contract" filter never time-bombs this test.
  const now = Date.parse('2026-09-10T18:00:00Z');
  const mockQuotes = {
    'SPY 580 CE': {
      tradingsymbol: 'SPY 580 CE',
      lastPrice: 120,
      strike: 580,
      instrumentType: 'CE',
      underlying: 'SPY',
      expiry: '2026-09-18',
      source: 'ALPACA_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 119.9, quantity: 150 }], sell: [{ price: 120.1, quantity: 150 }] }
    },
    'SPY 580 PE': {
      tradingsymbol: 'SPY 580 PE',
      lastPrice: 115,
      strike: 580,
      instrumentType: 'PE',
      underlying: 'SPY',
      expiry: '2026-09-18',
      source: 'ALPACA_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 114.9, quantity: 150 }], sell: [{ price: 115.1, quantity: 150 }] }
    },
    'SPY 580 CE MONTHLY': {
      tradingsymbol: 'SPY 580 CE MONTHLY',
      lastPrice: 280,
      strike: 580,
      instrumentType: 'CE',
      underlying: 'SPY',
      expiry: '2026-10-16',
      source: 'ALPACA_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 279.5, quantity: 150 }], sell: [{ price: 280.5, quantity: 150 }] }
    },
    'SPY 580 PE MONTHLY': {
      tradingsymbol: 'SPY 580 PE MONTHLY',
      lastPrice: 260,
      strike: 580,
      instrumentType: 'PE',
      underlying: 'SPY',
      expiry: '2026-10-16',
      source: 'ALPACA_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 259.5, quantity: 150 }], sell: [{ price: 260.5, quantity: 150 }] }
    }
  };

  const nearWeekItems = buildLiveRibbonItems('SPY', spot, mockQuotes, [], 'NEAR_WEEK', now);
  assert.equal(nearWeekItems.length, 2);
  assert.ok(nearWeekItems.every(item => !item.sym.includes('MONTHLY')));

  const monthlyItems = buildLiveRibbonItems('SPY', spot, mockQuotes, [], 'MONTHLY', now);
  assert.equal(monthlyItems.length, 2);
  assert.ok(monthlyItems.every(item => item.sym.includes('MONTHLY')));

  const allItems = buildLiveRibbonItems('SPY', spot, mockQuotes, [], 'ALL', now);
  assert.equal(allItems.length, 4);
});

test('Signal Scanner: candidate pool includes both CE and PE options for liquid equities with STOCK_FNO category', () => {
  const result = scanGoldenFunnelUniverse(
    {},
    {
      SPY: 580,
      QQQ: 520,
      DIA: 410,
      IWM: 210,
      AAPL: 220,
      TSLA: 250
    },
    {}
  );

  assert.ok(result.allCandidates.length > 0);
  const stockOptionCandidates = result.allCandidates.filter(c => c.category === 'STOCK_FNO');
  assert.ok(stockOptionCandidates.length > 0, 'Should evaluate STOCK_FNO candidates');

  const stockPEs = stockOptionCandidates.filter(c => c.selectedOptionType === 'PE');
  const stockCEs = stockOptionCandidates.filter(c => c.selectedOptionType === 'CE');
  assert.ok(stockPEs.length > 0, 'Stock option candidates should include PEs');
  assert.ok(stockCEs.length > 0, 'Stock option candidates should include CEs');
});

test('Master Catalog: includes generated stock option contracts alongside index and equity contracts', () => {
  const allContracts = getDynamicTradeableContracts({
    SPY: 580,
    QQQ: 520,
    DIA: 410,
    IWM: 210,
    AAPL: 220,
    TSLA: 250,
    NVDA: 130,
    MSFT: 430,
    AMZN: 190,
    META: 520,
    GOOGL: 175,
    NFLX: 690
  });

  const stockFnoContracts = allContracts.filter(c => c.category === 'STOCK_FNO');
  assert.ok(stockFnoContracts.length >= 40, `Expected at least 40 stock F&O contracts, found ${stockFnoContracts.length}`);

  const hasReliancePE = stockFnoContracts.some(c => c.symbol.startsWith('AAPL') && /P\d{8}$/.test(c.symbol));
  const hasRelianceCE = stockFnoContracts.some(c => c.symbol.startsWith('AAPL') && /C\d{8}$/.test(c.symbol));
  assert.ok(hasReliancePE, 'Catalog should contain AAPL PE contract');
  assert.ok(hasRelianceCE, 'Catalog should contain AAPL CE contract');
});
