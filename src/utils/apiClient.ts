// src/utils/apiClient.ts
// Standardized, resilient, authenticated API fetch utility
// Centralizes Master Terminal Auth, token propagation, 401 handling, timeout, and bounded retries.

import { getTerminalAuthHeaders, getOperatorAuthHeaders, clearTerminalAuthToken } from './authSession';
import { primeCachedIdToken } from '../services/firebase';

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  skipAuth?: boolean;
  /**
   * When true, the request carries a fresh server-verifiable Google/Firebase ID
   * token (`getOperatorAuthHeaders`). Required for privileged actions (orders,
   * cancel, credential/arm/emergency) whose server routes enforce verified
   * operator identity rather than the terminal session alone.
   */
  operatorAuth?: boolean;
}

export interface ApiFetchResult<T = any> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export interface SharedAlpacaAccountResult {
  ok: boolean;
  status: number;
  /** Parsed JSON body, or null when the response was not JSON / could not be parsed. */
  data: Record<string, any> | null;
  /** True when the server answered with a non-JSON body (HTML misroute, SPA fallback). */
  nonJson: boolean;
  /**
   * True when this request actually carried a terminal session token. A 401 from
   * a request sent WITHOUT a token (the header mounts behind the lock screen) must
   * never clear a session that was minted after the request was issued.
   */
  sentAuth: boolean;
}

// PERF-007: both the connection header and the LIVE-mode gate hook poll
// /api/alpaca/account on independent 30s timers that start together, so every
// cycle issued the same request twice. Coalesce concurrent callers and share a
// very short cache (shorter than the poll) so one cycle = one request. Manual
// refreshes pass { bypassCache: true } to force a live read.
const ALPACA_ACCOUNT_SHARED_TTL_MS = 5000;
let alpacaAccountInFlight: Promise<SharedAlpacaAccountResult> | null = null;
let alpacaAccountCached: { atMs: number; result: SharedAlpacaAccountResult } | null = null;

export function fetchAlpacaAccountShared(
  options: { bypassCache?: boolean } = {}
): Promise<SharedAlpacaAccountResult> {
  const now = Date.now();
  if (!options.bypassCache && alpacaAccountCached && now - alpacaAccountCached.atMs < ALPACA_ACCOUNT_SHARED_TTL_MS) {
    return Promise.resolve(alpacaAccountCached.result);
  }
  if (alpacaAccountInFlight) return alpacaAccountInFlight;

  alpacaAccountInFlight = (async () => {
    const authHeaders = getTerminalAuthHeaders();
    const sentAuth = !!authHeaders.Authorization;
    try {
      const res = await fetch('/api/alpaca/account', { headers: { ...authHeaders } });
      const contentType = res.headers.get('content-type') || '';
      let data: Record<string, any> | null = null;
      let nonJson = false;
      if (contentType.includes('application/json')) {
        try {
          const parsed = await res.json();
          data = parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
          data = null;
        }
      } else {
        nonJson = true;
      }
      const result: SharedAlpacaAccountResult = { ok: res.ok, status: res.status, data, nonJson, sentAuth };
      alpacaAccountCached = { atMs: Date.now(), result };
      return result;
    } catch (err: any) {
      return { ok: false, status: 0, data: null, nonJson: false, sentAuth };
    } finally {
      alpacaAccountInFlight = null;
    }
  })();

  return alpacaAccountInFlight;
}

/**
 * Standardized authenticated fetch utility for all backend REST communications.
 */
export async function authenticatedFetch<T = any>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<ApiFetchResult<T>> {
  const {
    timeoutMs = 10000,
    retries = 2,
    retryDelayMs = 500,
    skipAuth = false,
    operatorAuth = false,
    headers = {},
    ...restOptions
  } = options;

  let attempt = 0;
  let lastError: string = 'Unknown network error';
  let lastStatus = 0;

  while (attempt <= retries) {
    attempt++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const authHeaders = skipAuth ? {} : (operatorAuth ? await getOperatorAuthHeaders() : getTerminalAuthHeaders());
      const sentAuth = !!authHeaders.Authorization;
      const mergedHeaders = {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...(headers as Record<string, string>)
      };

      const response = await fetch(url, {
        ...restOptions,
        headers: mergedHeaders,
        signal: controller.signal
      });

      clearTimeout(timer);
      lastStatus = response.status;

      if (response.status === 401) {
        // Job 1: a 401 may mean the Firebase ID token was not yet cached (not a
        // stale terminal session). Identify the server's reason before mutating
        // session state, and retry once with a freshly primed token.
        let errorType: string | null = null;
        try {
          const cloned = response.clone();
          const body = await cloned.json().catch(() => null);
          errorType = body?.errorType ?? null;
        } catch { /* ignore */ }
        if (errorType === 'GOOGLE_ID_TOKEN_REQUIRED' || errorType === 'GOOGLE_TOKEN_INVALID') {
          try {
            await primeCachedIdToken();
          } catch { /* ignore */ }
          if (attempt <= retries) {
            await new Promise(res => setTimeout(res, retryDelayMs));
            continue;
          }
          return { ok: false, status: 401, error: 'Sign in with Google to access private data.' };
        }
        // Only a request that actually carried a session token proves the session
        // is stale. A 401 from an unauthenticated request (e.g. issued before the
        // operator signed in) must not revoke a session minted afterwards.
        if (sentAuth) {
          console.warn(`[authenticatedFetch] Received 401 Unauthorized for ${url} — clearing stale terminal session`);
          clearTerminalAuthToken();
        }
        return {
          ok: false,
          status: 401,
          error: 'Master security session expired or unauthorized. Please unlock terminal.'
        };
      }

      if (response.status === 429) {
        // Rate limited
        const retryAfter = response.headers.get('Retry-After') || '1';
        console.warn(`[authenticatedFetch] Rate limited on ${url}, Retry-After: ${retryAfter}s`);
        if (attempt <= retries) {
          await new Promise(res => setTimeout(res, Math.max(retryDelayMs, parseInt(retryAfter, 10) * 1000)));
          continue;
        }
      }

      const contentType = response.headers.get('content-type') || '';
      let parsedData: any = null;
      if (contentType.includes('application/json')) {
        parsedData = await response.json();
      } else {
        parsedData = await response.text();
      }

      if (!response.ok) {
        const errorMsg = (parsedData && typeof parsedData === 'object' && (parsedData.error || parsedData.message)) 
          || `HTTP ${response.status}: ${response.statusText}`;
        return {
          ok: false,
          status: response.status,
          data: parsedData,
          error: errorMsg
        };
      }

      return {
        ok: true,
        status: response.status,
        data: parsedData
      };
    } catch (err: any) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        lastError = `Request timeout after ${timeoutMs}ms`;
      } else {
        lastError = err?.message || 'Network request failed';
      }

      if (attempt <= retries) {
        await new Promise(res => setTimeout(res, retryDelayMs * attempt));
      }
    }
  }

  return {
    ok: false,
    status: lastStatus || 0,
    error: lastError
  };
}
