// src/utils/portfolioPnlSummary.ts
// Pure aggregation for the always-visible portfolio strip and the "why is
// nothing trading?" explainer. Display-only: it never writes, never ranks, and
// never feeds learning.
//
// Book separation is preserved end to end: REAL (LIVE), SHADOW (FULL + exploration),
// and LITE (the isolated research book) are summed separately and never merged
// into a single unlabelled figure. Only the `total` field is a sum, and it is
// always presented alongside its parts.

import type { QuantTradeRecord } from './quantMemory.js';
import { etDateKey } from './etClock.js';
import type { AutoTraderDisposition, DispositionFunnel } from './autoTraderDisposition.js';

export interface PnlBookSummary {
  netUSD: number;
  trades: number;
  wins: number;
}

export interface PnlWindowSummary {
  total: PnlBookSummary;
  live: PnlBookSummary;
  shadow: PnlBookSummary;
  lite: PnlBookSummary;
}

export interface PortfolioPnlSummary {
  today: PnlWindowSummary;
  allTime: PnlWindowSummary;
}

/** Minimal shape the LITE book exposes for P&L (brain snapshot closed rows). */
export interface LiteClosedRow {
  netPnlUSD?: number;
  closedAtMs?: number;
}

export function emptyBookSummary(): PnlBookSummary {
  return { netUSD: 0, trades: 0, wins: 0 };
}

function emptyWindow(): PnlWindowSummary {
  return {
    total: emptyBookSummary(),
    live: emptyBookSummary(),
    shadow: emptyBookSummary(),
    lite: emptyBookSummary()
  };
}

function addToBook(book: PnlBookSummary, netUSD: number): void {
  if (!Number.isFinite(netUSD)) return;
  book.netUSD += netUSD;
  book.trades += 1;
  if (netUSD > 0) book.wins += 1;
}

function addToWindow(window: PnlWindowSummary, book: 'live' | 'shadow' | 'lite', netUSD: number): void {
  addToBook(window[book], netUSD);
  addToBook(window.total, netUSD);
}

/**
 * ET-day membership. Prefers the record's own ET date string (already produced
 * in America/New_York), then falls back to the close timestamp. A row with
 * neither is never counted as today.
 */
export function isTodayInEt(
  row: { dateStr?: string; closedAtMs?: number },
  todayKey: string = etDateKey()
): boolean {
  const dateStr = typeof row.dateStr === 'string' ? row.dateStr : '';
  if (dateStr.length === 10 && dateStr !== 'UNKNOWN_DATE' && dateStr !== 'HISTORICAL_UNKNOWN') {
    return dateStr === todayKey;
  }
  const closedAtMs = Number(row.closedAtMs);
  return Number.isFinite(closedAtMs) && closedAtMs > 0 && etDateKey(closedAtMs) === todayKey;
}

/**
 * Sum realized net P&L per book and window. `nowMs` is injectable so the ET day
 * boundary is testable.
 */
export function summarizePortfolioPnl(input: {
  liveTrades: readonly QuantTradeRecord[];
  shadowTrades: readonly QuantTradeRecord[];
  liteTrades: readonly LiteClosedRow[];
  nowMs?: number;
}): PortfolioPnlSummary {
  const todayKey = etDateKey(input.nowMs ?? Date.now());
  const summary: PortfolioPnlSummary = { today: emptyWindow(), allTime: emptyWindow() };

  for (const row of input.liveTrades) {
    const net = Number(row.realizedPnL);
    addToWindow(summary.allTime, 'live', net);
    if (isTodayInEt(row, todayKey)) addToWindow(summary.today, 'live', net);
  }
  for (const row of input.shadowTrades) {
    const net = Number(row.realizedPnL);
    addToWindow(summary.allTime, 'shadow', net);
    if (isTodayInEt(row, todayKey)) addToWindow(summary.today, 'shadow', net);
  }
  for (const row of input.liteTrades) {
    const net = Number(row.netPnlUSD);
    addToWindow(summary.allTime, 'lite', net);
    if (isTodayInEt({ closedAtMs: row.closedAtMs }, todayKey)) addToWindow(summary.today, 'lite', net);
  }

  return summary;
}

// ─── "Why is nothing trading?" explainer ────────────────────────────────────

export interface TradingStatusInput {
  desiredRunning?: boolean | null;
  actual?: string | null;
  stallReason?: string | null;
  cycleCount?: number | null;
  lastCycleAtMs?: number | null;
  sessionTradesCount?: number | null;
  targetSessionTrades?: number | null;
  marketOpen?: boolean | null;
  lastSummary?: {
    quotesRequested?: number;
    quotesTrusted?: number;
    candidatesScanned?: number;
    candidatesEligible?: number;
    entriesExecuted?: number;
    exitsTriggered?: number;
    errors?: string[];
  } | null;
  lastDisposition?: DispositionFunnel | null;
  nowMs?: number;
}

export interface TradingStatusExplainer {
  tone: 'ok' | 'idle' | 'warn' | 'bad';
  headline: string;
  detail: string;
}

const DISPOSITION_LABELS: Partial<Record<AutoTraderDisposition, string>> = {
  REJECTED_LIFECYCLE: 'signal lifecycle',
  REJECTED_EXPIRED: 'expired contract',
  REJECTED_STALE: 'stale price',
  REJECTED_QUOTE: 'no trusted quote/depth',
  REJECTED_LIQUIDITY: 'thin liquidity',
  REJECTED_POLICY: 'score/EV/spread gates',
  REJECTED_BRAIN: 'Brain filter',
  REJECTED_COOLDOWN: 'cooldown',
  REJECTED_RISK: 'portfolio risk',
  REJECTED_CAPACITY: 'capacity',
  REJECTED_EXECUTION: 'execution',
  DUPLICATE_EXISTING_POSITION: 'already open',
  NOT_SELECTED_RANKING: 'ranked below batch cutoff',
  MARKET_SESSION_CLOSED: 'market closed',
  REJECTED_UNCLASSIFIED: 'unclassified'
};

