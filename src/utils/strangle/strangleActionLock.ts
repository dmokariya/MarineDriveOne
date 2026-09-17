// src/utils/strangle/strangleActionLock.ts
// GGMD-021: basket action lock. A strangle basket may have exactly one
// structural action in flight at a time (roll OR exit, never both). The lock
// fails closed: a conflicting request does not transition state; it returns a
// reason so the caller can surface it without dispatching conflicting orders.

export type BasketActionState =
  | 'IDLE'
  | 'ROLL_IN_FLIGHT'
  | 'EXIT_IN_FLIGHT'
  | 'RECOVERY_REQUIRED';

export type BasketActionKind = 'ROLL' | 'EXIT';

export interface BasketActionLock {
  state: BasketActionState;
  action?: BasketActionKind;
  sinceMs: number;
  reason?: string;
}

export function createBasketActionLock(): BasketActionLock {
  return { state: 'IDLE', sinceMs: Date.now() };
}

export interface ActionRequestResult {
  allowed: boolean;
  lock: BasketActionLock;
  reason?: string;
}

/**
 * Request a structural action. Allowed only from IDLE. Any in-flight or
 * recovery state rejects the request without mutating the lock.
 */
export function requestAction(lock: BasketActionLock, action: BasketActionKind): ActionRequestResult {
  if (lock.state === 'RECOVERY_REQUIRED') {
    return { allowed: false, lock, reason: 'Basket requires recovery before further actions.' };
  }
  if (lock.state === 'ROLL_IN_FLIGHT' || lock.state === 'EXIT_IN_FLIGHT') {
    return {
      allowed: false,
      lock,
      reason: `Cannot start ${action} while ${lock.state}.`
    };
  }
  return {
    allowed: true,
    lock: {
      state: action === 'ROLL' ? 'ROLL_IN_FLIGHT' : 'EXIT_IN_FLIGHT',
      action,
      sinceMs: Date.now()
    }
  };
}

/** Return the lock to IDLE after a clean completion. No-op if recovery is active. */
export function releaseAction(lock: BasketActionLock): BasketActionLock {
  if (lock.state === 'RECOVERY_REQUIRED') return lock;
  return { state: 'IDLE', sinceMs: Date.now() };
}

/** Escalate the basket to manual recovery (partial/unknown/conflicting state). */
export function escalateLock(lock: BasketActionLock, reason: string): BasketActionLock {
  return { state: 'RECOVERY_REQUIRED', sinceMs: Date.now(), reason };
}

/** Operator clears recovery. */
export function clearRecovery(lock: BasketActionLock): BasketActionLock {
  return { state: 'IDLE', sinceMs: Date.now() };
}

/** Can a new structural action be started right now? */
export function canStartAction(lock: BasketActionLock): boolean {
  return lock.state === 'IDLE';
}
