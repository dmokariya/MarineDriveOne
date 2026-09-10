// server/inFlightBasketStore.ts
// GGMD-07: durable, account/mode-scoped in-flight basket journal. Survives
// process restart so an unresolved multi-leg deployment can be reconciled with
// broker truth before new conflicting exposure opens. Retention is bounded for
// RESOLVED history but never discards unresolved risk. A write failure is
// swallowed (an audit outage must never block exits).

import fs from 'fs';
import path from 'path';

export type InFlightLegState = 'SUBMITTED' | 'PARTIAL' | 'FILLED' | 'CANCELLED' | 'REJECTED' | 'UNKNOWN';

export interface InFlightLegRecord {
  symbol: string;
  legType: 'CALL' | 'PUT';
  orderId?: string;
  submittedQuantity: number;
  filledQuantity: number;
  state: InFlightLegState;
}

export interface InFlightBasketRecord {
  basketId: string;
  accountId: string;
  mode: 'SHADOW' | 'LIVE';
  underlying: string;
  callLeg: InFlightLegRecord;
  putLeg: InFlightLegRecord;
  createdAt: number;
  updatedAt: number;
  resolved: boolean;
  resolvedAt?: number;
  resolutionNote?: string;
}

const DEFAULT_MAX_RESOLVED = 100;

export interface InFlightBasketStore {
  upsert(basket: InFlightBasketRecord): void;
  markResolved(basketId: string, note?: string): boolean;
  markUnresolved(basketId: string, note?: string): boolean;
  listUnresolved(accountId?: string, mode?: InFlightBasketRecord['mode']): InFlightBasketRecord[];
  listResolved(accountId?: string, mode?: InFlightBasketRecord['mode']): InFlightBasketRecord[];
  hasUnresolvedForUnderlying(accountId: string, mode: InFlightBasketRecord['mode'], underlying: string): boolean;
  resolvedCount(): number;
  unresolvedCount(): number;
}

export function createInFlightBasketStore(options: {
  dataDir: string;
  maxResolved?: number;
}): InFlightBasketStore {
  const maxResolved = options.maxResolved ?? DEFAULT_MAX_RESOLVED;
  const filePath = path.join(options.dataDir, 'in_flight_baskets.json');
  const records = new Map<string, InFlightBasketRecord>();

  function loadFromDisk(): void {
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (r && typeof r.basketId === 'string') records.set(r.basketId, r);
        }
      }
    } catch {
      // Corrupt/unreadable journal: start empty but never crash the process.
    }
  }

  function persist(): void {
    try {
      fs.mkdirSync(options.dataDir, { recursive: true });
      const all = Array.from(records.values());
      // Never discard unresolved risk; bound only resolved history.
      const unresolved = all.filter((r) => !r.resolved);
      const resolved = all.filter((r) => r.resolved).slice(-maxResolved);
      const payload = [...unresolved, ...resolved];
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // Audit persistence failure is non-fatal.
    }
  }

  function matches(
    r: InFlightBasketRecord,
    accountId?: string,
    mode?: InFlightBasketRecord['mode']
  ): boolean {
    if (accountId !== undefined && r.accountId !== accountId) return false;
    if (mode !== undefined && r.mode !== mode) return false;
    return true;
  }

  loadFromDisk();

  return {
    upsert(basket: InFlightBasketRecord): void {
      if (!basket || typeof basket.basketId !== 'string' || !basket.basketId) return;
      const prev = records.get(basket.basketId);
      // Last write wins; a resolved record may be reopened only via markUnresolved.
      records.set(basket.basketId, {
        ...basket,
        updatedAt: Date.now(),
        resolved: prev?.resolved === true ? true : basket.resolved === true
      });
      persist();
    },
    markResolved(basketId: string, note?: string): boolean {
      const r = records.get(basketId);
      if (!r) return false;
      records.set(basketId, { ...r, resolved: true, resolvedAt: Date.now(), resolutionNote: note, updatedAt: Date.now() });
      persist();
      return true;
    },
    markUnresolved(basketId: string, note?: string): boolean {
      const r = records.get(basketId);
      if (!r) return false;
      records.set(basketId, { ...r, resolved: false, resolvedAt: undefined, resolutionNote: note, updatedAt: Date.now() });
      persist();
      return true;
    },
    listUnresolved(accountId?: string, mode?: InFlightBasketRecord['mode']): InFlightBasketRecord[] {
      return Array.from(records.values()).filter((r) => !r.resolved && matches(r, accountId, mode));
    },
    listResolved(accountId?: string, mode?: InFlightBasketRecord['mode']): InFlightBasketRecord[] {
      return Array.from(records.values()).filter((r) => r.resolved && matches(r, accountId, mode));
    },
    hasUnresolvedForUnderlying(accountId: string, mode: InFlightBasketRecord['mode'], underlying: string): boolean {
      return Array.from(records.values()).some(
        (r) => !r.resolved && r.accountId === accountId && r.mode === mode && r.underlying === underlying
      );
    },
    resolvedCount(): number {
      return Array.from(records.values()).filter((r) => r.resolved).length;
    },
    unresolvedCount(): number {
      return Array.from(records.values()).filter((r) => !r.resolved).length;
    }
  };
}
