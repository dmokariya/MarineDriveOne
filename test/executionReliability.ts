import assert from 'node:assert/strict';
import { evaluateExecutionQuoteEligibility, type ExecutionQuoteInput } from '../src/utils/executionEligibility';
import { normalizeBrokerOrderStatus, resolveZerodhaEntryRequest } from '../src/utils/zerodhaOrderNormalization';

const NOW = 2_000_000;
const baseQuote: ExecutionQuoteInput = {
  lastPrice: 100.5,
  source: 'ZERODHA_KITE_LIVE',
  instrumentToken: 12345,
  lotSize: 25,
  timestampMs: NOW - 500,
  volume: 10_000,
  oi: 50_000,
  depth: {
    buy: [{ price: 100, quantity: 100, orders: 4 }],
    sell: [{ price: 101, quantity: 100, orders: 5 }]
  }
};

let passed = 0;
function test(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log(`PASS ${name}`);
}

function evaluate(quote: ExecutionQuoteInput | undefined, direction: 'BUY' | 'SELL' = 'BUY', requireOpenInterest = true) {
  return evaluateExecutionQuoteEligibility({ quote, direction, quantity: 25, requireOpenInterest, nowMs: NOW });
}

test('missing quote cannot create an executable order', () => {
  const result = evaluate(undefined);
  assert.equal(result.approved, false);
  assert.equal(result.verificationStatus, 'UNVERIFIED_NO_TRADE');
  assert.equal(result.fillPrice, 0);
});

test('missing two-sided depth fails closed', () => {
  const result = evaluate({ ...baseQuote, depth: undefined });
  assert.equal(result.approved, false);
  assert.match(result.reason, /depth/i);
});

test('zero volume fails closed', () => {
  const result = evaluate({ ...baseQuote, volume: 0 });
  assert.equal(result.approved, false);
  assert.match(result.reason, /volume/i);
});

test('missing volume fails closed', () => {
  const result = evaluate({ ...baseQuote, volume: undefined });
  assert.equal(result.approved, false);
  assert.match(result.reason, /volume/i);
});

test('zero option open interest fails closed', () => {
  const result = evaluate({ ...baseQuote, oi: 0 });
  assert.equal(result.approved, false);
  assert.match(result.reason, /open interest/i);
});

test('missing option open interest fails closed', () => {
  const result = evaluate({ ...baseQuote, oi: undefined });
  assert.equal(result.approved, false);
  assert.match(result.reason, /open interest/i);
});

test('unverified quote source fails closed', () => {
  const result = evaluate({ ...baseQuote, source: 'SHADOW_SIMULATED' });
  assert.equal(result.approved, false);
  assert.match(result.reason, /source/i);
});

test('stale quote fails closed', () => {
  const result = evaluate({ ...baseQuote, timestampMs: NOW - 10_001 });
  assert.equal(result.approved, false);
  assert.match(result.reason, /stale/i);
});

test('insufficient executable-side depth fails closed', () => {
  const result = evaluate({
    ...baseQuote,
    depth: { ...baseQuote.depth, sell: [{ price: 101, quantity: 24, orders: 1 }] }
  });
  assert.equal(result.approved, false);
  assert.match(result.reason, /executable depth/i);
});

test('verified BUY uses the real best ask', () => {
  const result = evaluate(baseQuote, 'BUY');
  assert.equal(result.approved, true);
  assert.equal(result.verificationStatus, 'VERIFIED_REAL_DEPTH');
  assert.equal(result.fillPrice, 101);
});

test('verified SELL uses the real best bid', () => {
  const result = evaluate(baseQuote, 'SELL');
  assert.equal(result.approved, true);
  assert.equal(result.fillPrice, 100);
});

test('cash equity may use verified volume and depth without OI', () => {
  const result = evaluate({ ...baseQuote, oi: undefined }, 'BUY', false);
  assert.equal(result.approved, true);
  assert.equal(result.fillPrice, 101);
});

// Dual Combo & Partial Fill Handling Tests
import { evaluateDualShadowExecution, evaluateDualLiveExecution } from '../src/utils/dualOrderHandler';

test('dual shadow combo: first leg failure stops second leg and produces no partial fill', () => {
  const outcome = evaluateDualShadowExecution(false, false, 'NIFTY24800CE', 'NIFTY24800PE');
  assert.equal(outcome.success, false);
  assert.equal(outcome.comboStatus, 'FIRST_LEG_REJECTED');
  assert.equal(outcome.isPartial, false);
  assert.match(outcome.userMessage, /stopped: call leg .* was not executed/i);
});

test('dual shadow combo: second leg failure produces partial-combo warning and flags unpaired leg', () => {
  const outcome = evaluateDualShadowExecution(true, false, 'NIFTY24800CE', 'NIFTY24800PE');
  assert.equal(outcome.success, false);
  assert.equal(outcome.comboStatus, 'PARTIAL_SECOND_LEG_FAILED');
  assert.equal(outcome.isPartial, true);
  assert.equal(outcome.unpairedLeg, 'CALL');
  assert.equal(outcome.unpairedSymbol, 'NIFTY24800CE');
  assert.match(outcome.userMessage, /PARTIAL SHADOW COMBO/i);
});

