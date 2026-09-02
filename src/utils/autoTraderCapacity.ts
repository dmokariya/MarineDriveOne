import type { ActivePosition } from '../types.js';

/** Manual Shadow exploration has its own capacity; Live retains the existing global limit. */
export function availableAutoSlots(positions: ActivePosition[], mode: 'SHADOW' | 'LIVE', configured: number): number {
  const open = positions.filter(p => p.status === 'OPEN');
  if (mode === 'LIVE') return Math.max(0, 3 - open.length);
  const shadow = open.filter(p => p.mode === 'SHADOW');
  const automated = shadow.filter(p => p.origin !== 'MANUAL');
  const limit = Number.isFinite(configured) ? Math.min(100, Math.max(1, Math.floor(configured))) : 1;
  // Bounded combined Shadow book, even if manual positions exceed the automatic allowance.
  return Math.max(0, Math.min(limit - automated.length, 120 - shadow.length));
}
