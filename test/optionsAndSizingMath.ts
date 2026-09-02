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

  // 1. SENSEX_FNO & Contract Parsing
  const sensexParsed = parseContractSymbol('SENSEX 81000 CE');
  assert(sensexParsed.isSensex === true, 'parseContractSymbol correctly identifies SENSEX underlying');
  assert(sensexParsed.optionType === 'CE', 'parseContractSymbol correctly extracts CE option type');

  const sensexMetric = evaluateContractQuantMetrics('SENSEX 81000 CE', 150, { lastPrice: 150, changePct: 1.2 });
  assert(sensexMetric.category === 'SENSEX_FNO', 'SENSEX option is strictly classified as SENSEX_FNO (not generic equity)');

  // 2. Lot Size Registry Alignment
  const niftyCfg = UNDERLYING_CONFIGS['NIFTY'];
  const bankNiftyCfg = UNDERLYING_CONFIGS['BANKNIFTY'];
  const finNiftyCfg = UNDERLYING_CONFIGS['FINNIFTY'];
  const sensexCfg = UNDERLYING_CONFIGS['SENSEX'];
  const midcpCfg = UNDERLYING_CONFIGS['MIDCPNIFTY'];
  assert(niftyCfg?.lotSize === 65, 'NIFTY option lot size is verified at 65 (NSE revised format)');
  assert(bankNiftyCfg?.lotSize === 15, 'BANKNIFTY option lot size is verified at 15');
  assert(finNiftyCfg?.lotSize === 40, 'FINNIFTY option lot size is verified at 40');
  assert(sensexCfg?.lotSize === 10, 'SENSEX option lot size is verified at 10');
  assert(midcpCfg?.lotSize === 50, 'MIDCPNIFTY option lot size is verified at 50');

  // Equity intraday lot size
  const allEquitiesLotOne = TOP_LIQUID_EQUITIES.every(e => e.lotSize === 1);
  assert(allEquitiesLotOne, 'All top liquid equity stock contracts have intraday lotSize = 1');

  // 3. Expiry and DTE calculations
  const testExpiry = getNearestWeeklyExpiry('NIFTY');
  assert(typeof testExpiry.dte === 'number' && testExpiry.dte >= 0, 'getNearestWeeklyExpiry returns numeric DTE >= 0');
  assert(Boolean(testExpiry.expiryDateStr && testExpiry.displayStr), 'getNearestWeeklyExpiry populates standard expiry strings');

  // 4. Black-Scholes Greeks Consistency & Delta bounds
  const bsAtmCall = calculateBlackScholes({
    spot: 24800,
    strike: 24800,
    timeToExpiryYears: 7 / 365.25,
    riskFreeRate: 0.065,
    iv: 0.14,
    isCall: true
  });
  assert(bsAtmCall.delta >= 0.45 && bsAtmCall.delta <= 0.60, 'ATM Call Delta is mathematically bounded in [0.45, 0.60]');
  assert(bsAtmCall.gamma > 0, 'Option Gamma is strictly positive');
  assert(bsAtmCall.thetaPerDay < 0, 'Long Option Theta is strictly negative (time decay cost)');

  const bsAtmPut = calculateBlackScholes({
    spot: 24800,
    strike: 24800,
    timeToExpiryYears: 7 / 365.25,
    riskFreeRate: 0.065,
    iv: 0.14,
    isCall: false
  });
  assert(bsAtmPut.delta <= -0.40 && bsAtmPut.delta >= -0.60, 'ATM Put Delta is mathematically bounded in [-0.60, -0.40]');

  // 5. Strict Risk Sizing Tests (0.20% Sizing Tier & Stepdown)
  const sizing = calculateRiskBasedQuantity(
    100000, // accountEquity
    100,    // entryPrice
    90,     // stopLossPrice (₹10 distance)
    65,     // lotSize
    0.20,   // 0.20% risk
    15000,  // maxPremium
    0.5     // drawdown < 1.0%
  );
  assert(sizing.riskBudgetINR === 200, '0.20% validation tier allocates exactly ₹200 risk on ₹100,000 capital');
  assert(sizing.lotCount >= 0, 'Allocated lots calculated mathematically');

  const stepdownSizing = calculateRiskBasedQuantity(
    100000,
    100,
    90,
    65,
    0.20,
    15000,
    1.2 // Drawdown >= 1.0%
  );
  assert(stepdownSizing.isDrawdownStepdownApplied === true, 'Drawdown >= 1.0% activates risk stepdown (50% cut)');
  assert(stepdownSizing.riskBudgetINR === 100, 'Stepdown cuts per-trade risk in half to ₹100');

  // 6. Smart Strike Selection & Microstructure Engine
  const optimalContractVerdict = evaluateSmartContractSelection({
    symbol: 'NIFTY 24800 CE',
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
    symbol: 'NIFTY 24800 CE',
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
    symbol: 'NIFTY 26000 CE',
    underlyingSpot: 24800,
    strike: 26000,
    optionType: 'CE',
    ltp: 12,
    bestBid: 11.95,
    bestAsk: 12.05,
    daysToExpiry: 3
  });
  assert(otmStrikeVerdict.verdict === 'REJECTED_LOW_DELTA', 'Far OTM contract (Delta < 0.45) is rejected to prevent low-delta decay');

  // 7. Statutory Indian F&O Cost Engine
  const costCalc = calculateIndianFnoTransactionCosts(120, 150, 65, 'OPTION', 'NSE');
  assert(costCalc.brokerageINR === 40, 'Zerodha standard round-trip brokerage is ₹40 (₹20 buy + ₹20 sell)');
  assert(costCalc.sttINR > 0, 'Sell-side STT is strictly positive for option exercise/trade');
  assert(costCalc.gstINR > 0, 'GST on brokerage & turnover is calculated');
  assert(costCalc.totalCostINR > 40, 'Total roundtrip statutory costs include all SEBI & exchange turnover fees');
  assert(costCalc.sttINR === 14.63, '2026 option STT uses 0.15% of sell-side premium turnover');
  assert(costCalc.exchangeFeeINR === 6.24, 'NSE option transaction charge uses current 0.03553% premium-turnover rate');
  const bseOptionCosts = calculateIndianFnoTransactionCosts(120, 150, 10, 'OPTION', 'BSE');
  assert(bseOptionCosts.exchangeFeeINR === 0.88, 'BSE option transaction charge uses its exchange-specific rate');
  const smallEquityCosts = calculateIndianFnoTransactionCosts(100, 101, 10, 'EQUITY_INTRADAY', 'NSE');
  assert(smallEquityCosts.brokerageINR === 0.6, 'Small intraday equity brokerage uses 0.03% per side instead of a false flat ₹40');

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
