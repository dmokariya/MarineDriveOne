/** Unowned legacy records require explicit reconciliation, never silent account adoption. */
export function isOutboxOwnedBy(item: { ownerUid?: string | null }, uid: string): boolean {
  return !!uid && typeof item.ownerUid === 'string' && item.ownerUid === uid;
}
