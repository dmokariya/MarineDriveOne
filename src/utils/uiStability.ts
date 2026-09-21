// src/utils/uiStability.ts
// Bounded UI-stability telemetry: the visible "flickering" symptom is repeated
// full-page reloads (HMR, bootstrap self-heal, cache reset, ErrorBoundary). The
// existing error pipeline records thrown errors only, so a reload loop left no
// evidence. This records a burst of page loads through the same regression-error
// channel, so it is visible in the Data Logbook → Regression Errors panel.
//
// Dependency-free by design (the reporter is injected) so it can be unit tested
// without pulling in Firebase/browser-only modules.

export interface UiStabilityEvent {
  source: 'BROWSER' | 'API';
  severity: 'WARNING' | 'ERROR';
  message: string;
  context?: string;
}

export type UiStabilityReporter = (event: UiStabilityEvent) => void | Promise<void>;

const LOAD_TIMES_KEY = 'marinedrive_ui_load_times';
const BURST_REPORTED_KEY = 'marinedrive_ui_burst_reported';
const WINDOW_MS = 15_000;
const BURST_THRESHOLD = 3;
const MAX_TIMES = 20;

/**
 * Pure burst detector: keeps only load timestamps inside the window and reports
 * whether the current load completes a burst. Bounded to MAX_TIMES.
 */
export function evaluateLoadBurst(
  times: number[],
  now: number,
  windowMs = WINDOW_MS,
  threshold = BURST_THRESHOLD,
  maxTimes = MAX_TIMES
): { recent: number[]; burst: boolean } {
  const valid = (Array.isArray(times) ? times : []).filter((t) => typeof t === 'number' && Number.isFinite(t));
  const recent = [...valid, now].filter((t) => now - t <= windowMs).slice(-maxTimes);
  return { recent, burst: recent.length >= threshold };
}

/** Human-readable reason for the current document load, for the evidence record. */
export function describeLoadReason(
  search: string,
  navigationType?: string
): string {
  try {
    const params = new URLSearchParams(search);
    if (params.has('_md_heal')) return 'self-heal-reload';
    if (params.has('_md_reset')) return 'cache-reset-reload';
  } catch {
    /* ignore malformed query */
  }
  if (navigationType === 'reload') return 'reload';
  if (navigationType === 'back_forward') return 'back-forward';
  return 'navigate';
}

/**
 * Records this page load. Reports ONE bounded WARNING per burst when the page
 * reloads too often in a short window. Never throws; safe to call before mount.
 */
export function recordPageLoad(reporter?: UiStabilityReporter): void {
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') return;
  try {
    const now = Date.now();
    let times: number[] = [];
    try {
      const parsed = JSON.parse(sessionStorage.getItem(LOAD_TIMES_KEY) || '[]');
      if (Array.isArray(parsed)) times = parsed;
    } catch {
      times = [];
    }

    const { recent, burst } = evaluateLoadBurst(times, now);
    sessionStorage.setItem(LOAD_TIMES_KEY, JSON.stringify(recent));

    if (!burst) {
      // Quiet period: allow the next burst to be reported.
      sessionStorage.removeItem(BURST_REPORTED_KEY);
      return;
    }
    if (sessionStorage.getItem(BURST_REPORTED_KEY) === 'true') return;
    sessionStorage.setItem(BURST_REPORTED_KEY, 'true');

    let navigationType: string | undefined;
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      navigationType = nav?.type;
    } catch {
      /* not available */
    }

    void reporter?.({
      source: 'BROWSER',
      severity: 'WARNING',
      message: `UI reload loop detected: ${recent.length} page loads within ${Math.round(WINDOW_MS / 1000)}s`,
      context: `reason: ${describeLoadReason(window.location.search, navigationType)}; path: ${window.location.pathname}`
    });
  } catch {
    // Telemetry must never break startup.
  }
}
