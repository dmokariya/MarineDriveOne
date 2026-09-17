// src/utils/fixedCadenceTimer.ts
// A fixed-cadence timer that survives callback identity changes.
//
// The React effects this replaces listed live market data (quotes / spot) in their
// dependency arrays, so they were torn down and re-armed on every tick and never
// reached their documented cadence. This timer is armed exactly once per start();
// the callback is swapped in place and therefore always reads the freshest state.

export interface FixedCadenceTimerDeps {
  setIntervalImpl?: (handler: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalImpl?: (handle: ReturnType<typeof setInterval>) => void;
}

export class FixedCadenceTimer {
  private handle: ReturnType<typeof setInterval> | null = null;
  private callback: () => void = () => {};
  private readonly intervalMs: number;
  private readonly setIntervalImpl: (handler: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalImpl: (handle: ReturnType<typeof setInterval>) => void;

  constructor(intervalMs: number, deps: FixedCadenceTimerDeps = {}) {
    this.intervalMs = intervalMs;
    this.setIntervalImpl = deps.setIntervalImpl ?? ((handler, ms) => setInterval(handler, ms));
    this.clearIntervalImpl = deps.clearIntervalImpl ?? ((handle) => clearInterval(handle));
  }

  /** Swaps the tick callback WITHOUT touching the underlying timer. */
  setCallback(callback: () => void): void {
    this.callback = callback;
  }

  /** Arms the timer if it is not already running. Idempotent. */
  start(): void {
    if (this.handle !== null) return;
    this.handle = this.setIntervalImpl(() => this.callback(), this.intervalMs);
  }

  /** Disarms the timer. Idempotent. */
  stop(): void {
    if (this.handle === null) return;
    this.clearIntervalImpl(this.handle);
    this.handle = null;
  }

  isRunning(): boolean {
    return this.handle !== null;
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }
}
