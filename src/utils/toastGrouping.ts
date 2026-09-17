// src/utils/toastGrouping.ts
// Grouped notification reducer (pure). Turns a stream of notifications into a
// deduplicated, grouped tray: repeated same-title+same-message alerts increment a
// count on the EXISTING toast instead of stacking identical toasts. Bounded to a
// fixed tray width (free-tier / spam safety). US/Alpaca-adapted.

import type { ToastNotification } from '../components/ToastContainer.js';

export const MAX_TOAST_GROUP_COUNT = 99;
export const MAX_TOAST_TRAY_WIDTH = 6;

export type ToastKind = 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING';

/**
 * Stable identity of a toast group. Matches the grouping key used by
 * `reduceToastGrouped` (title + message), so auto-dismiss timers can be keyed and
 * restarted per group instead of per call site.
 */
export function toastGroupKey(title: string, message: string): string {
  return `${title}\u0000${message}`;
}

/** Step function: returns the next tray state after a new (title, message) notice. */
export function reduceToastGrouped(
  prev: ToastNotification[],
  next: { type: ToastKind; title: string; message: string },
  nowMs: number = Date.now(),
  maxWidth: number = MAX_TOAST_TRAY_WIDTH
): ToastNotification[] {
  const existing = prev.find((t) => t.title === next.title && t.message === next.message);
  if (existing) {
    return prev.map((t) =>
      t.id === existing.id
        ? {
            ...t,
            count: Math.min(MAX_TOAST_GROUP_COUNT, (t.count ?? 1) + 1),
            timestamp: new Date(nowMs).toLocaleTimeString('en-US', { hour12: false })
          }
        : t
    );
  }

  const id = Math.random().toString(36).substring(2, 9);
  const newToast: ToastNotification = {
    id,
    type: next.type,
    title: next.title,
    message: next.message,
    timestamp: new Date(nowMs).toLocaleTimeString('en-US', { hour12: false }),
    count: 1
  } as ToastNotification;
  return [...prev.slice(-Math.max(1, maxWidth - 1)), newToast];
}
