import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planEmergencyStopExecution,
  isExecutionPermittedUnderKillSwitch
} from '../src/utils/killSwitchExecutionDrill';
import type { ActivePosition, TradeOrder } from '../src/types';

test('plans full emergency stop across pending orders and open positions', () => {
  const pendingOrders: TradeOrder[] = [
    {
      id: 'ORD_PENDING_1',
      symbol: 'NIFTY26AUG24800CE',
      side: 'BUY',
      type: 'LIMIT',
      quantity: 65,
      price: 120,
      status: 'PENDING',
      timestamp: '10:00:00',
      latencyMs: 120,
      origin: 'AUTO',
      strategyVersion: 'v1.0',
      verificationStatus: 'BROKER_CONFIRMED',
      mode: 'LIVE'
    },
    {
      id: 'ORD_PENDING_2',
      symbol: 'BANKNIFTY26AUG51200PE',
      side: 'BUY',
      type: 'LIMIT',
      quantity: 15,
      price: 200,
      status: 'PENDING',
      timestamp: '10:01:00',
      latencyMs: 140,
      origin: 'AUTO',
      strategyVersion: 'v1.0',
      verificationStatus: 'BROKER_CONFIRMED',
      mode: 'LIVE'
    },
    {
      id: 'ORD_FILLED_3',
      symbol: 'NIFTY26AUG24800CE',
      side: 'BUY',
      type: 'LIMIT',
      quantity: 65,
      price: 125,
      status: 'FILLED',
      timestamp: '09:30:00',
      latencyMs: 110,
      origin: 'AUTO',
      strategyVersion: 'v1.0',
      verificationStatus: 'BROKER_CONFIRMED',
      mode: 'LIVE'
    }
  ];

  const openPositions: ActivePosition[] = [
    {
      id: 'POS_1',
      orderId: 'ORD_POS_1',
      symbol: 'NIFTY26AUG24800CE',
      tradingsymbol: 'NIFTY26AUG24800CE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 65,
      entryPrice: 125,
      currentPrice: 130,
      unrealizedPnL: 325,
      unrealizedPnLPct: 4,
      timestamp: '09:30:00',
      status: 'OPEN',
      mode: 'LIVE',
      isPaper: false
    },
    {
      id: 'POS_2',
      orderId: 'ORD_POS_2',
      symbol: 'FINNIFTY26AUG23500PE',
      tradingsymbol: 'FINNIFTY26AUG23500PE',
      exchange: 'NFO',
      direction: 'SELL',
      quantity: 40,
      entryPrice: 80,
      currentPrice: 75,
      unrealizedPnL: 200,
      unrealizedPnLPct: 6.25,
      timestamp: '09:45:00',
      status: 'OPEN',
      mode: 'SHADOW',
      isPaper: true
    }
  ];

  const plan = planEmergencyStopExecution({ openPositions, pendingOrders });

  assert.equal(plan.autoTraderHalted, true);
  assert.equal(plan.killSwitchEngaged, true);
  assert.deepEqual(plan.cancelledOrderIds, ['ORD_PENDING_1', 'ORD_PENDING_2']);
  assert.equal(plan.squareOffOrders.length, 2);

  // Check square-off for POS_1 (BUY -> SELL MARKET)
  const sq1 = plan.squareOffOrders.find((s) => s.positionId === 'POS_1')!;
  assert.equal(sq1.direction, 'SELL');
  assert.equal(sq1.quantity, 65);
  assert.equal(sq1.orderType, 'MARKET');
  assert.equal(sq1.mode, 'LIVE');

  // Check square-off for POS_2 (SELL -> BUY MARKET)
  const sq2 = plan.squareOffOrders.find((s) => s.positionId === 'POS_2')!;
  assert.equal(sq2.direction, 'BUY');
  assert.equal(sq2.quantity, 40);
  assert.equal(sq2.orderType, 'MARKET');
  assert.equal(sq2.mode, 'SHADOW');
});

test('blocks new candidate execution when kill switch is engaged', () => {
  const blocked = isExecutionPermittedUnderKillSwitch(true);
  assert.equal(blocked.permitted, false);
  assert.match(blocked.reason || '', /kill-switch is engaged/i);

  const allowed = isExecutionPermittedUnderKillSwitch(false);
  assert.equal(allowed.permitted, true);
});
