// test/brokerReconciliationAndSafety.ts
// Automated Tests for Broker Reconciliation, Circuit Breakers, Execution Price Estimations & Server Kill Switch

import { resolveZerodhaInstrument } from '../server/instrumentMaster.js';
import { initRiskStore, setServerKillSwitch, recordTradeResult, getRiskState, updateRiskParameters } from '../server/riskStore.js';
import { estimateExecutionPrice } from '../src/utils/executionModel.js';
import { reconcileBrokerState } from '../src/utils/brokerReconciliation.js';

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

async function runBrokerReconciliationTests() {
  console.log('\n===============================================================');
  console.log('🧪 RUNNING BROKER RECONCILIATION & RISK CIRCUIT BREAKER TESTS');
  console.log('===============================================================\n');

  // 1. Unknown Malformed Symbol Resolution
  const invalidInstrument = resolveZerodhaInstrument('NON_EXISTENT_FAKE_TICKER_99999');
  assert(invalidInstrument === null, 'Unknown symbol returns null (NO inferred fallback contract)');

  // 2. Server Kill Switch Engagement
  initRiskStore();
  updateRiskParameters({ dailyRealizedPnlUSD: 0, consecutiveLossCount: 0 });
  const killState = setServerKillSwitch(true, 'Test emergency stop');
  assert(killState.isServerKillSwitchActive === true, 'Server Kill Switch successfully engages');

  const killCheck = getRiskState();
  assert(killCheck.isServerKillSwitchActive === true, 'Persistent risk store holds Kill Switch active state');

  // Disengage Kill Switch for next tests
  setServerKillSwitch(false, 'Reset for testing');

  // 3. Consecutive Losses Circuit Breaker
  recordTradeResult(-500);
  recordTradeResult(-600);
  const thirdLoss = recordTradeResult(-700);
  assert(thirdLoss.consecutiveLossCount === 3, 'Consecutive loss counter accurately tracks 3 consecutive losses');

  // 4. Daily Loss Limit Breached
  // Account equity is 100,000, 2% limit is -2,000. Add another loss to exceed -2,000
  recordTradeResult(-500);
  const stateAfterLosses = getRiskState();
  const maxDailyLossAllowed = -(stateAfterLosses.accountEquity * (stateAfterLosses.dailyLossLimitPct / 100));
  assert(stateAfterLosses.dailyRealizedPnlUSD <= maxDailyLossAllowed, 'Authoritative daily loss limit breach accurately recorded');

  // 5. Execution Model & Institutional Slippage
  const liquidExecution = estimateExecutionPrice(
    'BUY',
    150,
    {
      buy: [{ price: 149.9, quantity: 2000, orders: 15 }],
      sell: [{ price: 150.05, quantity: 2500, orders: 18 }]
    },
    65, // 1 lot
    0.50
  );
  assert(liquidExecution.verdict === 'EXECUTE_ORDER', 'Liquid order with narrow spread approves execution');
  assert(liquidExecution.spreadPct <= 0.5, 'Spread is tightly bounded');

  const wideSpreadExecution = estimateExecutionPrice(
    'BUY',
    20,
    {
      buy: [{ price: 18, quantity: 100, orders: 1 }],
      sell: [{ price: 22, quantity: 200, orders: 1 }]
    },
    100,
    0.50
  );
  assert(wideSpreadExecution.verdict === 'REJECT_WIDE_SPREAD', 'Wide bid/ask spread (>1.5%) triggers REJECT_WIDE_SPREAD');
  assert(wideSpreadExecution.circuitBreakerTripped === true, 'Circuit breaker trips for wide spread');

  // 6. Zerodha State Reconciliation
  const cleanReconcile = reconcileBrokerState(
    [{ symbol: 'NIFTY 24500 CE', quantity: 65 }],
    [{ tradingsymbol: 'NIFTY 24500 CE', exchange: 'NFO', quantity: 65, buy_quantity: 65, sell_quantity: 0, average_price: 150, pnl: 200, product: 'NRML' }],
    []
  );
  assert(cleanReconcile.isReconciliationClean === true, 'Matching broker & local positions yields clean report');
  assert(cleanReconcile.tradingAllowed === true, 'Trading is allowed when state is clean');

  const orphanReconcile = reconcileBrokerState(
    [], // Local tracks nothing
    [{ tradingsymbol: 'BANKNIFTY 52000 PE', exchange: 'NFO', quantity: 15, buy_quantity: 15, sell_quantity: 0, average_price: 280, pnl: -100, product: 'NRML' }], // Broker has open position
    []
  );
  assert(orphanReconcile.isReconciliationClean === false, 'Orphan broker position detected as discrepancy');
  assert(orphanReconcile.tradingAllowed === false, 'Trading is strictly blocked (tradingAllowed = false) upon discrepancy');
  assert(orphanReconcile.discrepancies[0].type === 'ORPHAN_BROKER_POSITION', 'Discrepancy typed as ORPHAN_BROKER_POSITION');

  const unconfirmedFillReconcile = reconcileBrokerState(
    [{ symbol: 'NIFTY 24500 CE', quantity: 50 }],
    [{ tradingsymbol: 'NIFTY 24500 CE', exchange: 'NFO', quantity: 50, buy_quantity: 50, sell_quantity: 0, average_price: 0, pnl: 0, product: 'NRML' }],
    []
  );
  assert(unconfirmedFillReconcile.unconfirmedFillsCount > 0, 'Zero average price is flagged as Unconfirmed Broker Fill (no guessing allowed)');
  assert(unconfirmedFillReconcile.tradingAllowed === false, 'Unconfirmed fill halts trading until broker fill price is verified');

  console.log(`\nBroker Reconciliation Tests Complete: ${passedCount}/${totalCount} passed.`);
  if (passedCount !== totalCount) {
    process.exit(1);
  }
}

runBrokerReconciliationTests().catch(err => {
  console.error('Fatal error running broker reconciliation tests:', err);
  process.exit(1);
});
