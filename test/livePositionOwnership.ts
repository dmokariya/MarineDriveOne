import test from 'node:test';
import assert from 'node:assert/strict';

// Shared-broker-account safety: a LIVE position may only be treated as this
// app's own book when our own OPENING order proves lineage. Anything else
// (another app on the same Alpaca account, a manual trade) is EXTERNAL and
// display-only — the desk must never exit or clear it.

const {
  classifyBrokerOwnership,
  isExternalBrokerPosition,
  isManagedBrokerPosition,
  isMarineDriveClientOrderId
} = await import('../src/utils/positionBook.js');

const opt = (symbol: string) => ({ symbol, id: `pos-${symbol}`, direction: 'BUY' as const, quantity: 100 });

test('our own opening order proves ownership', () => {
  const [p] = classifyBrokerOwnership(
    [opt('SPY261204C00790000')],
    [{ symbol: 'SPY261204C00790000', client_order_id: 'md-9b7a0cceb67f65ad', position_intent: 'sell_to_open' }],
    []
  );
  assert.equal(p.ownership, 'MD');
  assert.equal(isExternalBrokerPosition(p), false);
});

test('another app on the shared account is classified EXTERNAL (Butterfly OptionFlow id)', () => {
  const [p] = classifyBrokerOwnership(
    [opt('IWM261204P00282000')],
    [{ symbol: 'IWM261204P00282000', client_order_id: 'OptionFlow:3f0a0b8bb1f4', position_intent: 'buy_to_open' }],
    []
  );
  assert.equal(p.ownership, 'EXTERNAL');
  assert.equal(isExternalBrokerPosition(p), true, 'foreign positions must never be exit-able');
});

test('no lineage at all is EXTERNAL (fail closed, never assume ownership)', () => {
  const [p] = classifyBrokerOwnership([opt('DIA261204C00542000')], [], []);
  assert.equal(p.ownership, 'EXTERNAL');
  assert.equal(isExternalBrokerPosition(p), true);
  assert.equal(isManagedBrokerPosition(p), false);
});

test('missing ownership is treated as EXTERNAL by every guard', () => {
  const p = { symbol: 'SPY' };
  assert.equal(isExternalBrokerPosition(p), true);
  assert.equal(isManagedBrokerPosition(p), false);
});

test('an md- MLEG parent proves ownership for its leg symbols', () => {
  const [p] = classifyBrokerOwnership(
    [opt('SPY261204P00730000')],
    [{
      client_order_id: 'md-mleg-parent-1',
      position_intent: 'sell_to_open',
      legs: [{ symbol: 'SPY261204P00730000' }, { symbol: 'SPY261204P00700000' }]
    }],
    []
  );
  assert.equal(p.ownership, 'MD');
});

test('ownership is sticky once proven, so a bounded order window cannot demote it', () => {
  const previous = [{ symbol: 'SPY261204P00700000', ownership: 'MD' as const }];
  const [p] = classifyBrokerOwnership([opt('SPY261204P00700000')], [], previous);
  assert.equal(p.ownership, 'MD');
});

test('an md- EXIT order is not entry lineage', () => {
  const [p] = classifyBrokerOwnership(
    [opt('SPY261204C00820000')],
    [{ symbol: 'SPY261204C00820000', client_order_id: 'md-a5deaa2bde57e050', position_intent: 'sell_to_close' }],
    []
  );
  assert.equal(p.ownership, 'EXTERNAL');
});

test('legacy md- order without an explicit intent is accepted as lineage', () => {
  const [p] = classifyBrokerOwnership([opt('AAPL')], [{ symbol: 'AAPL', client_order_id: 'md-legacy0001' }], []);
  assert.equal(p.ownership, 'MD');
});

test('classification does not mutate the broker position objects', () => {
  const original = opt('AAPL');
  classifyBrokerOwnership([original], [], []);
  assert.equal('ownership' in original, false);
});

test('client order id detection is prefix-based and case-insensitive', () => {
  assert.equal(isMarineDriveClientOrderId('md-abc'), true);
  assert.equal(isMarineDriveClientOrderId('MD-abc'), true);
  assert.equal(isMarineDriveClientOrderId('OptionFlow:abc'), false);
  assert.equal(isMarineDriveClientOrderId(null), false);
  assert.equal(isMarineDriveClientOrderId('amd-abc'), false);
});

console.log('LIVE position ownership assertions passed.');
