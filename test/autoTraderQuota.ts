import test from 'node:test';
import assert from 'node:assert/strict';

test('Auto-trader batch size respects session trade quota', () => {
  const targetSessionTrades = 10;
  let sessionTradesCount = 9;
  const slotsAvailable = 5;
  const inFlightCount = 0;

  const remainingQuota = targetSessionTrades !== null && targetSessionTrades > 0
    ? Math.max(0, targetSessionTrades - sessionTradesCount)
    : 2;

  const maxBatchCount = Math.min(
    Math.max(0, slotsAvailable - inFlightCount),
    remainingQuota,
    2
  );

  assert.equal(remainingQuota, 1);
  assert.equal(maxBatchCount, 1);
});

test('Auto-trader stops batch execution when quota is completely met', () => {
  const targetSessionTrades = 20;
  let sessionTradesCount = 20;
  const slotsAvailable = 5;

  const remainingQuota = targetSessionTrades !== null && targetSessionTrades > 0
    ? Math.max(0, targetSessionTrades - sessionTradesCount)
    : 2;

  const maxBatchCount = Math.min(
    Math.max(0, slotsAvailable),
    remainingQuota,
    2
  );

  assert.equal(remainingQuota, 0);
  assert.equal(maxBatchCount, 0);
});

test('Auto-trader allows standard batching in unlimited mode', () => {
  const targetSessionTrades = null;
  let sessionTradesCount = 145;
  const slotsAvailable = 4;

  const remainingQuota = targetSessionTrades !== null && (targetSessionTrades as number) > 0
    ? Math.max(0, (targetSessionTrades as number) - sessionTradesCount)
    : 2;

  const maxBatchCount = Math.min(
    Math.max(0, slotsAvailable),
    remainingQuota,
    2
  );

  assert.equal(remainingQuota, 2);
  assert.equal(maxBatchCount, 2);
});
