import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateClientOrderTag,
  reconcileAmbiguousOrderTimeout,
  type BrokerOrderRecord
} from '../src/utils/brokerOrderTimeoutRecovery';

test('generates Zerodha-compliant alphanumeric tags under 20 characters', () => {
  const tag = generateClientOrderTag('GG', 1724890000000);
  assert.ok(tag.startsWith('GG_'));
  assert.ok(tag.length <= 20);
  assert.match(tag, /^[A-Z0-9_]+$/);
});

test('resolves ambiguous timeout to existing order by exact client tag match', () => {
  const submittedAt = Date.now();
  const tag = generateClientOrderTag('GG', submittedAt);
  const brokerOrders: BrokerOrderRecord[] = [
    {
      orderId: '2408280001',
      tag,
      tradingsymbol: 'NIFTY26AUG24800CE',
      transactionType: 'BUY',
      quantity: 65,
      status: 'COMPLETE',
      orderTimestamp: submittedAt + 200
    }
  ];

  const result = reconcileAmbiguousOrderTimeout({
    clientTag: tag,
    tradingsymbol: 'NIFTY26AUG24800CE',
    transactionType: 'BUY',
    quantity: 65,
    submittedAtMs: submittedAt,
    brokerOrders
  });

  assert.equal(result.outcome, 'MATCHED_EXISTING_ORDER');
  assert.equal(result.shouldRetryOrder, false);
  assert.equal(result.matchedOrder?.orderId, '2408280001');
  assert.equal(result.matchedOrder?.status, 'COMPLETE');
  assert.match(result.reason, /Duplicate placement blocked/);
});

test('resolves ambiguous timeout to existing order by correlation matching when tag is stripped by broker', () => {
  const submittedAt = Date.now();
  const brokerOrders: BrokerOrderRecord[] = [
    {
      orderId: '2408280002',
      tag: '',
      tradingsymbol: 'BANKNIFTY26AUG51200PE',
      transactionType: 'BUY',
      quantity: 15,
      status: 'OPEN',
      orderTimestamp: submittedAt + 500
    }
  ];

  const result = reconcileAmbiguousOrderTimeout({
    clientTag: 'GG_TAG_NOT_IN_BROKER',
    tradingsymbol: 'BANKNIFTY26AUG51200PE',
    transactionType: 'BUY',
    quantity: 15,
    submittedAtMs: submittedAt,
    brokerOrders
  });

  assert.equal(result.outcome, 'MATCHED_EXISTING_ORDER');
  assert.equal(result.shouldRetryOrder, false);
  assert.equal(result.matchedOrder?.orderId, '2408280002');
  assert.equal(result.matchedOrder?.status, 'OPEN');
});

test('fails closed when no matching order is found on the broker book', () => {
  const submittedAt = Date.now();
  const result = reconcileAmbiguousOrderTimeout({
    clientTag: 'GG_LOST_123',
    tradingsymbol: 'SENSEX26AUG80000CE',
    transactionType: 'BUY',
    quantity: 10,
    submittedAtMs: submittedAt,
    brokerOrders: []
  });

  assert.equal(result.outcome, 'NO_MATCH_FOUND');
  assert.equal(result.shouldRetryOrder, false);
  assert.match(result.reason, /Safe fail-closed/);
});
