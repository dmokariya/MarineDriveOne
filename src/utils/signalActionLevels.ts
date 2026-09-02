import type { LiveTradeSignal } from '../types.js';

/** Preserve setup risk/reward distances when the user chooses the opposite direction. */
export function signalActionLevels(signal: LiveTradeSignal, direction: 'BUY' | 'SELL', entryPrice: number) {
  const risk = Math.abs(signal.entryPrice - signal.stopLossPrice);
  const reward = Math.abs(signal.targetPrice - signal.entryPrice);
  const sign = direction === 'BUY' ? 1 : -1;
  return {
    stopLossPrice: +(entryPrice - sign * risk).toFixed(2),
    targetPrice: +(entryPrice + sign * reward).toFixed(2)
  };
}

export function validEntryLevels(direction: 'BUY' | 'SELL', entry: number, stop: number, target: number) {
  if (![entry, stop, target].every(n => Number.isFinite(n) && n > 0)) return false;
  return direction === 'BUY' ? stop < entry && entry < target : target < entry && entry < stop;
}
