// src/components/PortfolioSnapshotBar.tsx
// Always-visible portfolio strip: realized P&L for TODAY and ALL TIME across
// every trade book (REAL / SHADOW / LITE), plus a plain-English reason when no
// trade was taken. Display-only — it reads existing journals and the read-only
// server status, and writes nothing.
//
// Verified-only: same `filterVerifiedPnlRows` gate the P&L statement uses, so
// the strip can never show a bigger number than the statement can justify.

import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CircleDollarSign, Clock, PauseCircle } from 'lucide-react';
import type { AutoTraderServerStatus, ServerExecutorStatus } from '../hooks/useAutoTraderServerState';
import { getQuantTradeJournal, type QuantTradeRecord } from '../utils/quantMemory';
import { mergeJournalWithServerOutcomes, mapServerOutcomeToJournalRecord, fetchCanonicalEvidenceOutcomes } from '../utils/serverEvidenceJournal';
import { filterVerifiedPnlRows } from '../utils/verifiedPnlFilter.js';
import { useMarineDriveBrain } from '../hooks/useMarineDriveBrain';
import { useAlpacaConnectionState } from '../hooks/useAlpacaConnectionState';
import {
  buildTradingStatusExplainer,
  summarizePortfolioPnl,
  type PnlBookSummary,
  type PortfolioPnlSummary
} from '../utils/portfolioPnlSummary';

interface PortfolioSnapshotBarProps {
  /** Desired/actual AutoTrader status (owner of desiredRunning/actual/stallReason). */
  serverAutoTrader?: AutoTraderServerStatus | null;
  /** Server executor cycle detail (owner of lastCycleAtMs/lastSummary/dispositions). */
  serverExecutor?: ServerExecutorStatus | null;
  /** Optional override for the regular-session state; omitted = read the canonical server state. */
  marketOpen?: boolean | null;
}

const fmtUSD = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : value > 0 ? '+' : '';
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const toneOf = (value: number): string =>
  value > 0.005 ? 'text-emerald-400' : value < -0.005 ? 'text-rose-400' : 'text-slate-300';

function BookLine({ label, book }: { label: string; book: PnlBookSummary }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-slate-500">{label} </span>
      <span className={toneOf(book.netUSD)}>{fmtUSD(book.netUSD)}</span>
      <span className="text-slate-600"> ({book.trades})</span>
    </span>
  );
}

function WindowBlock({ label, window, verifiedOnly }: { label: string; window: PortfolioPnlSummary['today']; verifiedOnly: boolean }) {
  const winRate = window.total.trades > 0 ? (window.total.wins / window.total.trades) * 100 : 0;
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-slate-500 font-bold">{label}</div>
      <div className={`text-lg sm:text-xl font-black leading-tight ${toneOf(window.total.netUSD)}`}>
        {fmtUSD(window.total.netUSD)}
      </div>
      <div className="text-[10px] text-slate-500">
        {window.total.trades} trade{window.total.trades === 1 ? '' : 's'}
        {window.total.trades > 0 ? ` · ${winRate.toFixed(0)}% win` : ''}
        {verifiedOnly ? ' · verified' : ''}
      </div>
      <div className="text-[10px] flex flex-wrap gap-x-2 mt-0.5">
        <BookLine label="Live" book={window.live} />
        <BookLine label="Shadow" book={window.shadow} />
        <BookLine label="Lite" book={window.lite} />
      </div>
    </div>
  );
}

const TONE_STYLES: Record<string, string> = {
  ok: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
  idle: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
  warn: 'text-amber-300 border-amber-500/40 bg-amber-500/10',
  bad: 'text-rose-300 border-rose-500/40 bg-rose-500/10'
};

