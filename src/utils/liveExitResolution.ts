// src/utils/liveExitResolution.ts
// Pure decision logic for LIVE square-offs (US/Alpaca-adapted).
//
// Invariant (safety-critical, unit-tested): a broker ACK / COMPLETE without verified
// fill details is NOT a confirmed closure.

import type { NormalizedOrderState } from './alpacaOrderApi.js';

export type LiveExitOutcome =
  /** Broker-verified fill. `isPartial` means only part of the requested quantity closed. */
  | { action: 'CLOSE'; filledQuantity: number; averagePrice: number; isPartial: boolean }
  /** Broker says COMPLETE but the fill is not verifiable — await reconciliation, never book it. */
  | { action: 'AWAIT_RECONCILIATION' }
  /** Terminal broker outcome with no fill — safe to release the reservation and retry. */
  | { action: 'RELEASE_RETRY' }
  /** Not yet resolved — poll again. */
  | { action: 'POLL' }
  /** Polling exhausted while the order is still working — hold the reservation (bounded elsewhere). */
  | { action: 'HOLD' };

/**
 * Decides what to do with one broker status poll for a LIVE exit order.
 * `requestedQuantity` is the quantity still open on the position at exit time, so a
 * partial fill is reported as partial and only the filled amount is ever booked.
 */
export function resolveLiveExitOutcome(args: {
  broker: NormalizedOrderState;
  requestedQuantity: number;
  pollCount: number;
  maxPolls: number;
}): LiveExitOutcome {
  const { broker, requestedQuantity, pollCount, maxPolls } = args;

  if (broker.status === 'COMPLETE') {
    // ACK != confirmed closure: without verified fill details the quantity is unknown.
    if (!broker.fillDetailsVerified || broker.averagePrice === null || broker.filledQuantity === null) {
      return { action: 'AWAIT_RECONCILIATION' };
    }
    const filledQuantity = broker.filledQuantity;
    return {
      action: 'CLOSE',
      filledQuantity,
      averagePrice: broker.averagePrice,
      isPartial: filledQuantity < requestedQuantity
    };
  }

  if (broker.status === 'REJECTED' || broker.status === 'CANCELLED') {
    return { action: 'RELEASE_RETRY' };
  }

  return pollCount < maxPolls ? { action: 'POLL' } : { action: 'HOLD' };
}
