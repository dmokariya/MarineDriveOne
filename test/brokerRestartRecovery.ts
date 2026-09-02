import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reconstructPositionsFromBrokerSnapshot,
  type BrokerPositionItem
} from '../src/utils/brokerRestartRecovery';
import type { ActivePosition } from '../src/types';

test('reconstructs state cleanly when local live positions match broker snapshot', () => {
  const localPositions: ActivePosition[] = [
    {
      id: 'LOCAL_1',
      orderId: 'ORD_LOCAL_1',
      symbol: 'NIFTY26AUG24800CE',
      tradingsymbol: 'NIFTY26AUG24800CE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 65,
      entryPrice: 150,
      currentPrice: 150,
      unrealizedPnL: 0,
      unrealizedPnLPct: 0,
      timestamp: '10:00:00',
      status: 'OPEN',
      mode: 'LIVE',
      isPaper: false,
      stopLossPrice: 135,
      autoTrailingStopEnabled: true
    }
  ];

  const brokerPositions: BrokerPositionItem[] = [
    {
      tradingsymbol: 'NIFTY26AUG24800CE',
      exchange: 'NFO',
      product: 'NRML',
      quantity: 65,
      average_price: 150,
      last_price: 160,
      pnl: 650
    }
  ];

  const result = reconstructPositionsFromBrokerSnapshot(localPositions, brokerPositions);
  assert.equal(result.tradingPermitted, true);
  assert.equal(result.discrepancies.length, 0);
  assert.equal(result.positions.length, 1);
  assert.equal(result.positions[0].currentPrice, 160);
  assert.equal(result.positions[0].unrealizedPnL, 650);
  assert.equal(result.positions[0].stopLossPrice, 135);
  assert.equal(result.positions[0].autoTrailingStopEnabled, true);
});

test('handles cold startup with unmanaged broker positions safely', () => {
  const localPositions: ActivePosition[] = []; // Cold state (e.g. fresh browser session)
  const brokerPositions: BrokerPositionItem[] = [
    {
      tradingsymbol: 'BANKNIFTY26AUG51200PE',
      exchange: 'NFO',
      product: 'NRML',
      quantity: 15,
      average_price: 250,
      last_price: 260,
      pnl: 150
    }
  ];

  const result = reconstructPositionsFromBrokerSnapshot(localPositions, brokerPositions);
  // Unmanaged broker positions flag an orphan discrepancy to block automatic live entries until reconciled
  assert.equal(result.tradingPermitted, false);
  assert.equal(result.discrepancies[0].type, 'ORPHAN_BROKER_POSITION');

  // Imported position must have auto stops disabled to avoid rogue exits
  const imported = result.positions[0];
  assert.equal(imported.symbol, 'BANKNIFTY26AUG51200PE');
  assert.equal(imported.autoTimeStopEnabled, false);
  assert.equal(imported.autoTrailingStopEnabled, false);
  assert.equal(imported.expectedTimeHorizon, 'Broker-synced position (entry time and risk controls unverified)');
});

test('detects phantom local positions when local state thinks position is open but broker is closed', () => {
  const localPositions: ActivePosition[] = [
    {
      id: 'LOCAL_PHANTOM',
      orderId: 'ORD_PHANTOM',
      symbol: 'FINNIFTY26AUG23500CE',
      tradingsymbol: 'FINNIFTY26AUG23500CE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 40,
      entryPrice: 100,
      currentPrice: 100,
      unrealizedPnL: 0,
      unrealizedPnLPct: 0,
      timestamp: '10:00:00',
      status: 'OPEN',
      mode: 'LIVE',
      isPaper: false
    }
  ];

  const brokerPositions: BrokerPositionItem[] = []; // No open positions on broker

  const result = reconstructPositionsFromBrokerSnapshot(localPositions, brokerPositions);
  assert.equal(result.tradingPermitted, false);
  assert.equal(result.discrepancies.length, 1);
  assert.equal(result.discrepancies[0].type, 'PHANTOM_LOCAL_POSITION');
});

