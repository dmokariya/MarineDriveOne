import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareShadowPositionEntry } from '../src/utils/shadowExecutionPreparation.js';

// Equity SHADOW sizing: the signal carries lot=1, so the old logic opened a SINGLE
// share. It now sizes by a bounded target notional (~$1000) so equity evidence is
// comparable to options. Options are unchanged (canonical shares = contracts × 100).

function quote(price: number, lotSize: number, token: string) {
  return {
    source: 'ALPACA_LIVE', instrumentToken: token, lotSize, timestampMs: Date.now(),
    lastPrice: price, volume: 100000, oi: 500, changePct: 1, isLtpAvailable: true, exchange: 'NASDAQ',
    depth: { buy: [{ price: +(price - 0.05).toFixed(2), quantity: 5000 }], sell: [{ price: +(price + 0.05).toFixed(2), quantity: 5000 }] }
  };
}

test('equity SHADOW sizes by bounded notional, not 1 share', () => {
  const sig = {
    id: 'EQ', symbol: 'AAPL', direction: 'BUY', optionStyle: 'EQUITY',
    stopLossPrice: 95, targetPrice: 110,
    zerodhaPayload: { tradingsymbol: 'AAPL', exchange: 'NASDAQ', quantity: 1, price: 100 }
  } as any;
  const prep = prepareShadowPositionEntry(sig, quote(100, 1, 'AAPL'), Date.now());
  assert.equal(prep.quantity, 10, '~$1000 notional / $100 = 10 shares (was 1)');

  // A high-priced stock floors to a small share count but never below 1.
  const prep2 = prepareShadowPositionEntry({ ...sig, symbol: 'COST' } as any, quote(947, 1, 'COST'), Date.now());
  assert.ok(prep2.quantity >= 1 && prep2.quantity <= 2, 'never opens a fractional/zero position');
});

test('option SHADOW sizing is unchanged (canonical shares = contracts × 100)', () => {
  const occ = 'AAPL260116C00150000';
  const sig = {
    id: 'OPT', symbol: occ, direction: 'BUY', optionStyle: 'CALL',
    stopLossPrice: 4.5, targetPrice: 6,
    zerodhaPayload: { tradingsymbol: occ, exchange: 'CBOE', quantity: 100, price: 5 }
  } as any;
  const prep = prepareShadowPositionEntry(sig, quote(5, 100, occ), Date.now());
  assert.equal(prep.quantity, 100, 'one contract = 100 canonical shares');
});

console.log('✓ Equity SHADOW notional sizing verified.');
