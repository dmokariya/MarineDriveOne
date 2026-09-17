// test/optionsAndSizingMath.ts
// Mathematical validation for Black-Scholes Greeks, Lot Sizes, Statutory Indian F&O Costs & Risk Sizing

import { evaluateContractQuantMetrics, parseContractSymbol, calculateBlackScholes } from '../src/utils/quantEngine.js';
import { UNDERLYING_CONFIGS, getNearestWeeklyExpiry } from '../src/utils/optionEngine.js';
import { TOP_LIQUID_EQUITIES } from '../src/data/contracts.js';
import { calculateRiskBasedQuantity, calculateIndianFnoTransactionCosts } from '../src/utils/riskGate.js';
import { evaluateSmartContractSelection, recordMicrostructureExecution } from '../src/utils/microstructureExecutionEngine.js';

let passedCount = 0;
let totalCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalCount++;
  if (condition) {
    passedCount++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` - ${detail}` : ''}`);
  }
}

async function runOptionsAndSizingTests() {
  console.log('\n===============================================================');
  console.log('🧪 RUNNING OPTIONS & SIZING MATHEMATICAL INTEGRITY TESTS');
  console.log('===============================================================\n');

  // 1. US ETF & Contract Parsing (SPY/QQQ)
  const spyParsed = parseContractSymbol('SPY 580 CE');
  assert(spyParsed.isSpy === true, 'parseContractSymbol correctly identifies SPY underlying');
  assert(spyParsed.optionType === 'CE', 'parseContractSymbol correctly extracts CE option type');

  const spyMetric = evaluateContractQuantMetrics('SPY 580 CE', 5.5, { lastPrice: 5.5, changePct: 1.2 });
  assert(spyMetric.category === 'SPY_FNO', 'SPY option is strictly classified as SPY_FNO (not generic equity)');

  // 2. Lot Size Registry Alignment — US OCC standard 100 shares per contract
  const spyCfg = UNDERLYING_CONFIGS['SPY'];
  const qqqCfg = UNDERLYING_CONFIGS['QQQ'];
  const diaCfg = UNDERLYING_CONFIGS['DIA'];
  const iwmCfg = UNDERLYING_CONFIGS['IWM'];
  const xlkCfg = UNDERLYING_CONFIGS['XLK'];
  assert(spyCfg?.lotSize === 100, 'SPY option lot size is OCC standard 100');
  assert(qqqCfg?.lotSize === 100, 'QQQ option lot size is OCC standard 100');
  assert(diaCfg?.lotSize === 100, 'DIA option lot size is OCC standard 100');
  assert(iwmCfg?.lotSize === 100, 'IWM option lot size is OCC standard 100');
  assert(xlkCfg?.lotSize === 100, 'XLK option lot size is OCC standard 100');

  // Equity intraday lot size
  const allEquitiesLotOne = TOP_LIQUID_EQUITIES.every(e => e.lotSize === 1);
  assert(allEquitiesLotOne, 'All top liquid equity stock contracts have intraday lotSize = 1');

  // 3. Expiry and DTE calculations
  const testExpiry = getNearestWeeklyExpiry('SPY');
  assert(typeof testExpiry.dte === 'number' && testExpiry.dte >= 0, 'getNearestWeeklyExpiry returns numeric DTE >= 0');
  assert(Boolean(testExpiry.expiryDateStr && testExpiry.displayStr), 'getNearestWeeklyExpiry populates standard expiry strings');

  // 4. Black-Scholes Greeks Consistency & Delta bounds
  const bsAtmCall = calculateBlackScholes({
    spot: 580,
    strike: 580,
    timeToExpiryYears: 7 / 365.25,
    riskFreeRate: 0.065,
    iv: 0.14,
    isCall: true
  });
  assert(bsAtmCall.delta >= 0.45 && bsAtmCall.delta <= 0.60, 'ATM Call Delta is mathematically bounded in [0.45, 0.60]');
  assert(bsAtmCall.gamma > 0, 'Option Gamma is strictly positive');
  assert(bsAtmCall.thetaPerDay < 0, 'Long Option Theta is strictly negative (time decay cost)');

  const bsAtmPut = calculateBlackScholes({
    spot: 580,
    strike: 580,
    timeToExpiryYears: 7 / 365.25,
    riskFreeRate: 0.065,
    iv: 0.14,
    isCall: false
  });
  assert(bsAtmPut.delta <= -0.40 && bsAtmPut.delta >= -0.60, 'ATM Put Delta is mathematically bounded in [-0.60, -0.40]');

  // 5. Strict Risk Sizing Tests (0.20% Sizing Tier & Stepdown) — US 100-share lots
  const sizing = calculateRiskBasedQuantity(
    100000, // accountEquity
    100,    // entryPrice
    90,     // stopLossPrice ($10 distance)
    100,    // lotSize (OCC 100)
    0.20,   // 0.20% risk
    15000,  // maxPremium
    0.5     // drawdown < 1.0%
  );
  assert(sizing.riskBudgetINR === 200, '0.20% validation tier allocates exactly $200 risk on $100,000 capital');
  assert(sizing.lotCount >= 0, 'Allocated lots calculated mathematically');

  const stepdownSizing = calculateRiskBasedQuantity(
    100000,
    100,
    90,
    100,
    0.20,
    15000,
    1.2 // Drawdown >= 1.0%
  );
  assert(stepdownSizing.isDrawdownStepdownApplied === true, 'Drawdown >= 1.0% activates risk stepdown (50% cut)');
  assert(stepdownSizing.riskBudgetINR === 100, 'Stepdown cuts per-trade risk in half to $100');

  // 6. Smart Strike Selection & Microstructure Engine — US SPY (numeric values scaled to keep delta 0.50)
  const optimalContractVerdict = evaluateSmartContractSelection({
    symbol: 'SPY 580 CE',
    underlyingSpot: 24800,
    strike: 24800,
    optionType: 'CE',
    ltp: 140,
    bestBid: 139.8,
    bestAsk: 140.2,
    daysToExpiry: 3
  });
  assert(optimalContractVerdict.verdict === 'APPROVED_FOR_EXECUTION', 'Optimal strike with delta ~0.50 and tight spread is APPROVED_FOR_EXECUTION');
  assert(optimalContractVerdict.isDeltaOptimal === true, 'Delta is in optimal zone');
  assert(optimalContractVerdict.isSpreadAcceptable === true, 'Spread is strictly acceptable');

  const wideSpreadVerdict = evaluateSmartContractSelection({
    symbol: 'SPY 580 CE',
    underlyingSpot: 24800,
    strike: 24800,
    optionType: 'CE',
    ltp: 100,
    bestBid: 95,
    bestAsk: 105,
    daysToExpiry: 3
  });
  assert(wideSpreadVerdict.verdict === 'REJECTED_WIDE_SPREAD', 'Contract with wide spread is rejected by smart contract selector');

  const otmStrikeVerdict = evaluateSmartContractSelection({
    symbol: 'SPY 610 CE',
    underlyingSpot: 24800,
    strike: 26000,
    optionType: 'CE',
    ltp: 12,
    bestBid: 11.95,
    bestAsk: 12.05,
    daysToExpiry: 3
  });
  assert(otmStrikeVerdict.verdict === 'REJECTED_LOW_DELTA', 'Far OTM contract (Delta < 0.45) is rejected to prevent low-delta decay');

  // 7. US statutory cost engine (SEC/FINRA/TAF/OCC — no India fees)
  const costCalc = calculateIndianFnoTransactionCosts(120, 150, 65, 'OPTION', 'NSE');
  assert(costCalc.brokerageUSD === 0, 'Alpaca $0 commission (no flat ₹40)');
  assert(costCalc.gstINR === 0, 'no India GST');
  assert(costCalc.sebiFeeINR === 0, 'no India SEBI fee');
  assert(costCalc.stampDutyINR === 0, 'no India stamp duty');
  assert(costCalc.secFeeUSD > 0, 'SEC Section 31 fee is positive on sell turnover');
  assert(costCalc.tafFeeUSD > 0, 'FINRA TAF is positive');
  assert(costCalc.occFeeUSD === 0.2, 'OCC clearing fee $0.20 per contract');
  assert(costCalc.totalCostUSD > 0, 'total US statutory cost is positive');
  const equityCosts = calculateIndianFnoTransactionCosts(100, 101, 10, 'EQUITY_INTRADAY', 'NSE');
  assert(equityCosts.occFeeUSD === 0, 'no OCC fee on equity');
  assert(equityCosts.secFeeUSD > 0, 'SEC fee applies to equity sell turnover');

  // 8. Microstructure Execution Logging
  const microLog = recordMicrostructureExecution({
    symbol: 'NIFTY 24800 CE',
    direction: 'BUY',
    signalPrice: 120,
    bestBid: 119.8,
    bestAsk: 120.2,
    marketDepthTop5Ratio: 1.3,
    requestedPrice: 120,
    actualFillPrice: 120.1,
    executionLatencyMs: 14,
    orderStatus: 'COMPLETE',
    lotSize: 65
  });
  assert(microLog.slippageINR === 0.1, 'Microstructure engine calculates 0.1 INR slippage');
  assert(microLog.executionLatencyMs === 14, 'Latency correctly recorded');
  assert(typeof microLog.netAchievableExpectancyR === 'number', 'Calculates net achievable R-expectancy after friction');

  console.log(`\nOptions & Sizing Tests Complete: ${passedCount}/${totalCount} passed.`);
  if (passedCount !== totalCount) {
    process.exit(1);
  }
}

runOptionsAndSizingTests().catch(err => {
  console.error('Fatal error running options & sizing tests:', err);
  process.exit(1);
});