test('detects quantity mismatch between local live state and broker truth', () => {
  const localPositions: ActivePosition[] = [
    {
      id: 'LOCAL_MISMATCH',
      orderId: 'ORD_MISMATCH',
      symbol: 'NIFTY26AUG24800CE',
      tradingsymbol: 'NIFTY26AUG24800CE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 65,
      entryPrice: 150,
      currentPrice: 150,
      unrealizedPnL: 0,
      unrealizedPnLPct: 0,
      timestamp: '10:00:00',
      status: 'OPEN',
      mode: 'LIVE',
      isPaper: false
    }
  ];

  const brokerPositions: BrokerPositionItem[] = [
    {
      tradingsymbol: 'NIFTY26AUG24800CE',
      exchange: 'NFO',
      product: 'NRML',
      quantity: 130, // Broker shows 2 lots, local thought 1 lot
      average_price: 150,
      last_price: 155,
      pnl: 650
    }
  ];

  const result = reconstructPositionsFromBrokerSnapshot(localPositions, brokerPositions);
  assert.equal(result.tradingPermitted, false);
  assert.equal(result.discrepancies.length, 1);
  assert.equal(result.discrepancies[0].type, 'QUANTITY_MISMATCH');
  assert.match(result.discrepancies[0].details, /Quantity mismatch|does not match/i);
});

test('preserves shadow and closed positions across restart without alteration', () => {
  const localPositions: ActivePosition[] = [
    {
      id: 'SHADOW_POS_1',
      orderId: 'ORD_SHADOW_1',
      symbol: 'BANKNIFTY26AUG51000CE',
      tradingsymbol: 'BANKNIFTY26AUG51000CE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 15,
      entryPrice: 300,
      currentPrice: 320,
      unrealizedPnL: 300,
      unrealizedPnLPct: 6.67,
      timestamp: '09:45:00',
      status: 'OPEN',
      mode: 'SHADOW',
      isPaper: true,
      stopLossPrice: 270,
      autoTrailingStopEnabled: true
    },
    {
      id: 'CLOSED_POS_1',
      orderId: 'ORD_CLOSED_1',
      symbol: 'FINNIFTY26AUG23400PE',
      tradingsymbol: 'FINNIFTY26AUG23400PE',
      exchange: 'NFO',
      direction: 'BUY',
      quantity: 40,
      entryPrice: 80,
      currentPrice: 100,
      unrealizedPnL: 800,
      unrealizedPnLPct: 25.0,
      timestamp: '09:30:00',
      status: 'CLOSED',
      mode: 'LIVE',
      isPaper: false
    }
  ];

  const brokerPositions: BrokerPositionItem[] = []; // No live open positions on broker

  const result = reconstructPositionsFromBrokerSnapshot(localPositions, brokerPositions);
  assert.equal(result.tradingPermitted, true);
  assert.equal(result.discrepancies.length, 0);
  assert.equal(result.positions.length, 2);

  const shadowPos = result.positions.find((p) => p.id === 'SHADOW_POS_1');
  assert.ok(shadowPos);
  assert.equal(shadowPos.mode, 'SHADOW');
  assert.equal(shadowPos.autoTrailingStopEnabled, true);

  const closedPos = result.positions.find((p) => p.id === 'CLOSED_POS_1');
  assert.ok(closedPos);
  assert.equal(closedPos.status, 'CLOSED');
});

test('reconciliation cleanly permits trading once discrepancies are resolved', () => {
  // Discrepancy initially: orphan broker position
  const coldStartup = reconstructPositionsFromBrokerSnapshot([], [
    {
      tradingsymbol: 'NIFTY26AUG24900CE',
      exchange: 'NFO',
      product: 'NRML',
      quantity: 65,
      average_price: 120,
      last_price: 125,
      pnl: 325
    }
  ]);
  assert.equal(coldStartup.tradingPermitted, false);

  // Now adopt the reconstructed position into local state and reconcile again
  const nextReconcile = reconstructPositionsFromBrokerSnapshot(coldStartup.positions, [
    {
      tradingsymbol: 'NIFTY26AUG24900CE',
      exchange: 'NFO',
      product: 'NRML',
      quantity: 65,
      average_price: 120,
      last_price: 125,
      pnl: 325
    }
  ]);

  assert.equal(nextReconcile.tradingPermitted, true);
  assert.equal(nextReconcile.discrepancies.length, 0);
  assert.equal(nextReconcile.positions.length, 1);
});