/** Top N disposition reasons, highest first, excluding the ones that are not "blocks". */
export function topDispositionReasons(
  funnel: DispositionFunnel | null | undefined,
  limit = 3
): Array<{ disposition: AutoTraderDisposition; label: string; count: number }> {
  if (!funnel || !funnel.byDisposition) return [];
  return (Object.entries(funnel.byDisposition) as Array<[AutoTraderDisposition, number]>)
    .filter(([key, count]) => count > 0 && key !== 'OPENED' && key !== 'MARKET_SESSION_CLOSED' && !!DISPOSITION_LABELS[key])
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([disposition, count]) => ({ disposition, label: DISPOSITION_LABELS[disposition] as string, count }));
}

/**
 * One plain-English sentence + detail for the operator. Order matters: a stopped
 * executor or a closed market is the real reason, so it is stated before any
 * per-cycle funnel numbers.
 */
export function buildTradingStatusExplainer(input: TradingStatusInput): TradingStatusExplainer {
  const nowMs = input.nowMs ?? Date.now();
  const actual = (input.actual || '').toUpperCase();
  const target = Number(input.targetSessionTrades);
  const sessionTrades = Number(input.sessionTradesCount) || 0;

  if (input.desiredRunning === false || actual === 'STOPPED') {
    return {
      tone: 'idle',
      headline: 'AutoTrader is stopped — no new trades will be taken.',
      detail: 'Press START (SHADOW or LIVE) to resume scanning. Open positions are still managed.'
    };
  }
  if (actual === 'STALLED') {
    return {
      tone: 'bad',
      headline: 'Executor looks stalled.',
      detail: input.stallReason?.trim() || 'No fresh cycle heartbeat. Check the server process and logs.'
    };
  }
  if (actual === 'AWAITING_EXECUTOR') {
    return {
      tone: 'warn',
      headline: 'Waiting for the server executor to take ownership.',
      detail: 'Another instance may still hold the executor lease; entries resume on takeover.'
    };
  }
  if (input.marketOpen === false) {
    return {
      tone: 'idle',
      headline: 'US market is closed — no entries until the next session.',
      detail: 'Open positions are still evaluated for exits. Scanning resumes at the next regular open (09:30 ET).'
    };
  }
  if (Number.isFinite(target) && target > 0 && sessionTrades >= target) {
    return {
      tone: 'idle',
      headline: `Session trade quota reached (${sessionTrades}/${target}).`,
      detail: 'The executor intentionally stops opening new positions. Raise the target in AutoTrader to continue.'
    };
  }
  if (!input.lastCycleAtMs) {
    return {
      tone: 'idle',
      headline: 'The executor has not completed a cycle yet.',
      detail: 'No scan has finished since startup, so there is nothing to report yet.'
    };
  }

  const cycleAgeMs = Math.max(0, nowMs - Number(input.lastCycleAtMs));
  if (cycleAgeMs > 30_000) {
    return {
      tone: 'warn',
      headline: `No completed scan for ${Math.round(cycleAgeMs / 1000)}s.`,
      detail: 'The last cycle is older than the 30s watchdog window. Check that the server process is alive.'
    };
  }

  const entries = Number(input.lastSummary?.entriesExecuted) || 0;
  if (entries > 0) {
    return {
      tone: 'ok',
      headline: `${entries} trade${entries === 1 ? '' : 's'} opened in the last cycle.`,
      detail: `Cycle ${Number(input.cycleCount) || 0} completed ${Math.max(0, Math.round(cycleAgeMs / 1000))}s ago.`
    };
  }

  const scanned = Number(input.lastSummary?.candidatesScanned) || Number(input.lastDisposition?.scanned) || 0;
  const eligible = Number(input.lastSummary?.candidatesEligible) || Number(input.lastDisposition?.eligible) || 0;
  const selected = Number(input.lastDisposition?.selected) || 0;
  const reasons = topDispositionReasons(input.lastDisposition);
  const reasonText = reasons.length > 0
    ? reasons.map((r) => `${r.label} ×${r.count}`).join(', ')
    : '';

  if (scanned === 0) {
    return {
      tone: 'idle',
      headline: 'Scanner produced no candidates in the last cycle.',
      detail: reasonText
        ? `Blocks: ${reasonText}.`
        : 'No fresh signals passed the scan stage. This is normal on quiet or illiquid windows.'
    };
  }
  if (eligible === 0) {
    return {
      tone: 'idle',
      headline: `No trade: 0 of ${scanned} scanned candidates passed the entry gates.`,
      detail: reasonText ? `Top blocks: ${reasonText}.` : 'Every candidate was filtered before ranking.'
    };
  }
  if (selected === 0 && input.lastDisposition) {
    return {
      tone: 'idle',
      headline: `No trade: ${eligible} eligible candidate${eligible === 1 ? '' : 's'} but none selected.`,
      detail: reasonText ? `Top blocks: ${reasonText}.` : 'Ranking or capacity kept them out of this cycle.'
    };
  }
  return {
    tone: reasonText ? 'idle' : 'ok',
    headline: `No trade: ${eligible} eligible, ${selected} selected, 0 opened.`,
    detail: reasonText ? `Top blocks: ${reasonText}.` : 'Selected candidates did not reach an executable fill this cycle.'
  };
}
