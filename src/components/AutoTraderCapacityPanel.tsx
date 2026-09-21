import React from 'react';
import type { ShadowCapacityReport } from '../utils/autoTraderCapacityReport';
import { getAutoTraderDiagnostics, type AutoTraderDiagnosticsSummary } from '../utils/autoTraderDiagnostics';
import {
  getStrategyAttributionSummary,
  classifyAttributionGap,
  type StrategyAttributionSummary
} from '../utils/strategyAttributionDiagnostics';

interface AutoTraderCapacityPanelProps {
  report: ShadowCapacityReport;
}

const BLOCK_LABELS: Record<string, string> = {
  missing_quote: 'quote',
  missing_token: 'token',
  stale_quote: 'stale',
  missing_ltp: 'LTP',
  missing_bid_ask_depth: 'bid/ask',
  insufficient_executable_depth: 'depth',
  missing_volume: 'volume',
  missing_oi: 'OI',
  invalid_quantity: 'qty',
  missing_lot_size: 'lot',
  expired_discarded: 'expired',
  quota: 'quota',
  capacity_open_position: 'capacity',
  portfolio_risk_governor: 'risk',
  live_only_risk_gate: 'live-gate',
  strategy_filter: 'strategy',
  already_open: 'open',
  entry_in_flight: 'pending',
  cooldown: 'cooldown',
  other: 'other'
};

/**
 * Compact, read-only Shadow capacity + diagnostics panel. Shows exactly WHY the
 * AutoTrader is (or is not) trading: open automated Shadow positions vs capacity,
 * session quota remaining, portfolio heat when known, and the top rejection
 * categories from the latest scan. Never alters trading or risk settings.
 */
export const AutoTraderCapacityPanel: React.FC<AutoTraderCapacityPanelProps> = ({ report }) => {
  const diagnostics: AutoTraderDiagnosticsSummary | null = getAutoTraderDiagnostics();
  const attribution: StrategyAttributionSummary | null = getStrategyAttributionSummary();
  const r = report;

  const quotaText = r.remainingQuota === null ? `∞ / target ${r.targetSessionTrades ?? 1}` : `${r.remainingQuota} left / ${r.targetSessionTrades}`;
  const slotsText = r.mode === 'LIVE'
    ? `${r.openShadowTotal}/${r.configuredCapacity} LIVE`
    : `AUTO ${r.openAutomatedShadow}/${r.configuredCapacity} · book ${r.openShadowTotal}/${r.maxShadowBook}`;
  const heatText = r.heatPct === null ? '—' : `${r.heatPct.toFixed(1)}% / max ${r.maxHeatPct}%`;

  const style = r.capacityEligible
    ? 'border-emerald-500/40 text-emerald-300'
    : 'border-amber-500/40 text-amber-300';

  return (
    <div className={`border rounded px-2 py-1 text-[10px] leading-tight space-y-0.5 whitespace-nowrap ${style}`}>
      <div className="flex items-center gap-2">
        <span className="font-black uppercase tracking-wider">Capacity</span>
        <span className="font-mono">{slotsText}</span>
      </div>
      <div className="flex items-center gap-2 text-gray-300">
        <span className="font-mono">⚡ {quotaText}</span>
        <span className="font-mono" title="Portfolio heat">🔥 {heatText}</span>
      </div>
      {!r.capacityEligible && r.capacityReason && (
        <div className="font-mono text-amber-300" title="Capacity block reason">
          ⛔ {r.capacityReason}
        </div>
      )}
      {diagnostics && diagnostics.observed > 0 && (
        <div className="font-mono text-gray-400" title="Latest scan diagnostics">
          scan: {diagnostics.observed} seen · {diagnostics.eligible} eligible · blocked [
          {Object.entries(diagnostics.blockedBy)
            .filter(([, n]) => (n ?? 0) > 0)
            .slice(0, 5)
            .map(([k, n]) => `${BLOCK_LABELS[k] || k} ${n}`)
            .join(', ')}]
        </div>
      )}
      {attribution && attribution.candidates > 0 && (() => {
        const gap = classifyAttributionGap(attribution);
        const top = Object.entries(attribution.selectedByStrategy)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([v, n]) => `${v} ${n}`)
          .join(', ');
        const gapColor = gap === 'DATA_GAP' ? 'text-rose-300' : gap === 'STRICT_RULES' ? 'text-amber-300' : 'text-gray-400';
        return (
          <div className="font-mono text-gray-400" title="Strategy attribution: candles valid vs unstrategized (data-gap vs strict-rules)">
            <span className={gapColor}>attr: {gap}</span>
            {' · '}candles {attribution.validCandleCandidates}/{attribution.candidates}
            {' · '}named {attribution.strategizedCandidates}
            {' · '}fallback {attribution.unstrategizedCandidates}
            {top ? <span className="block truncate">top: {top}</span> : null}
          </div>
        );
      })()}
    </div>
  );
};
