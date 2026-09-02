/**
 * src/utils/durableBounds.ts
 *
 * Pure, framework-free bounds for the Firestore durable store so that memory
 * footprint stays finite during initial sync and offline outbox bursts. Kept in
 * its own module (no firebase/DOM imports) so the rules are directly unit-testable
 * in node.
 */

// Retry outbox cap. When exceeded the most recent documents win and the oldest
// pending retries are evicted (their payload is retained on disk).
export const MAX_OUTBOX_ITEMS = 300;
// Hydration caps: a very large collection must not be pulled entirely into
// browser memory during initial sync. Per-collection and global caps both apply.
export const MAX_HYDRATE_PER_COLLECTION = 1000;
export const MAX_HYDRATE_GLOBAL = 5000;

/**
 * Returns the bounded array, retaining the newest `maxItems` entries.
 * Pure and side-effect free for direct unit testing.
 */
export function applyOutboxTrim<T>(items: T[], maxItems: number): T[] {
  if (items.length <= maxItems) return items.slice();
  return items.slice(items.length - maxItems);
}

export interface HydrationStep {
  pageSize: number;
  perCollectionCount: number;
  globalCount: number;
}

/**
 * Pure pagination bound: given the desired page size and how many documents have
 * already been pulled for this collection and globally, returns the largest page
 * size that does not breach the per-collection or global caps. Returns 0 when the
 * per-collection (1000) or global (5000) cap is already reached.
 */
export function computeHydrationStep(pageSize: number, perCollectionCount: number, globalCount: number): HydrationStep {
  const remainingPer = MAX_HYDRATE_PER_COLLECTION - perCollectionCount;
  const remainingGlobal = MAX_HYDRATE_GLOBAL - globalCount;
  const allowed = Math.max(0, Math.min(pageSize, remainingPer, remainingGlobal));
  return { pageSize: allowed, perCollectionCount, globalCount };
}
