// src/utils/emergencyLatch.ts
// Reload-resistant local emergency latch for kill-switch persistence
// Survives page refresh; only cleared by explicit operator action

const EMERGENCY_LATCH_KEY = 'marinedrive_emergency_latch';

export interface EmergencyLatchState {
  active: boolean;
  engagedAt: number;
  engagedBy?: string;
  reason?: string;
}

export function isEmergencyLatchActive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(EMERGENCY_LATCH_KEY);
    if (!raw) return false;
    const state: EmergencyLatchState = JSON.parse(raw);
    return state.active === true;
  } catch {
    return false;
  }
}

export function getEmergencyLatchState(): EmergencyLatchState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(EMERGENCY_LATCH_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as EmergencyLatchState;
  } catch {
    return null;
  }
}

export function engageEmergencyLatch(reason?: string, engagedBy?: string): void {
  if (typeof window === 'undefined') return;
  const state: EmergencyLatchState = {
    active: true,
    engagedAt: Date.now(),
    engagedBy,
    reason
  };
  localStorage.setItem(EMERGENCY_LATCH_KEY, JSON.stringify(state));
  // Dispatch event for UI to react
  window.dispatchEvent(new CustomEvent('marinedrive:emergency-latch-changed', { detail: state }));
}

export function clearEmergencyLatch(): void {
  if (typeof window === 'undefined') return;
  const state: EmergencyLatchState = {
    active: false,
    engagedAt: 0
  };
  localStorage.setItem(EMERGENCY_LATCH_KEY, JSON.stringify(state));
  window.dispatchEvent(new CustomEvent('marinedrive:emergency-latch-changed', { detail: state }));
}

export function subscribeToEmergencyLatch(callback: (active: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: CustomEvent) => {
    callback(event.detail.active);
  };
  window.addEventListener('marinedrive:emergency-latch-changed', handler as EventListener);
  return () => window.removeEventListener('marinedrive:emergency-latch-changed', handler as EventListener);
}