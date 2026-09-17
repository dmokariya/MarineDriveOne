// src/utils/inFlightGate.ts
// MarineDrive US/Alpaca — bounded in-flight dedupe gate.
// Ported from GoldenGate (GG-RELIABILITY-01 P4).
//
// Concurrent calls for the SAME key share one promise; the gate clears itself when
// the shared task settles. Used to guarantee a single-use broker request (e.g. an
// Alpaca client_order_id / order-placement attempt) is never dispatched twice
// concurrently (client and server). Leaf module: no imports.

export interface InFlightGate<K> {
  isActive(): boolean;
  activeKey(): K | null;
  run<T>(key: K, task: () => Promise<T>): Promise<T>;
}

export function createInFlightGate<K>(): InFlightGate<K> {
  let activeKey: K | null = null;
  let active: Promise<unknown> | null = null;

  return {
    isActive: () => active !== null,
    activeKey: () => activeKey,
    run<T>(key: K, task: () => Promise<T>): Promise<T> {
      if (active && activeKey === key) return active as Promise<T>;
      const promise = task().finally(() => {
        if (active === promise) {
          active = null;
          activeKey = null;
        }
      });
      active = promise;
      activeKey = key;
      return promise;
    }
  };
}
