import React, { useMemo, useState } from 'react';
import { Brain, RefreshCw, AlertTriangle, ChevronRight } from 'lucide-react';
import { useMarineDriveBrain } from '../hooks/useMarineDriveBrain.js';
import { explainBrainEvent, type BrainEvent, type BrainStrategyEvaluation, type BrainSnapshot } from '../utils/marineDriveBrain.js';
import type { BrainDiagnostics, BrainDiagVerdict } from '../utils/marineDriveBrainDiagnostics.js';
import type { LiteComparison } from '../utils/marineDriveLiteComparison.js';

function fmtR(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}R`;
}
function fmtUsd(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `$${n.toFixed(2)}`;
}
function fmtPct(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(1)}%`;
}
function fmtPf(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (!Number.isFinite(n)) return '∞';
  return n.toFixed(2);
}

const STATE_TONE: Record<string, string> = {
  PROMOTED: 'text-positive',
  PROBATION: 'text-accent',
  EXPLORING: 'text-muted',
  DETERIORATING: 'text-warning',
  DEMOTED: 'text-negative',
  DISABLED: 'text-muted'
};

export const BrainScreen: React.FC = () => {
  const { snapshot, loading, error, refresh } = useMarineDriveBrain(true);
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const [openStrategy, setOpenStrategy] = useState<string | null>(null);

  const healthLabel = snapshot?.health === 'HEALTHY' ? 'AUTONOMOUS / HEALTHY' : snapshot?.health === 'PAUSED' ? 'AUTONOMOUS CHANGES PAUSED' : snapshot?.health === 'DEGRADED' ? 'LEARNING DEGRADED' : '—';
  const events = snapshot?.events ?? [];
  const strategies = snapshot?.strategies ?? [];
  const selectedEvent = useMemo(() => events.find((e) => e.id === openEvent) ?? null, [events, openEvent]);
  const selectedStrategy = useMemo(() => strategies.find((s) => s.strategyVersion === openStrategy) ?? null, [strategies, openStrategy]);

  return (
    <div className="space-y-3 font-mono text-xs text-ink animate-in fade-in duration-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center space-x-2">
          <Brain className="w-4 h-4 text-accent" />
          <span className="font-extrabold uppercase">Brain</span>
          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${snapshot?.health === 'HEALTHY' ? 'bg-positive/15 text-positive' : 'bg-warning/15 text-warning'}`}>{healthLabel}</span>
          <span className="text-muted">{snapshot?.version ?? 'MD_BRAIN_V1'}</span>
        </div>
        <button type="button" onClick={() => void refresh()} className="inline-flex items-center gap-1 px-2 py-1 border border-border rounded text-[10px] uppercase">
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded border border-negative/40 bg-negative/10 p-2 text-negative flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5" /> {error}
        </div>
      )}

      {snapshot?.health !== 'HEALTHY' && snapshot?.healthReason && (
        <div className="rounded border border-warning/40 bg-warning/10 p-2 text-warning">{snapshot.healthReason}</div>
      )}

      <section className="rounded border border-border bg-surface p-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[10px]">
        <Stat label="Observed" value={String(snapshot?.observedStrategies ?? '—')} />
        <Stat label="Promoted" value={String(snapshot?.counts?.PROMOTED ?? 0)} />
        <Stat label="Probation" value={String(snapshot?.counts?.PROBATION ?? 0)} />
        <Stat label="Deteriorating" value={String(snapshot?.counts?.DETERIORATING ?? 0)} />
        <Stat label="Demoted" value={String(snapshot?.counts?.DEMOTED ?? 0)} />
        <Stat label="Disabled" value={String(snapshot?.counts?.DISABLED ?? 0)} />
        <Stat label="Trusted N" value={String(snapshot?.trustedOutcomes ?? '—')} />
        <Stat label="Decisions today" value={String(snapshot?.decisionsToday ?? '—')} />
        <Stat label="Accepted today" value={String(snapshot?.tradesAcceptedToday ?? '—')} />
        <Stat label="Rejected today" value={String(snapshot?.tradesRejectedToday ?? '—')} />
        <Stat label="Evidence store" value={snapshot?.evidenceStoreHealth ?? '—'} />
      </section>
      <p className="text-[10px] text-muted">LIVE remains human-controlled. Brain liveAutonomous={String(snapshot?.liveAutonomous ?? false)}. Next evaluation: {snapshot?.nextEvaluation ?? '—'}</p>

      {snapshot?.books && <BooksStrip books={snapshot.books} />}
      {snapshot?.liteComparison && <LiteCompareStrip comparison={snapshot.liteComparison} />}
      {snapshot?.liteBook && <LiteBookPanel book={snapshot.liteBook} />}

      {snapshot?.diagnostics && <DiagnosticsBlock diagnostics={snapshot.diagnostics} />}

      <section className="rounded border border-border bg-surface p-3 space-y-2">
        <h2 className="text-xs font-extrabold uppercase">Decision stream</h2>
        {events.length === 0 && <p className="text-muted text-[10px]">No Brain decisions recorded yet.</p>}
        <ul className="divide-y divide-border max-h-72 overflow-auto">
          {events.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setOpenEvent(openEvent === e.id ? null : e.id)} className="w-full text-left py-1.5 flex items-center gap-2 hover:bg-background/60">
                <ChevronRight className={`w-3 h-3 ${openEvent === e.id ? 'rotate-90' : ''}`} />
                <span className="text-muted tabular-nums">{new Date(e.atMs).toISOString().slice(11, 19)}</span>
                <span className="font-bold">{e.kind}</span>
                <span>{e.symbol ?? e.strategyVersion ?? ''}</span>
                <span className="text-muted truncate">{e.reason}</span>
              </button>
            </li>
          ))}
        </ul>
        {selectedEvent && <EventDetail event={selectedEvent} />}
      </section>

      <section className="rounded border border-border bg-surface p-3 space-y-2">
        <h2 className="text-xs font-extrabold uppercase">Strategy control</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-muted uppercase text-left">
                {['Strategy', 'State', 'Trades', 'Eff N', 'Win %', 'Net P&L', 'E', 'PF', 'DD', 'Trend', 'Alloc', 'Last', 'Next'].map((h) => (
                  <th key={h} className="px-1 py-1 font-bold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s.strategyVersion} className="border-t border-border/60 cursor-pointer hover:bg-background/60" onClick={() => setOpenStrategy(openStrategy === s.strategyVersion ? null : s.strategyVersion)}>
                  <td className="px-1 py-1">{s.strategyVersion}</td>
                  <td className={`px-1 py-1 font-bold ${STATE_TONE[s.state] || ''}`}>{s.state}</td>
                  <td className="px-1 py-1 tabular-nums">{s.evidence.trades}</td>
                  <td className="px-1 py-1 tabular-nums">{s.evidence.effectiveN}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtPct(s.evidence.winRatePct)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtUsd(s.evidence.netPnlUSD)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtR(s.evidence.expectancyR)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtPf(s.evidence.profitFactor)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtR(s.evidence.maxDrawdownR)}</td>
                  <td className="px-1 py-1">{s.evidence.deterioration}</td>
                  <td className="px-1 py-1 tabular-nums">{s.allocation.toFixed(2)}</td>
                  <td className="px-1 py-1">{s.action}</td>
                  <td className="px-1 py-1">{s.next.find((n) => !n.satisfied)?.to ?? s.next[0]?.to ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selectedStrategy && <StrategyDetail row={selectedStrategy} />}
      </section>
    </div>
  );
};

const winPct = (m: { trades: number; wins: number }): string =>
  m.trades > 0 ? fmtPct((m.wins / m.trades) * 100) : '—';

const LiteCompareStrip: React.FC<{ comparison: LiteComparison }> = ({ comparison }) => {
  const rows: Array<[string, string, string, string]> = [
    ['Trades', String(comparison.full.trades), String(comparison.lite.trades), String(comparison.other.trades)],
    ['Win %', winPct(comparison.full), winPct(comparison.lite), winPct(comparison.other)],
    ['Net P&L', fmtUsd(comparison.full.netPnlUSD), fmtUsd(comparison.lite.netPnlUSD), fmtUsd(comparison.other.netPnlUSD)],
    ['Expectancy', fmtUsd(comparison.full.netExpectancyUSD), fmtUsd(comparison.lite.netExpectancyUSD), fmtUsd(comparison.other.netExpectancyUSD)],
    ['Profit factor', fmtPf(comparison.full.profitFactor), fmtPf(comparison.lite.profitFactor), fmtPf(comparison.other.profitFactor)],
    ['Max drawdown', fmtUsd(comparison.full.maxDrawdownUSD), fmtUsd(comparison.lite.maxDrawdownUSD), fmtUsd(comparison.other.maxDrawdownUSD)]
  ];
  return (
    <section className="rounded border border-border bg-surface p-3 space-y-2">
      <h2 className="text-xs font-extrabold uppercase">LITE_V1 vs FULL — retrospective (from FULL evidence)</h2>
      <p className="text-[10px] text-muted">RESEARCH ONLY · mayAlterTrading={String(comparison.mayAlterTrading)} · LITE share {fmtPct(comparison.liteSharePct)} of trusted trades · trusted N={comparison.trustedOutcomes}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-[10px]">
          <thead>
            <tr className="text-muted uppercase text-left">
              <th className="px-1 py-1">Metric</th>
              <th className="px-1 py-1">FULL</th>
              <th className="px-1 py-1">LITE</th>
              <th className="px-1 py-1">OTHER</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, f, l, o]) => (
              <tr key={label} className="border-t border-border/60">
                <td className="px-1 py-1 text-muted">{label}</td>
                <td className="px-1 py-1 tabular-nums">{f}</td>
                <td className="px-1 py-1 tabular-nums">{l}</td>
                <td className="px-1 py-1 tabular-nums">{o}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {comparison.byLiteStrategy.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-muted uppercase text-left">
                <th className="px-1 py-1">LITE strategy</th>
                <th className="px-1 py-1">Trades</th>
                <th className="px-1 py-1">Win %</th>
                <th className="px-1 py-1">Net P&L</th>
                <th className="px-1 py-1">Expectancy</th>
              </tr>
            </thead>
            <tbody>
              {comparison.byLiteStrategy.map((r) => (
                <tr key={r.strategyVersion} className="border-t border-border/60">
                  <td className="px-1 py-1">{r.strategyVersion}</td>
                  <td className="px-1 py-1 tabular-nums">{r.metrics.trades}</td>
                  <td className="px-1 py-1 tabular-nums">{winPct(r.metrics)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtUsd(r.metrics.netPnlUSD)}</td>
                  <td className="px-1 py-1 tabular-nums">{fmtUsd(r.metrics.netExpectancyUSD)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[10px] text-muted">{comparison.note}</p>
    </section>
  );
};

type BooksView = NonNullable<BrainSnapshot['books']>;

const BooksStrip: React.FC<{ books: BooksView }> = ({ books }) => {
  const Book = ({ label, running }: { label: string; running: boolean }) => (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}</span>
      <span className={running ? 'text-positive' : 'text-muted'}>●</span>
      <span className={running ? 'text-positive' : 'text-muted'}>{running ? 'RUNNING' : 'STOPPED'}</span>
    </span>
  );
  return (
    <section className="rounded border border-border bg-surface p-2 flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wide">
      <Book label="FULL" running={books.full.running} />
      <span className="text-muted">|</span>
      <Book label="LITE" running={books.lite.running} />
      <span className="text-[10px] font-normal normal-case text-muted">same market snapshot · LITE_V1 separate book &amp; P&amp;L · SHADOW only · never affects FULL · no LIVE orders</span>
    </section>
  );
};

type LiteBookView = NonNullable<BrainSnapshot['liteBook']>;

const LiteBookPanel: React.FC<{ book: LiteBookView }> = ({ book }) => {
  const compareRows: Array<[string, string, string]> = [
    ['Trades', String(book.fullMetrics.trades), String(book.metrics.trades)],
    ['Win %', winPct(book.fullMetrics), winPct(book.metrics)],
    ['Net P&L', fmtUsd(book.fullMetrics.netPnlUSD), fmtUsd(book.metrics.netPnlUSD)],
    ['Expectancy', fmtUsd(book.fullMetrics.netExpectancyUSD), fmtUsd(book.metrics.netExpectancyUSD)],
    ['Profit factor', fmtPf(book.fullMetrics.profitFactor), fmtPf(book.metrics.profitFactor)],
    ['Max drawdown', fmtUsd(book.fullMetrics.maxDrawdownUSD), fmtUsd(book.metrics.maxDrawdownUSD)]
  ];
  return (
    <section className="rounded border border-border bg-surface p-3 space-y-2">
      <h2 className="text-xs font-extrabold uppercase">LITE_V1 live book (runs alongside FULL)</h2>
      <p className="text-[10px] text-muted">
        {book.running ? 'RUNNING' : book.enabled ? 'ENABLED · waiting for FULL' : 'disabled (MARINEDRIVE_LITE_BOOK=0)'} · open {book.openCount} · closed {book.closedCount} · last cycle {book.lastCycleAtMs ? new Date(book.lastCycleAtMs).toISOString().slice(11, 19) : '—'} · RESEARCH ONLY (separate durable doc, never enters FULL learning)
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-[10px]">
          <thead>
            <tr className="text-muted uppercase text-left"><th className="px-1 py-1">Metric</th><th className="px-1 py-1">FULL (evidence)</th><th className="px-1 py-1">LITE (live book)</th></tr>
          </thead>
          <tbody>
            {compareRows.map(([label, f, l]) => (
              <tr key={label} className="border-t border-border/60"><td className="px-1 py-1 text-muted">{label}</td><td className="px-1 py-1 tabular-nums">{f}</td><td className="px-1 py-1 tabular-nums">{l}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Both traded</span><div className="font-bold tabular-nums">{book.buckets.bothTraded}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Full only</span><div className="font-bold tabular-nums">{book.buckets.fullOnly}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Lite only</span><div className="font-bold tabular-nums">{book.buckets.liteOnly}</div></div>
        <div className="border border-border rounded p-1"><span className="text-muted uppercase">Both rejected</span><div className="font-bold tabular-nums">{book.buckets.bothRejected}</div></div>
      </div>
      {book.positions.length > 0 && (
        <div className="overflow-x-auto">
          <div className="text-[10px] font-bold uppercase">Open LITE positions</div>
          <table className="w-full text-[10px]">
            <thead><tr className="text-muted uppercase text-left">{['Symbol', 'Strategy', 'Dir', 'Qty', 'Entry', 'Now'].map((h) => <th key={h} className="px-1">{h}</th>)}</tr></thead>
            <tbody>
              {book.positions.map((p) => (
                <tr key={p.id} className="border-t border-border/60"><td className="px-1">{p.symbol}</td><td className="px-1">{p.strategyVersion}</td><td className="px-1">{p.direction}</td><td className="px-1 tabular-nums">{p.quantity}</td><td className="px-1 tabular-nums">{fmtUsd(p.entryPrice)}</td><td className="px-1 tabular-nums">{fmtUsd(p.currentPrice)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {book.byStrategy.length > 0 && (
        <div className="overflow-x-auto">
          <div className="text-[10px] font-bold uppercase">LITE by strategy</div>
          <table className="w-full text-[10px]">
            <thead><tr className="text-muted uppercase text-left">{['Strategy', 'Trades', 'Win %', 'Net', 'Expectancy'].map((h) => <th key={h} className="px-1">{h}</th>)}</tr></thead>
            <tbody>
              {book.byStrategy.map((r) => (
                <tr key={r.strategyVersion} className="border-t border-border/60"><td className="px-1">{r.strategyVersion}</td><td className="px-1 tabular-nums">{r.metrics.trades}</td><td className="px-1 tabular-nums">{winPct(r.metrics)}</td><td className="px-1 tabular-nums">{fmtUsd(r.metrics.netPnlUSD)}</td><td className="px-1 tabular-nums">{fmtUsd(r.metrics.netExpectancyUSD)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {book.closed.length > 0 && (
        <div className="overflow-x-auto max-h-48">
          <div className="text-[10px] font-bold uppercase">Recent LITE closes</div>
          <table className="w-full text-[10px]">
            <thead><tr className="text-muted uppercase text-left">{['Time', 'Symbol', 'Strategy', 'Net', 'Exit'].map((h) => <th key={h} className="px-1">{h}</th>)}</tr></thead>
            <tbody>
              {book.closed.slice(0, 12).map((c) => (
                <tr key={c.id} className="border-t border-border/60"><td className="px-1 tabular-nums">{new Date(c.closedAtMs).toISOString().slice(11, 19)}</td><td className="px-1">{c.symbol}</td><td className="px-1">{c.strategyVersion}</td><td className="px-1 tabular-nums">{fmtUsd(c.netPnlUSD)}</td><td className="px-1 text-muted">{c.exitReason}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {book.rejections.length > 0 && (
        <p className="text-[10px] text-muted">Skipped: {book.rejections.slice(0, 6).map((r) => `${r.symbol}:${r.reason}`).join(', ')}{book.rejections.length > 6 ? ' …' : ''}</p>
      )}
    </section>
  );
};

const VERDICT_TONE: Record<BrainDiagVerdict, string> = {
  YES: 'text-ink',
  NO: 'text-ink',
  MIXED: 'text-warning',
  INSUFFICIENT: 'text-muted'
};

const DiagnosticsBlock: React.FC<{ diagnostics: BrainDiagnostics }> = ({ diagnostics }) => (
  <section className="rounded border border-border bg-surface p-3 space-y-2">
    <h2 className="text-xs font-extrabold uppercase">Four questions</h2>
    <p className="text-[10px] text-muted">USED IN DECISION: Q1/Q2/Q3 feed a bounded SHADOW-only rank nudge (≤5 GS, never blocks, never affects LIVE); Q4 damps those nudges when the filter is not improving. mayAlterTrading={String(diagnostics.mayAlterTrading)}</p>
    <Question title="1. Are we entering bad trades?" detail={`${diagnostics.entries.neverFavorable} never-favorable / ${diagnostics.entries.hadFavorable} had MFE / ${diagnostics.entries.unknownMfe} unknown`} verdict={diagnostics.entries.verdict} answer={diagnostics.entries.answer} />
    <Question title="2. Are we ruining good entries with bad exits?" detail={`${diagnostics.exits.giveback} givebacks / ${diagnostics.exits.captured} captured`} verdict={diagnostics.exits.verdict} answer={diagnostics.exits.answer} />
    <Question title="3. Are some strategies only bad under certain conditions?" detail={`${diagnostics.conditions.cohorts} mature strategy×regime×direction×vol×cost cohorts`} verdict={diagnostics.conditions.verdict} answer={diagnostics.conditions.answer} />
    {diagnostics.conditions.worst.length > 0 && (
      <table className="w-full text-[10px]">
        <thead>
          <tr className="text-muted text-left">
            {['Strategy', 'Regime', 'Dir', 'Vol', 'Cost', 'N', 'E'].map((h) => <th key={h} className="px-1">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {diagnostics.conditions.worst.slice(0, 8).map((c) => (
            <tr key={c.key} className="border-t border-border/60">
              <td className="px-1">{c.strategyVersion}</td>
              <td className="px-1">{c.regime}</td>
              <td className="px-1">{c.direction}</td>
              <td className="px-1">{c.volatility}</td>
              <td className="px-1">{c.cost}</td>
              <td className="px-1 tabular-nums">{c.n}</td>
              <td className="px-1 tabular-nums">{fmtUsd(c.expectancyUSD)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
    <Question title="4. Did the filter improve on rejected Shadow opportunities?" detail={`labeled ${diagnostics.filter.labeled}/${diagnostics.filter.total} · missed winners ${fmtPct(diagnostics.filter.missedWinnerRatePct)} · false accepts ${fmtPct(diagnostics.filter.falseAcceptanceRatePct)}`} verdict={diagnostics.filter.verdict} answer={diagnostics.filter.answer} />
  </section>
);

const Question: React.FC<{ title: string; detail: string; verdict: BrainDiagVerdict; answer: string }> = ({ title, detail, verdict, answer }) => (
  <div className="border-t border-border/50 pt-1">
    <div className="font-bold">{title} <span className={VERDICT_TONE[verdict]}>{verdict}</span></div>
    <div>{answer}</div>
    <div className="text-muted">{detail}</div>
  </div>
);

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <div className="text-muted uppercase">{label}</div>
    <div className="font-bold tabular-nums truncate" title={value}>{value}</div>
  </div>
);

const EventDetail: React.FC<{ event: BrainEvent }> = ({ event }) => (
  <div className="rounded border border-border p-2 bg-background space-y-1 text-[10px]">
    <div className="font-bold">{explainBrainEvent(event)}</div>
    <div>USED IN DECISION: {JSON.stringify(event.usedInDecision)}</div>
    <div className="text-muted">RECORDED FOR RESEARCH ONLY: {JSON.stringify(event.researchOnly)}</div>
    <div>Brain version: {event.brainVersion} · book: {event.book} · code: {event.reasonCode}</div>
    {event.next.length > 0 && (
      <ul className="list-disc pl-4">
        {event.next.map((n) => (
          <li key={n.to + n.when}>{n.to}: {n.when} — {n.satisfied ? 'MET' : 'NOT MET'}</li>
        ))}
      </ul>
    )}
  </div>
);

const StrategyDetail: React.FC<{ row: BrainStrategyEvaluation }> = ({ row }) => (
  <div className="rounded border border-border p-2 bg-background space-y-1 text-[10px]">
    <div className="font-bold">{row.strategyVersion} — {row.state}</div>
    <div>{row.reason}</div>
    <div>USED IN DECISION: N={row.evidence.trades} effectiveN={row.evidence.effectiveN} E={fmtR(row.evidence.expectancyR)} PF={fmtPf(row.evidence.profitFactor)} det={row.evidence.deterioration} days={row.evidence.uniqueTradingDays} span={row.evidence.calendarSpanDays} maxDay={row.evidence.maxSingleDayContributionPct}%</div>
    <div className="text-muted">RECORDED FOR RESEARCH ONLY: win%={fmtPct(row.evidence.winRatePct)} DD={fmtR(row.evidence.maxDrawdownR)}</div>
    <div className="uppercase font-bold pt-1">Next possible actions</div>
    <ul className="list-disc pl-4">
      {row.next.map((n) => (
        <li key={n.to}>{n.satisfied ? 'READY' : 'WAIT'} {n.to} if {n.when}</li>
      ))}
    </ul>
  </div>
);

export default BrainScreen;
