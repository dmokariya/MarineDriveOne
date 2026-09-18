// server/liveArmStore.ts
// Explicit, expiring LIVE-arm state for real-money Alpaca order placement.
//
// Product policy: a live (non-paper) deployment MAY place real orders, but only
// while the authenticated operator has deliberately armed it. Arming is:
//   - explicit  (ARM LIVE → CONFIRM LIVE, server-side confirmation required)
//   - expiring  (short TTL; the arm lapses on its own)
//   - in-memory (NEVER persisted, so a restart can never resume armed)
//
// This replaces the previous unconditional "live order placement is not enabled"
// prohibition. Every genuine safety gate is untouched: terminal/operator auth,
// account gate, server risk admission, quote trust, reconciliation and the kill
// switch are all still enforced at their own layers.

export interface LiveArmState {
  armed: boolean;
  armedAtMs: number | null;
  expiresAtMs: number | null;
  armedBy: string | null;
}

export interface LiveArmSnapshot extends LiveArmState {
  remainingMs: number;
  ttlMs: number;
}

export const LIVE_ARM_DEFAULT_TTL_MS = 5 * 60 * 1000;
export const LIVE_ARM_MIN_TTL_MS = 30 * 1000;
export const LIVE_ARM_MAX_TTL_MS = 30 * 60 * 1000;

const DISARMED: LiveArmState = { armed: false, armedAtMs: null, expiresAtMs: null, armedBy: null };

let state: LiveArmState = { ...DISARMED };

function clampTtl(ttlMs?: number): number {
  if (!Number.isFinite(ttlMs as number)) return LIVE_ARM_DEFAULT_TTL_MS;
  return Math.min(Math.max(Math.floor(ttlMs as number), LIVE_ARM_MIN_TTL_MS), LIVE_ARM_MAX_TTL_MS);
}

/** Arm live order placement for a bounded window. */
export function armLive(options: { armedBy?: string; ttlMs?: number; nowMs?: number } = {}): LiveArmSnapshot {
  const now = options.nowMs ?? Date.now();
  const ttl = clampTtl(options.ttlMs);
  state = {
    armed: true,
    armedAtMs: now,
    expiresAtMs: now + ttl,
    armedBy: (options.armedBy || '').trim() || null
  };
  return getLiveArm(now);
}

/** Disarm immediately (operator action, mode change, or expiry). */
export function disarmLive(nowMs: number = Date.now()): LiveArmSnapshot {
  state = { ...DISARMED };
  return getLiveArm(nowMs);
}

/** True only while an unexpired arm exists. Expiry self-clears. */
export function isLiveArmed(nowMs: number = Date.now()): boolean {
  if (!state.armed || state.expiresAtMs === null) return false;
  if (nowMs >= state.expiresAtMs) {
    state = { ...DISARMED };
    return false;
  }
  return true;
}

export function getLiveArm(nowMs: number = Date.now()): LiveArmSnapshot {
  const armed = isLiveArmed(nowMs);
  const expiresAtMs = armed ? state.expiresAtMs : null;
  return {
    armed,
    armedAtMs: armed ? state.armedAtMs : null,
    expiresAtMs,
    armedBy: armed ? state.armedBy : null,
    remainingMs: armed && expiresAtMs ? Math.max(0, expiresAtMs - nowMs) : 0,
    ttlMs: armed && state.armedAtMs !== null && expiresAtMs !== null ? expiresAtMs - state.armedAtMs : 0
  };
}

/** Test-only: reset to the never-armed state. */
export function resetLiveArm(): void {
  state = { ...DISARMED };
}