test('dual shadow combo: both legs succeed produces complete execution outcome', () => {
  const outcome = evaluateDualShadowExecution(true, true, 'NIFTY24800CE', 'NIFTY24800PE');
  assert.equal(outcome.success, true);
  assert.equal(outcome.comboStatus, 'COMPLETE');
  assert.equal(outcome.isPartial, false);
  assert.match(outcome.userMessage, /acknowledged/i);
});

test('dual live combo: first leg rejection aborts second leg to prevent naked risk', () => {
  const outcome = evaluateDualLiveExecution(
    { success: false, message: 'Margin insufficient' },
    { success: false },
    'NIFTY24800CE',
    'NIFTY24800PE'
  );
  assert.equal(outcome.success, false);
  assert.equal(outcome.comboStatus, 'FIRST_LEG_REJECTED');
  assert.equal(outcome.isPartial, false);
  assert.match(outcome.userMessage, /withheld/i);
});

test('dual live combo: second leg rejection raises partial live combo warning with broker ID', () => {
  const outcome = evaluateDualLiveExecution(
    { success: true, orderId: 'ORD-12345' },
    { success: false, message: 'RMS: Blocked strike' },
    'NIFTY24800CE',
    'NIFTY24800PE'
  );
  assert.equal(outcome.success, false);
  assert.equal(outcome.comboStatus, 'PARTIAL_SECOND_LEG_FAILED');
  assert.equal(outcome.isPartial, true);
  assert.equal(outcome.unpairedLeg, 'CALL');
  assert.match(outcome.userMessage, /PARTIAL LIVE COMBO WARNING/i);
  assert.match(outcome.userMessage, /ORD-12345/i);
});

// Broker Reconciliation Verification Tests
import { reconcileBrokerState } from '../src/utils/brokerReconciliation';

test('broker reconciliation: perfectly matching state passes cleanly and permits trading', () => {
  const local = [{ symbol: 'NIFTY24800CE', quantity: 65, brokerOrderId: 'ORD-1' }];
  const broker = [{
    tradingsymbol: 'NIFTY24800CE',
    exchange: 'NFO',
    quantity: 65,
    buy_quantity: 65,
    sell_quantity: 0,
    average_price: 150.25,
    pnl: 200,
    product: 'MIS'
  }];
  const rep = reconcileBrokerState(local, broker, [], 150000);
  assert.equal(rep.isReconciliationClean, true);
  assert.equal(rep.tradingAllowed, true);
  assert.equal(rep.discrepancies.length, 0);
});

test('broker reconciliation: orphan broker position disables trading for safety', () => {
  const local: any[] = [];
  const broker = [{
    tradingsymbol: 'BANKNIFTY51200PE',
    exchange: 'NFO',
    quantity: 15,
    buy_quantity: 15,
    sell_quantity: 0,
    average_price: 280.0,
    pnl: 0,
    product: 'MIS'
  }];
  const rep = reconcileBrokerState(local, broker, [], 100000);
  assert.equal(rep.isReconciliationClean, false);
  assert.equal(rep.tradingAllowed, false);
  assert.equal(rep.discrepancies[0].type, 'ORPHAN_BROKER_POSITION');
});

test('broker reconciliation: phantom local position disables trading for safety', () => {
  const local = [{ symbol: 'NIFTY24800CE', quantity: 65, brokerOrderId: 'ORD-1' }];
  const broker: any[] = [];
  const rep = reconcileBrokerState(local, broker, [], 100000);
  assert.equal(rep.isReconciliationClean, false);
  assert.equal(rep.tradingAllowed, false);
  assert.equal(rep.discrepancies[0].type, 'PHANTOM_LOCAL_POSITION');
});

test('Zerodha entry normalization preserves lot multiples and exchange routing', () => {
  const request = resolveZerodhaEntryRequest({
    id: 'normalization-test', symbol: 'BANKNIFTY 52000 CE', direction: 'BUY', entryPrice: 100,
    zerodhaPayload: { quantity: 16 }
  } as any);
  assert.equal(request.lotSize, 15);
  assert.equal(request.quantity, 15);
  assert.equal(request.exchange, 'NFO');
  assert.equal(request.orderType, 'LIMIT');
  assert.equal(request.product, 'NRML');
});

test('broker status normalization handles nested Kite payloads and explicit fallbacks', () => {
  assert.deepEqual(
    normalizeBrokerOrderStatus({ order: { status: 'complete', filled_quantity: 15, average_price: 123.45, status_message: 'ok' } }, 15, 120),
    { status: 'COMPLETE', filledQuantity: 15, averagePrice: 123.45, statusMessage: 'ok' }
  );
  assert.deepEqual(
    normalizeBrokerOrderStatus({}, 65, 100, 'OPEN'),
    { status: 'OPEN', filledQuantity: 65, averagePrice: 100, statusMessage: '' }
  );
});

console.log(`Execution reliability: ${passed} tests passed, 0 failed, 0 skipped.`);
