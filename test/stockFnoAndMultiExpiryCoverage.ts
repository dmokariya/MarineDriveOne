import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDynamicOptionLadder, TOP_LIQUID_EQUITIES, getDynamicTradeableContracts } from '../src/data/contracts';
import { parseContractSymbol } from '../src/utils/quant/symbolParser';
import { evaluateContractQuantMetrics } from '../src/utils/quant/contractEvaluator';
import { buildLiveRibbonItems } from '../src/utils/liveMarketPresentation';
import { scanGoldenFunnelUniverse } from '../src/utils/quant/signalScanner';

test('Stock F&O: generates symmetric CE and PE option ladders for liquid equities with STOCK_FNO classification', () => {
  const relianceLadder = generateDynamicOptionLadder('RELIANCE', 3000);
  assert.ok(relianceLadder.length >= 6, 'Should generate at least 6 strikes for RELIANCE ladder');

  const peContracts = relianceLadder.filter(c => c.symbol.endsWith('PE'));
  const ceContracts = relianceLadder.filter(c => c.symbol.endsWith('CE'));
  assert.ok(peContracts.length > 0, 'Should generate PE contracts');
  assert.ok(ceContracts.length > 0, 'Should generate CE contracts');
  assert.equal(peContracts.length, ceContracts.length, 'PE and CE contracts should be symmetric');

  // Verify STOCK_FNO category and lot sizes
  for (const c of relianceLadder) {
    assert.equal(c.category, 'STOCK_FNO', `Contract ${c.symbol} should have STOCK_FNO category`);
    assert.equal(c.lotSize, 250, 'RELIANCE contract lot size should be 250');
    assert.equal(c.exchange, 'NFO', 'Stock option contracts should trade on NFO');
  }
});

test('Symbol Parser: extracts underlying, strike, and option type from Stock F&O contracts', () => {
  const parsedRelPE = parseContractSymbol('RELIANCE 2980 PE');
  assert.equal(parsedRelPE.underlying, 'RELIANCE');
  assert.equal(parsedRelPE.strike, 2980);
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
    'RELIANCE 3000 PE',
    45.0,
    {
      lastPrice: 45.0,
      changePct: -1.2,
      depth: {
        buy: [{ price: 44.9, quantity: 500, orders: 2 }],
        sell: [{ price: 45.1, quantity: 500, orders: 2 }]
      }
    },
    { RELIANCE: 2980 },
    []
  );

  assert.equal(evaluated.category, 'STOCK_FNO');
  assert.equal(evaluated.underlyingSymbol, 'RELIANCE');
  assert.equal(evaluated.optionStyle, 'PUT');
  assert.ok(typeof evaluated.executableEntryPrice === 'number' && evaluated.executableEntryPrice > 0);
  assert.ok(evaluated.greeks && typeof evaluated.greeks.delta === 'number');
});

test('Multi-Expiry Ribbon: filters near-week vs monthly vs all option strikes accurately', () => {
  const spot = 24600;
  const now = Date.now();
  const mockQuotes = {
    'NIFTY 24600 CE': {
      tradingsymbol: 'NIFTY 24600 CE',
      lastPrice: 120,
      strike: 24600,
      instrumentType: 'CE',
      underlying: 'NIFTY',
      expiry: '2026-09-04',
      source: 'ZERODHA_KITE_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 119.9, quantity: 150 }], sell: [{ price: 120.1, quantity: 150 }] }
    },
    'NIFTY 24600 PE': {
      tradingsymbol: 'NIFTY 24600 PE',
      lastPrice: 115,
      strike: 24600,
      instrumentType: 'PE',
      underlying: 'NIFTY',
      expiry: '2026-09-04',
      source: 'ZERODHA_KITE_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 114.9, quantity: 150 }], sell: [{ price: 115.1, quantity: 150 }] }
    },
    'NIFTY 24600 CE MONTHLY': {
      tradingsymbol: 'NIFTY 24600 CE MONTHLY',
      lastPrice: 280,
      strike: 24600,
      instrumentType: 'CE',
      underlying: 'NIFTY',
      expiry: '2026-09-25',
      source: 'ZERODHA_KITE_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 279.5, quantity: 150 }], sell: [{ price: 280.5, quantity: 150 }] }
    },
    'NIFTY 24600 PE MONTHLY': {
      tradingsymbol: 'NIFTY 24600 PE MONTHLY',
      lastPrice: 260,
      strike: 24600,
      instrumentType: 'PE',
      underlying: 'NIFTY',
      expiry: '2026-09-25',
      source: 'ZERODHA_KITE_LIVE',
      timestampMs: now - 100,
      depth: { buy: [{ price: 259.5, quantity: 150 }], sell: [{ price: 260.5, quantity: 150 }] }
    }
  };

  const nearWeekItems = buildLiveRibbonItems('NIFTY', spot, mockQuotes, [], 'NEAR_WEEK', now);
  assert.equal(nearWeekItems.length, 2);
  assert.ok(nearWeekItems.every(item => !item.sym.includes('MONTHLY')));

  const monthlyItems = buildLiveRibbonItems('NIFTY', spot, mockQuotes, [], 'MONTHLY', now);
  assert.equal(monthlyItems.length, 2);
  assert.ok(monthlyItems.every(item => item.sym.includes('MONTHLY')));

  const allItems = buildLiveRibbonItems('NIFTY', spot, mockQuotes, [], 'ALL', now);
  assert.equal(allItems.length, 4);
});

test('Signal Scanner: candidate pool includes both CE and PE options for liquid equities with STOCK_FNO category', () => {
  const result = scanGoldenFunnelUniverse(
    {},
    {
      NIFTY: 24600,
      BANKNIFTY: 52000,
      FINNIFTY: 23500,
      SENSEX: 81000,
      RELIANCE: 2980,
      HDFCBANK: 1660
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
    NIFTY: 24600,
    BANKNIFTY: 52000,
    FINNIFTY: 23500,
    SENSEX: 81000,
    RELIANCE: 2980,
    HDFCBANK: 1660,
    ICICIBANK: 1210,
    INFY: 1870,
    TCS: 4250,
    SBIN: 815,
    TATAMOTORS: 1020,
    BAJFINANCE: 6950
  });

  const stockFnoContracts = allContracts.filter(c => c.category === 'STOCK_FNO');
  assert.ok(stockFnoContracts.length >= 40, `Expected at least 40 stock F&O contracts, found ${stockFnoContracts.length}`);

  const hasReliancePE = stockFnoContracts.some(c => c.symbol.startsWith('RELIANCE') && c.symbol.endsWith('PE'));
  const hasRelianceCE = stockFnoContracts.some(c => c.symbol.startsWith('RELIANCE') && c.symbol.endsWith('CE'));
  assert.ok(hasReliancePE, 'Catalog should contain RELIANCE PE contract');
  assert.ok(hasRelianceCE, 'Catalog should contain RELIANCE CE contract');
});
