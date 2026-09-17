// src/hooks/useFixedCadenceInterval.ts
// Runs `callback` on a fixed cadence that does NOT reset when the callback identity
// changes (i.e. when quote/spot state updates). The callback is re-registered on every
// render, so each tick observes the freshest state without tearing down the timer.

import { useEffect, useRef } from 'react';
import { FixedCadenceTimer } from '../utils/fixedCadenceTimer.js';

export function useFixedCadenceInterval(callback: () => void, intervalMs: number): void {
  const timerRef = useRef<FixedCadenceTimer | null>(null);

  if (timerRef.current === null || timerRef.current.getIntervalMs() !== intervalMs) {
    timerRef.current?.stop();
    timerRef.current = new FixedCadenceTimer(intervalMs);
  }
  timerRef.current.setCallback(callback);

  useEffect(() => {
    const timer = timerRef.current;
    if (!timer) return;
    timer.start();
    return () => timer.stop();
  }, [intervalMs]);
}
