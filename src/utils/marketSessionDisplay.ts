// src/utils/marketSessionDisplay.ts
// Pure presentation logic for the Alpaca connection header: turns the server's
// authoritative ET clock + trading calendar into an honest session label with a
// countdown, and the market-data transport status into a feed-liveness label.
// No timers, no network, no timezone math beyond the server-provided ET minutes.

export interface AlpacaClockSnapshot {
  etDateKey: string;       // YYYY-MM-DD (ET)
  etMinutesOfDay: number;  // 0..1439 (ET)
  marketSession: string;   // 'OPEN' | 'CLOSED'
  state: string;           // 'PREOPEN' | 'PRE_MARKET' | 'OPEN' | 'POST_MARKET' | 'CLOSED'
  isHoliday: boolean;
  reason: string;
}

export interface CalendarDay {
  date: string;            // YYYY-MM-DD
  isTradingDay: boolean;
}

export type SessionTone = 'open' | 'pre' | 'post' | 'closed' | 'holiday' | 'unknown';

export interface SessionDisplay {
  label: string;
  detail: string;
  tone: SessionTone;
  isRegularOpen: boolean;
}

export type FeedTone = 'live' | 'fallback' | 'degraded' | 'idle' | 'down';

export interface FeedDisplay {
  label: string;
  detail: string;
  tone: FeedTone;
}

const ET_OPEN_MIN = 9 * 60 + 30; // 09:30 ET
const ET_CLOSE_MIN = 16 * 60;    // 16:00 ET

/** Compact "2h 14m" / "45m" duration. */
export function formatDuration(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h <= 0) return `${mm}m`;
  if (mm === 0) return `${h}h`;
  return `${h}h ${mm}m`;
}

