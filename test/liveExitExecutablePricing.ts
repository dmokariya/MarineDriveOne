import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { executableExitLimitPrice } from '../src/utils/alpacaExitExecution.js';
import { resolveLiveExitOutcome } from '../src/utils/liveExitResolution.js';
import type { NormalizedOrderState } from '../src/utils/alpacaOrderApi.js';

function broker(status: NormalizedOrderState['status'], verified: boolean, filled: number | null, avg: number | null): NormalizedOrderState {
  return { status, fillDetailsVerified: verified, filledQuantity: filled, averagePrice: avg, statusMessage: status };
}

// LIVE option exits must be priced at the executable side (long sells at the bid,
// short buys back at the ask) and a still-working order must be cancelled before
// the exit reservation is released for a retry.

test('executableExitLimitPrice: long exits at the bid, short exits at the ask', () => {
  const depth = { buy: [{ price: 4.90 }], sell: [{ price: 5.10 }] };
  assert.equal(executableExitLimitPrice('BUY', depth), 4.90, 'long exit uses the bid');
  assert.equal(executableExitLimitPrice('SELL', depth), 5.10, 'short exit uses the ask');
  assert.equal(executableExitLimitPrice('BUY', undefined), undefined, 'no depth => no executable price');
  assert.equal(executableExitLimitPrice('SELL', { sell: [] }), undefined, 'empty side => undefined');
  assert.equal(executableExitLimitPrice('BUY', { buy: [{ price: 0 }] }), undefined, 'zero price is not executable');
});

test('the live exit cancels a still-working order before releasing for retry', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/utils/alpacaExitExecution.ts'), 'utf8');
  assert.ok(src.includes('cancelAlpacaOrder(exitOrderId)'), 'the working order is cancelled before release');
  const holdIdx = src.indexOf("outcome.action === 'HOLD'");
  const cancelIdx = src.indexOf('cancelAlpacaOrder(exitOrderId)');
  const releaseIdx = src.lastIndexOf('ctx.releaseExitReservation?.(pos.id)');
  assert.ok(holdIdx > 0 && cancelIdx > holdIdx, 'cancel happens inside the HOLD branch');
  assert.ok(releaseIdx > cancelIdx, 'release happens after the cancel attempt');
  assert.ok(!src.includes('limit_price: pos.currentPrice'), 'option exits no longer price at the last trade');
});

test('a cancelled/expired order with a verified partial fill is booked, not dropped', () => {
  const partial = resolveLiveExitOutcome({ broker: broker('CANCELLED', true, 6, 104), requestedQuantity: 10, pollCount: 8, maxPolls: 8 });
  assert.equal(partial.action, 'CLOSE', 'cancelled-with-fill books the filled portion');
  assert.equal((partial as any).isPartial, true, 'booked as a partial close');
  assert.equal((partial as any).filledQuantity, 6);

  // A cancelled order with zero verified fill still just releases for retry.
  assert.equal(
    resolveLiveExitOutcome({ broker: broker('CANCELLED', false, null, null), requestedQuantity: 10, pollCount: 8, maxPolls: 8 }).action,
    'RELEASE_RETRY'
  );
  // Expired after a partial fill is also booked.
  assert.equal(
    resolveLiveExitOutcome({ broker: broker('EXPIRED', true, 3, 99), requestedQuantity: 10, pollCount: 8, maxPolls: 8 }).action,
    'CLOSE'
  );
});

console.log('✓ LIVE exit executable pricing + cancel-before-retry verified.');
