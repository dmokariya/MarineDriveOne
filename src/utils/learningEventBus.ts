// src/utils/learningEventBus.ts
// Unified Cross-Module Empirical Learning Bus
// Synchronizes real-time trade outcomes, calibrated probabilities, and Walk-Forward states across the entire terminal.

import type { EmpiricalTradeOutcome } from './probabilityCalibrator';

type LearningEventListener = (outcome?: EmpiricalTradeOutcome) => void;

const listeners: Set<LearningEventListener> = new Set();

/**
 * Dispatches an event when a verified trade outcome is recorded or calibrated
 */
export function emitLearningOutcomeEvent(outcome: EmpiricalTradeOutcome): void {
  // 1. In-memory listener dispatch
  listeners.forEach(listener => {
    try {
      listener(outcome);
    } catch (err) {
      console.warn('[LearningEventBus] Listener callback error:', err);
    }
  });

  // 2. Window CustomEvent dispatch for decoupled React components
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent('marinedrive:learning-outcome-recorded', {
          detail: outcome
        })
      );
    } catch (err) {
      console.warn('[LearningEventBus] DOM CustomEvent dispatch warning:', err);
    }
  }
}

/**
 * Subscribes to new trade outcomes and empirical probability updates.
 * Returns an unsubscribe teardown function.
 */
export function subscribeToLearningOutcomes(callback: LearningEventListener): () => void {
  listeners.add(callback);

  let domListener: ((e: Event) => void) | null = null;
  if (typeof window !== 'undefined') {
    domListener = (e: Event) => {
      const customEvent = e as CustomEvent<EmpiricalTradeOutcome>;
      callback(customEvent.detail);
    };
    window.addEventListener('marinedrive:learning-outcome-recorded', domListener);
  }

  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined' && domListener) {
      window.removeEventListener('marinedrive:learning-outcome-recorded', domListener);
    }
  };
}
