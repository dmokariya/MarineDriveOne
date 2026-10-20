/**
 * Canonical evidence merge (display only).
 *
 * The server-owned Shadow executor writes outcomes under `default_user` with no
 * browser identity, so a uid-scoped read hides almost all evidence from every
 * display surface. `scope=canonical` is the union of the caller's rows and the
 * server-owned rows, deduplicated by id, newest first, bounded by `limit`.
 * Pure: no persistence, no learning, no trading.
 */
export function mergeCanonicalEvidenceRows<T extends { id?: unknown; timestampMs?: unknown }>(
  mine: readonly T[],
  serverOwned: readonly T[],
  limit: number
): T[] {
  const byId = new Map<string, T>();
  const keyOf = (row: T, index: number): string => {
    const id = typeof row?.id === 'string' || typeof row?.id === 'number' ? String(row.id) : '';
    return id || `__row_${index}`;
  };
  [...serverOwned, ...mine].forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    byId.set(keyOf(row, index), row);
  });
  const bounded = Math.max(0, Math.floor(Number(limit) || 0));
  return [...byId.values()]
    .sort((a, b) => (Number(b.timestampMs) || 0) - (Number(a.timestampMs) || 0))
    .slice(0, bounded);
}
