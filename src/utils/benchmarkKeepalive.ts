// src/utils/benchmarkKeepalive.ts
// GGMD-046: bounded unload keepalive for counterfactual benchmark queues.
//
// Research benchmarks (replay comparisons) are observational and must survive a
// browser unload/refresh without growing unbounded. This module provides a
// bounded queue (cap 100) with a best-effort localStorage snapshot so pending
// research is retained across reloads. Never affects trading, sizing, or exits.

export interface BenchmarkKeepalive<T> {
  enqueue(item: T): void;
  list(): T[];
  clear(): void;
  size(): number;
}

const KEEPALIVE_MAX_QUEUE = 100;

export function createBenchmarkKeepalive<T>(storageKey: string, options: { maxQueue?: number } = {}): BenchmarkKeepalive<T> {
  const maxQueue = Math.max(1, options.maxQueue ?? KEEPALIVE_MAX_QUEUE);
  const key = `marinedrive_benchmark_${storageKey}`;
  let items: T[] = load();

  function load(): T[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, maxQueue) : [];
    } catch {
      return [];
    }
  }

  function persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, JSON.stringify(items.slice(0, maxQueue)));
    } catch {
      // Best-effort only; a quota failure must never affect the caller.
    }
  }

  return {
    enqueue(item: T): void {
      items = [item, ...items].slice(0, maxQueue);
      persist();
    },
    list(): T[] {
      return items.slice();
    },
    clear(): void {
      items = [];
      if (typeof localStorage !== 'undefined') {
        try { localStorage.removeItem(key); } catch { /* ignore */ }
      }
    },
    size(): number {
      return items.length;
    }
  };
}
