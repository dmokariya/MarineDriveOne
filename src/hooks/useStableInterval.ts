import { useEffect, useLayoutEffect, useRef } from 'react';

/** Tick frequency must not depend on quote frequency. Always call the latest committed callback. */
export function useStableInterval(callback: () => void, delayMs: number | null) {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  useEffect(() => {
    if (delayMs === null) return;
    const timer = setInterval(() => latest.current(), delayMs);
    return () => clearInterval(timer);
  }, [delayMs]);
}
