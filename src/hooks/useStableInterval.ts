import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Tick frequency must not depend on quote frequency. Always call the latest committed callback.
 *
 * `catchUpOnVisible` (GG-ZERO-IDLE-02): a backgrounded/throttled tab is the classic
 * way an app-open loop silently idles — mobile Safari/Chrome throttle timers to
 * roughly once a minute (or freeze them). When the tab returns to the foreground,
 * fire ONE immediate catch-up cycle so scanning/exits resume at once instead of
 * waiting for the next throttled tick.
 */
export function useStableInterval(callback: () => void, delayMs: number | null, catchUpOnVisible = false) {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  useEffect(() => {
    if (delayMs === null) return;
    const timer = setInterval(() => latest.current(), delayMs);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        try { latest.current(); } catch { /* a catch-up failure must never kill the loop */ }
      }
    };
    if (catchUpOnVisible && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      clearInterval(timer);
      if (catchUpOnVisible && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [delayMs, catchUpOnVisible]);
}
