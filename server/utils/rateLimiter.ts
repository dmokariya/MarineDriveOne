import type { RequestHandler } from 'express';

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  // Hard cap on distinct client keys retained per store to keep memory bounded
  // on the free tier. Least-recently-active entries are evicted when exceeded.
  maxStoreSize?: number;
}

const stores = new Map<string, Map<string, { count: number; resetAt: number }>>();
const DEFAULT_MAX_STORE_SIZE = 1000;

function getStore(keyPrefix: string): Map<string, { count: number; resetAt: number }> {
  if (!stores.has(keyPrefix)) {
    stores.set(keyPrefix, new Map());
  }
  return stores.get(keyPrefix)!;
}

function pruneExpired(store: Map<string, { count: number; resetAt: number }>, now: number): void {
  for (const [key, rec] of store) {
    if (now >= rec.resetAt) store.delete(key);
  }
}

function evictIfNeeded(store: Map<string, { count: number; resetAt: number }>, maxStoreSize: number): void {
  if (store.size <= maxStoreSize) return;
  // Evict earliest-resetting (oldest window) entries to keep the store bounded.
  const sorted = [...store.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
  for (let i = 0; i < sorted.length - maxStoreSize; i++) {
    store.delete(sorted[i][0]);
  }
}

function getClientIp(req: any): string {
  return (
    req.ip ||
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

export function createRateLimiter(config: RateLimitConfig): RequestHandler {
  const { windowMs, maxRequests, keyPrefix } = config;
  const maxStoreSize = config.maxStoreSize ?? DEFAULT_MAX_STORE_SIZE;
  const store = getStore(keyPrefix);

  return (req, res, next) => {
    const ip = getClientIp(req);
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();

    pruneExpired(store, now);

    const record = store.get(key);
    if (!record || now >= record.resetAt) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      evictIfNeeded(store, maxStoreSize);
      setRateLimitHeaders(res, maxRequests, maxRequests - 1, record?.resetAt || now + windowMs);
      return next();
    }

    if (record.count >= maxRequests) {
      const retryAfter = Math.ceil((record.resetAt - now) / 1000);
      setRateLimitHeaders(res, maxRequests, 0, record.resetAt);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`,
        retryAfter
      });
    }

    record.count++;
    setRateLimitHeaders(res, maxRequests, maxRequests - record.count, record.resetAt);
    next();
  };
}

function setRateLimitHeaders(
  res: any,
  limit: number,
  remaining: number,
  resetAt: number
): void {
  res.set({
    'X-RateLimit-Limit': String(limit),
    'X-RateLimit-Remaining': String(Math.max(0, remaining)),
    'X-RateLimit-Reset': String(Math.ceil(resetAt / 1000))
  });
}

export const researchRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'research'
});

export const observabilityRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  keyPrefix: 'observability'
});

export function clearRateLimitStores(): void {
  stores.clear();
}

export function getStoreSize(keyPrefix: string): number {
  return stores.get(keyPrefix)?.size ?? 0;
}