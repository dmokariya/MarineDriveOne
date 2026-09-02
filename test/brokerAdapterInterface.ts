import test from 'node:test';
import assert from 'node:assert/strict';
import { ZerodhaBrokerAdapter } from '../src/adapters/zerodhaAdapter.js';
import { CanonicalOrderRequest } from '../src/adapters/brokerAdapter.js';

test('Broker Adapter: Zerodha adapter handles session lifecycle and order normalization', async () => {
  const adapter = new ZerodhaBrokerAdapter();
  assert.equal(adapter.brokerName, 'ZERODHA_KITE');
  assert.equal(adapter.isConnected, false);

  // Rejects empty session
  const failSession = await adapter.initSession({ apiKey: '', accessToken: '' });
  assert.equal(failSession.success, false);
  assert.equal(adapter.isConnected, false);

  // Connects with valid credentials
  const validSession = await adapter.initSession({
    apiKey: 'test_api_key',
    accessToken: 'test_access_token',
    userId: 'DM_ZERODHA'
  });
  assert.equal(validSession.success, true);
  assert.equal(adapter.isConnected, true);
  assert.equal(validSession.userId, 'DM_ZERODHA');

  // Place order
  const orderReq: CanonicalOrderRequest = {
    symbol: 'NFO:NIFTY26AUG24800CE',
    tradingsymbol: 'NIFTY26AUG24800CE',
    exchange: 'NFO',
    transactionType: 'BUY',
    quantity: 65,
    orderType: 'MARKET',
    product: 'NRML',
    tag: 'GG_ADAPTER_TEST'
  };

  const orderResult = await adapter.placeOrder(orderReq);
  assert.equal(orderResult.status, 'OPEN');
  assert.match(orderResult.orderId, /KITE_/);
  assert.equal(orderResult.rawBrokerResponse.tradingsymbol, 'NIFTY26AUG24800CE');

  // Terminate session
  await adapter.terminateSession();
  assert.equal(adapter.isConnected, false);
});

test('Broker Adapter: Adapts raw Kite position payload to CanonicalPosition cleanly', () => {
  const rawKitePos = {
    tradingsymbol: 'BANKNIFTY26AUG51000CE',
    exchange: 'NFO',
    product: 'NRML',
    quantity: 15,
    buy_quantity: 30,
    sell_quantity: 15,
    average_price: 320.5,
    pnl: 750,
    realised: 200
  };

  const canonicalPos = ZerodhaBrokerAdapter.adaptKitePosition(rawKitePos);
  assert.equal(canonicalPos.symbol, 'NFO:BANKNIFTY26AUG51000CE');
  assert.equal(canonicalPos.tradingsymbol, 'BANKNIFTY26AUG51000CE');
  assert.equal(canonicalPos.exchange, 'NFO');
  assert.equal(canonicalPos.quantity, 15);
  assert.equal(canonicalPos.averagePrice, 320.5);
  assert.equal(canonicalPos.unrealizedPnL, 750);
  assert.equal(canonicalPos.realizedPnL, 200);
});

test('Broker Adapter: Adapts raw Kite order payload to CanonicalOrderResult cleanly', () => {
  const rawKiteOrder = {
    order_id: '24083100001234',
    tradingsymbol: 'MARUTI26AUG12400CE',
    exchange: 'NFO',
    status: 'COMPLETE',
    average_price: 185.25,
    filled_quantity: 50,
    status_message: 'Executed on exchange'
  };

  const canonicalOrder = ZerodhaBrokerAdapter.adaptKiteOrder(rawKiteOrder);
  assert.equal(canonicalOrder.orderId, '24083100001234');
  assert.equal(canonicalOrder.symbol, 'NFO:MARUTI26AUG12400CE');
  assert.equal(canonicalOrder.status, 'COMPLETE');
  assert.equal(canonicalOrder.averagePrice, 185.25);
  assert.equal(canonicalOrder.filledQuantity, 50);
});