function weekdayShort(dateKey: string): string {
  const dt = new Date(`${dateKey}T12:00:00Z`);
  return Number.isNaN(dt.getTime()) ? dateKey : dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

/** First trading day strictly after today, named (e.g. "Mon 11-24"), else a safe fallback. */
export function nextTradingDayLabel(calendar: CalendarDay[], todayKey: string): string {
  const next = calendar.find((d) => d.isTradingDay && d.date > todayKey);
  if (!next) return 'next trading day';
  return `${weekdayShort(next.date)} ${next.date.slice(5)}`;
}

/**
 * Build the honest session display. Never invents an open state: without the
 * authoritative clock it reports UNKNOWN rather than guessing.
 */
export function buildSessionDisplay(
  clock: AlpacaClockSnapshot | null,
  calendar: CalendarDay[] = []
): SessionDisplay {
  if (!clock) {
    return { label: 'MARKET: SYNCING', detail: 'awaiting ET clock', tone: 'unknown', isRegularOpen: false };
  }

  const t = clock.etMinutesOfDay;
  const today = calendar.find((d) => d.date === clock.etDateKey);
  const isNonTradingDay = clock.isHoliday || (today ? !today.isTradingDay : false);

  if (isNonTradingDay) {
    const why = clock.isHoliday ? clock.reason.replace(/^US Market Holiday:\s*/, '') : 'Weekend';
    return {
      label: clock.isHoliday ? 'MARKET HOLIDAY' : 'MARKET CLOSED',
      detail: `${why} · opens ${nextTradingDayLabel(calendar, clock.etDateKey)} 09:30 ET`,
      tone: clock.isHoliday ? 'holiday' : 'closed',
      isRegularOpen: false
    };
  }

  if (clock.state === 'OPEN') {
    return {
      label: 'US MARKET: OPEN',
      detail: `closes in ${formatDuration(ET_CLOSE_MIN - t)} (16:00 ET)`,
      tone: 'open',
      isRegularOpen: true
    };
  }

  if (clock.state === 'PRE_MARKET') {
    return {
      label: 'PRE-MARKET',
      detail: `opens in ${formatDuration(ET_OPEN_MIN - t)} (09:30 ET)`,
      tone: 'pre',
      isRegularOpen: false
    };
  }

  if (clock.state === 'POST_MARKET') {
    return {
      label: 'AFTER-HOURS',
      detail: `opens ${nextTradingDayLabel(calendar, clock.etDateKey)} 09:30 ET`,
      tone: 'post',
      isRegularOpen: false
    };
  }

  // PREOPEN or CLOSED on a trading day, before the regular open.
  if (t < ET_OPEN_MIN) {
    return {
      label: 'MARKET CLOSED',
      detail: `opens in ${formatDuration(ET_OPEN_MIN - t)} (09:30 ET)`,
      tone: 'closed',
      isRegularOpen: false
    };
  }

  return {
    label: 'MARKET CLOSED',
    detail: `opens ${nextTradingDayLabel(calendar, clock.etDateKey)} 09:30 ET`,
    tone: 'closed',
    isRegularOpen: false
  };
}

// ---------------------------------------------------------------------------
// Alpaca connectivity heartbeat display (GG-MD-HB-001)
// Turns the server's authenticated REST heartbeat + server-side stream snapshot
// into an honest "connected, verified Xs ago" readout that stays meaningful when
// the market is closed and no ticks are flowing.
// ---------------------------------------------------------------------------

export interface AlpacaHeartbeatStream {
  status: string;
  connected: boolean;
  transportUp: boolean;
  lastDataAgeMs: number | null;
}

export interface AlpacaHeartbeatInput {
  connected: boolean;
  probe: string;
  accountStatus: string | null;
  environment: string;
  baseUrl: string;
  lastVerifiedAtMs: number | null;
  lastError: string | null;
  marketOpen: boolean;
  stream: AlpacaHeartbeatStream | null;
}

export interface AlpacaConnectionDisplay {
  label: string;
  detail: string;
  tone: FeedTone;
  streamLabel: string;
  streamDetail: string;
  streamTone: FeedTone;
  reason: string;
}

/** Compact "verified 8s ago" / "verified 3m ago" / "not yet verified". */
export function formatVerifiedAge(lastVerifiedAtMs: number | null, nowMs: number): string {
  if (!lastVerifiedAtMs) return 'not yet verified';
  const secs = Math.max(0, Math.round((nowMs - lastVerifiedAtMs) / 1000));
  if (secs < 60) return `verified ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `verified ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return `verified ${hours}h ago`;
}

function buildStreamDisplay(hb: AlpacaHeartbeatInput): Pick<AlpacaConnectionDisplay, 'streamLabel' | 'streamDetail' | 'streamTone'> {
  const stream = hb.stream;
  if (!stream) return { streamLabel: 'STREAM: UNKNOWN', streamDetail: 'no server stream', streamTone: 'idle' };
  if (hb.marketOpen) {
    if (stream.connected) return { streamLabel: 'STREAM: LIVE', streamDetail: 'live ticks', streamTone: 'live' };
    if (stream.transportUp) return { streamLabel: 'STREAM: CONNECTING', streamDetail: 'no fresh ticks', streamTone: 'fallback' };
    return { streamLabel: 'STREAM: DOWN', streamDetail: 'not connected', streamTone: 'down' };
  }
  // Market closed: a quiet transport is idle, not a fault.
  if (stream.transportUp) return { streamLabel: 'STREAM: IDLE', streamDetail: 'market closed', streamTone: 'idle' };
  return { streamLabel: 'STREAM: OFF', streamDetail: 'market closed', streamTone: 'idle' };
}

export function buildAlpacaConnectionDisplay(
  hb: AlpacaHeartbeatInput | null,
  nowMs: number
): AlpacaConnectionDisplay {
  if (!hb) {
    return {
      label: 'ALPACA: CHECKING',
      detail: 'awaiting heartbeat',
      tone: 'idle',
      streamLabel: 'STREAM: UNKNOWN',
      streamDetail: 'awaiting heartbeat',
      streamTone: 'idle',
      reason: 'No Alpaca heartbeat response yet.'
    };
  }

  const stream = buildStreamDisplay(hb);
  const reason = `Alpaca REST at ${hb.baseUrl} · account ${hb.accountStatus || 'UNKNOWN'} · ${hb.lastError || 'reachable'} · ${stream.streamLabel} (${stream.streamDetail})`;

  if (hb.connected) {
    return {
      label: `ALPACA: ${hb.environment} CONNECTED`,
      detail: formatVerifiedAge(hb.lastVerifiedAtMs, nowMs),
      tone: 'live',
      reason,
      ...stream
    };
  }

  if (hb.probe === 'AUTH_REJECTED') {
    return {
      label: 'ALPACA: AUTH FAILED',
      detail: hb.lastError || 'credentials rejected',
      tone: 'down',
      reason,
      ...stream
    };
  }
  if (hb.probe === 'NOT_RUN') {
    return {
      label: 'ALPACA: NOT CONFIGURED',
      detail: 'server keys missing',
      tone: 'down',
      reason,
      ...stream
    };
  }
  if (hb.probe === 'RATE_LIMITED') {
    return {
      label: 'ALPACA: RATE LIMITED',
      detail: formatVerifiedAge(hb.lastVerifiedAtMs, nowMs),
      tone: 'degraded',
      reason,
      ...stream
    };
  }
  return {
    label: 'ALPACA: UNREACHABLE',
    detail: formatVerifiedAge(hb.lastVerifiedAtMs, nowMs),
    tone: 'down',
    reason,
    ...stream
  };
}

/**
 * Build the feed-liveness display. Crucially, an idle/degraded transport while
 * the market is CLOSED reads as calm "IDLE — market closed" instead of a scary
 * fault, and a genuinely dead transport while OPEN reads as "DOWN".
 */
export function buildFeedDisplay(
  wsStatus: string | undefined,
  quoteSource: string | undefined,
  isRegularOpen: boolean
): FeedDisplay {
  const sourceLive = quoteSource === 'ALPACA_LIVE';
  switch (wsStatus) {
    case 'WS_CONNECTED':
      return { label: 'FEED: STREAMING', detail: sourceLive ? 'live ticks' : 'connecting ticks', tone: 'live' };
    case 'HTTP_FALLBACK':
      return { label: 'FEED: HTTP POLL', detail: 'REST fallback', tone: 'fallback' };
    case 'WS_DEGRADED':
      return isRegularOpen
        ? { label: 'FEED: DEGRADED', detail: 'no fresh ticks', tone: 'degraded' }
        : { label: 'FEED: IDLE', detail: 'market closed', tone: 'idle' };
    default:
      return isRegularOpen
        ? { label: 'FEED: DOWN', detail: 'not connected', tone: 'down' }
        : { label: 'FEED: IDLE', detail: 'market closed', tone: 'idle' };
  }
}