export const PortfolioSnapshotBar: React.FC<PortfolioSnapshotBarProps> = ({ serverAutoTrader, serverExecutor, marketOpen }) => {
  const [serverOutcomes, setServerOutcomes] = useState<QuantTradeRecord[]>([]);
  const [tick, setTick] = useState(0);
  const { snapshot: brainSnapshot } = useMarineDriveBrain(true);
  // Same canonical session the header reads; `state` is the regular-session
  // bucket, so only 'OPEN' means 09:30–16:00 ET. Unknown never claims anything.
  const connection = useAlpacaConnectionState();
  const resolvedMarketOpen = marketOpen !== undefined
    ? marketOpen
    : connection?.market?.state
      ? connection.market.state === 'OPEN'
      : null;

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const rows = await fetchCanonicalEvidenceOutcomes(6000, 30_000);
      if (cancelled) return;
      setServerOutcomes(rows.map(mapServerOutcomeToJournalRecord));
      setTick((n) => n + 1);
    };
    void load();
    const timer = setInterval(() => { void load(); }, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const tradeJournal = useMemo(
    () => mergeJournalWithServerOutcomes(getQuantTradeJournal(), serverOutcomes),
    // `tick` refreshes the local journal on the same cadence as the server rows.
    [serverOutcomes, tick]
  );

  const liveTrades = useMemo(
    () => filterVerifiedPnlRows(tradeJournal.filter((t) => t.tradingMode === 'LIVE')),
    [tradeJournal]
  );
  const shadowTrades = useMemo(
    () => filterVerifiedPnlRows(tradeJournal.filter((t) => t.tradingMode === 'SHADOW' || !t.tradingMode)),
    [tradeJournal]
  );
  const liteTrades = useMemo(
    () => (brainSnapshot?.liteBook?.closed ?? []).map((c) => ({
      netPnlUSD: Number(c.netPnlUSD) || 0,
      closedAtMs: Number(c.closedAtMs) || 0
    })),
    [brainSnapshot]
  );

  const summary = useMemo(
    () => summarizePortfolioPnl({ liveTrades, shadowTrades, liteTrades }),
    [liveTrades, shadowTrades, liteTrades]
  );

  const explainer = useMemo(() => buildTradingStatusExplainer({
    desiredRunning: serverAutoTrader?.desiredRunning ?? null,
    actual: serverAutoTrader?.actual ?? null,
    stallReason: serverAutoTrader?.stallReason ?? null,
    cycleCount: serverExecutor?.cycleCount ?? null,
    lastCycleAtMs: serverExecutor?.lastCycleAtMs ?? null,
    sessionTradesCount: serverExecutor?.sessionTradesCount ?? null,
    targetSessionTrades: serverExecutor?.targetSessionTrades ?? null,
    marketOpen: resolvedMarketOpen,
    lastSummary: serverExecutor?.lastSummary ?? null,
    lastDisposition: serverExecutor?.lastDisposition ?? null
  }), [serverAutoTrader, serverExecutor, resolvedMarketOpen]);

  const noTradesToday = summary.today.total.trades === 0;
  const StatusIcon = explainer.tone === 'bad' || explainer.tone === 'warn'
    ? AlertTriangle
    : explainer.tone === 'idle'
      ? PauseCircle
      : Activity;

  return (
    <section
      aria-label="Portfolio realized P&L and trading status"
      className="bg-[#0B0F19] border border-gray-800 rounded-xl px-3 sm:px-4 py-2.5 shadow-md font-mono"
    >
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-6">
        <div className="flex items-center gap-2 shrink-0">
          <CircleDollarSign className="w-4 h-4 text-slate-400" />
          <div>
            <div className="text-[10px] uppercase tracking-wide text-slate-500 font-bold">Portfolio P&amp;L</div>
            <div className="text-[9px] text-slate-600">realized · all books</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:gap-8 shrink-0">
          <WindowBlock label="Today" window={summary.today} verifiedOnly />
          <WindowBlock label="All time" window={summary.allTime} verifiedOnly />
        </div>

        <div className={`flex-1 min-w-0 rounded-lg border px-3 py-2 ${TONE_STYLES[explainer.tone] || TONE_STYLES.idle}`}>
          <div className="flex items-start gap-2">
            <StatusIcon className="w-4 h-4 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] sm:text-xs font-bold leading-snug">
                {noTradesToday && explainer.tone === 'ok' ? 'No trade yet today — ' : ''}
                {explainer.headline}
              </div>
              <div className="text-[10px] opacity-80 leading-snug break-words">{explainer.detail}</div>
            </div>
          </div>
        </div>

        <div className="hidden xl:flex items-center gap-1 text-[9px] text-slate-600 shrink-0">
          <Clock className="w-3 h-3" />
          <span>{serverAutoTrader?.actual || 'NO STATUS'}</span>
        </div>
      </div>
    </section>
  );
};
