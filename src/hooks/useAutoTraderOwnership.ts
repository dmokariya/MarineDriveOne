import { useEffect, useRef } from 'react';
import { acquireAutoTraderOwnership } from '../utils/autoTraderOwnership.js';

export function useAutoTraderOwnership(enabled: boolean, warn: (message: string) => void) {
  const owned = useRef(false);
  const warnRef = useRef(warn);
  warnRef.current = warn;
  useEffect(() => {
    if (!enabled) return;
    if (!navigator.locks) {
      warnRef.current('Auto-trader paused: this browser cannot guarantee single-tab ownership. Use a supported browser over HTTPS.');
      return;
    }
    const release = acquireAutoTraderOwnership(navigator.locks, value => {
      owned.current = value;
    });
    const offline = () => warnRef.current('Offline: new auto entries are paused. Browser-managed exits cannot be guaranteed until connection returns.');
    const online = () => warnRef.current('Connection restored: entries still require fresh verified quotes; check open positions and broker status.');
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (!navigator.onLine) offline();
    return () => {
      release();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, [enabled]);
  return owned;
}
