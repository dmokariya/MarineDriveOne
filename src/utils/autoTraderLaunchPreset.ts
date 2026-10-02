// src/utils/autoTraderLaunchPreset.ts
// AutoTrader launch preset & express 1-tap launcher. Stores operator preferences
// (mode, max concurrent, strategy, session quota, express start) so AutoTrader can
// be armed with a single tap without refilling the multi-field modal. US-adapted.

export interface AutoTraderLaunchPreset {
  mode: 'SHADOW' | 'LIVE';
  maxConcurrent: number;
  strategy: string;
  targetSessionTrades: number | null;
  expressStartEnabled: boolean;
}

// v2: bumped so a pre-broad-exploration saved preset (maxConcurrent 10) cannot
// silently pin the new default back to 10. Older keys are ignored, not migrated.
const STORAGE_KEY = 'marinedrive_autotrader_launch_preset_v2';

// Shadow-first default: broad concurrency so the launch prefill matches the
// executor's broad-exploration default. Bounded by the executor/server clamps.
export const DEFAULT_MAX_CONCURRENT = 100;

export const DEFAULT_TARGET_SESSION_TRADES = 100;

export const DEFAULT_AUTOTRADER_PRESET: AutoTraderLaunchPreset = {
  mode: 'SHADOW',
  maxConcurrent: DEFAULT_MAX_CONCURRENT,
  strategy: 'ALL',
  targetSessionTrades: DEFAULT_TARGET_SESSION_TRADES,
  expressStartEnabled: true
};

export function getAutoTraderLaunchPreset(): AutoTraderLaunchPreset {
  if (typeof window === 'undefined') return DEFAULT_AUTOTRADER_PRESET;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AUTOTRADER_PRESET;
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === 'LIVE' ? 'LIVE' : 'SHADOW',
      maxConcurrent: typeof parsed.maxConcurrent === 'number' && parsed.maxConcurrent > 0 ? parsed.maxConcurrent : DEFAULT_MAX_CONCURRENT,
      strategy: typeof parsed.strategy === 'string' ? parsed.strategy : 'ALL',
      targetSessionTrades: parsed.targetSessionTrades === null || typeof parsed.targetSessionTrades === 'number' ? parsed.targetSessionTrades : DEFAULT_TARGET_SESSION_TRADES,
      expressStartEnabled: parsed.expressStartEnabled !== false
    };
  } catch {
    return DEFAULT_AUTOTRADER_PRESET;
  }
}

export function saveAutoTraderLaunchPreset(preset: Partial<AutoTraderLaunchPreset>): AutoTraderLaunchPreset {
  const current = getAutoTraderLaunchPreset();
  const merged: AutoTraderLaunchPreset = { ...current, ...preset };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Storage unavailable
    }
  }
  return merged;
}
