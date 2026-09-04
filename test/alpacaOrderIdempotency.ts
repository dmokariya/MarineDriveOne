import assert from 'node:assert/strict';
import test from 'node:test';
import { AlpacaServerAdapter } from '../server/adapters/alpacaAdapter.js';

test('Issue4: deriveExecutionAttemptId is stable for same logical order', () => {
  const a = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market' });
  const b = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market' });
  assert.equal(a, b);
});

test('Issue4: genuinely new order gets different id', () => {
  const a = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market' });
  const b = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 20, type: 'market' });
  assert.notEqual(a, b);
});

test('Issue4: different symbol produces different id', () => {
  const a = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market' });
  const b = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'TSLA', side: 'buy', qty: 10, type: 'market' });
  assert.notEqual(a, b);
});

test('Issue4: id is within Alpaca 48-char limit', () => {
  const id = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'limit', limitPrice: 150.5 });
  assert.ok(id.length <= 48);
  assert.ok(id.length > 0);
});

test('Issue4: generateClientOrderId is unique', () => {
  const a = AlpacaServerAdapter.generateClientOrderId();
  const b = AlpacaServerAdapter.generateClientOrderId();
  assert.notEqual(a, b);
});

test('Issue4: retry within same attemptKey reuses id, different attemptKey differs', () => {
  const a = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market', attemptKey: 'attempt-1' });
  const b = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market', attemptKey: 'attempt-1' });
  const c = AlpacaServerAdapter.deriveExecutionAttemptId({ symbol: 'AAPL', side: 'buy', qty: 10, type: 'market', attemptKey: 'attempt-2' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});
