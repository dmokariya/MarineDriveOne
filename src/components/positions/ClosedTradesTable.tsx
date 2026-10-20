import React from 'react';
import { QuantTradeRecord } from '../../utils/quantMemory';
import { computeProfitCaptureRatioPct } from '../../utils/exitRetentionStudy';
import { deriveClosedTradeBadges, TradeBadges } from './TradeBadges';
import { useCanonicalEvidence } from '../../hooks/useCanonicalEvidence';
import { CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';

/** N/A for missing/legacy excursion data — never fabricate a value. */
const fmtExcursion = (value: number | null | undefined, digits = 2, prefix = '', suffix = ''): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return `${prefix}${value.toFixed(digits)}${suffix}`;
};

interface ClosedTradesTableProps {
  todayTradesForBook: QuantTradeRecord[];
  totalGrossPnL: number;
  totalCostsToday: number;
  totalRealizedPnL: number;
  totalSlippageToday: number;
  totalCapitalInvestedToday: number;
  showClosedToday: boolean;
  setShowClosedToday: (show: boolean) => void;
  bookFilter: 'ALL' | 'REAL_KITE' | 'SHADOW_QUANT';
}

const ClosedTradesTableBase: React.FC<ClosedTradesTableProps> = ({
  todayTradesForBook,
  totalGrossPnL,
  totalCostsToday,
  totalRealizedPnL,
  totalSlippageToday,
  totalCapitalInvestedToday,
  showClosedToday,
  setShowClosedToday,
  bookFilter
}) => {
  const { outcomes: canonicalOutcomes } = useCanonicalEvidence();
  const outcomesById = new Map((canonicalOutcomes ?? []).slice(0, 3000).map((o) => [o.id, o]));
  const returnOnCapitalPct = totalCapitalInvestedToday > 0 ? (totalRealizedPnL / totalCapitalInvestedToday) * 100 : 0;
  return (
    <div className="bg-[#0A0B0E] border border-gray-800 rounded p-3 space-y-2 mt-4">
      <div
        onClick={() => setShowClosedToday(!showClosedToday)}
        className="flex items-center justify-between cursor-pointer text-xs font-bold text-gray-300 hover:text-white select-none"
      >
        <div className="flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span className="uppercase tracking-wider">
            Today's Closed Trades ({todayTradesForBook.length})
          </span>
          <span className="text-[10px] text-gray-400 font-normal">
            • Capital: ${totalCapitalInvestedToday.toFixed(2)} • Return: <span className={returnOnCapitalPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{returnOnCapitalPct >= 0 ? '+' : ''}{returnOnCapitalPct.toFixed(2)}%</span> • Gross: ${totalGrossPnL.toFixed(2)} • Fees: ${totalCostsToday.toFixed(2)} • Slippage: ${totalSlippageToday.toFixed(2)}
          </span>
        </div>
        <div className="flex items-center space-x-2">
          <span className={`text-xs font-black ${totalRealizedPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            Net Realized: {totalRealizedPnL >= 0 ? '+' : ''}${totalRealizedPnL.toFixed(2)}
          </span>
          {showClosedToday ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
        </div>
      </div>

      {showClosedToday && (
        <div className="pt-2">
          {todayTradesForBook.length === 0 ? (
            <div className="p-4 text-center text-[10.5px] text-gray-500">
              No trades closed yet today in {bookFilter === 'REAL_KITE' ? 'Real Alpaca' : bookFilter === 'SHADOW_QUANT' ? 'Shadow' : 'Combined'} Book.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="bg-[#111827] text-gray-400 text-[9.5px] uppercase border-b border-gray-800">
                    <th className="p-2">Symbol</th>
                    <th className="p-2">Verification</th>
                    <th className="p-2">Mode & Origin</th>
                    <th className="p-2">Qty</th>
                    <th className="p-2">Capital</th>
                    <th className="p-2">Buy / Entry</th>
                    <th className="p-2">Sell / Exit</th>
                    <th className="p-2">Slippage</th>
                    <th className="p-2">Gross P&L</th>
                    <th className="p-2">Taxes & Costs</th>
                    <th className="p-2">Net Realized</th>
                    <th className="p-2 text-amber-300" title="Maximum Favourable Excursion (peak unrealized profit)">MFE $</th>
                    <th className="p-2 text-amber-300">MFE %</th>
                    <th className="p-2 text-amber-300">MFE R</th>
                    <th className="p-2 text-rose-300" title="Maximum Adverse Excursion (peak unrealized drawdown)">MAE $</th>
                    <th className="p-2 text-rose-300">MAE %</th>
                    <th className="p-2 text-rose-300">MAE R</th>
                    <th className="p-2 text-cyan-300" title="Realized gross P&L as a % of maximum favourable P&L">Capture %</th>
                    <th className="p-2">Exit Reason</th>
                    <th className="p-2 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60 font-mono">
                  {todayTradesForBook.map((t, idx) => {
                    const isWin = t.realizedPnL >= 0;
                    const badges = deriveClosedTradeBadges(t, outcomesById.get(t.id));
                    const isBrokerVerified = Boolean(
                      t.brokerOrderId &&
                      t.fillPrice &&
                      t.fillPrice > 0 &&
                      t.quoteSource &&
                      t.closedAtTime &&
                      t.tradingMode === 'LIVE'
                    );
                    const status = isBrokerVerified
                      ? 'Broker-confirmed'
                      : badges.verifiedShadow
                      ? 'Verified Shadow'
                      : t.tradingMode === 'LIVE'
                      ? 'Unverified'
                      : 'Estimated';
                    const badgeStyle = isBrokerVerified
                      ? 'bg-emerald-950 text-emerald-300 border-emerald-500/50'
                      : badges.verifiedShadow
                      ? 'bg-cyan-950 text-cyan-300 border-cyan-500/50'
                      : status === 'Unverified'
                      ? 'bg-amber-950 text-amber-300 border-amber-500/50'
                      : 'bg-purple-950 text-purple-300 border-purple-500/50';

                    // Authoritative excursion data persisted into the canonical record
                    // (capitalProductivityMetrics). Legacy/absent data shows N/A.
                    const cpm = t.capitalProductivityMetrics;
                    const profitCapturePct = computeProfitCaptureRatioPct(cpm?.MFE_INR ?? null, t.grossPnL);

                    return (
                      <tr key={t.id || idx} className="hover:bg-gray-900/40">
                        <td className="p-2 font-bold text-white">
                          <div>{t.symbol}</div>
                          {t.strategyVersion && (
                            <div className="text-[8px] text-cyan-400 font-sans">{t.strategyVersion}</div>
                          )}
                        </td>
                        <td className="p-2">
                          <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${badgeStyle}`} title={t.brokerOrderId ? `Broker Order #${t.brokerOrderId}` : 'Awaiting broker settlement reconciliation'}>
                            {status}
                          </span>
                        </td>
                        <td className="p-2">
                          <div className="flex items-center space-x-1">
                            <span className={`px-1 py-0.2 rounded text-[8.5px] font-black ${
                              t.tradingMode === 'LIVE' ? 'bg-red-900/60 text-red-300' : 'bg-purple-900/60 text-purple-300'
                            }`}>
                              {t.tradingMode === 'LIVE' ? '🔴 LIVE' : '🟣 SHADOW'}
                            </span>
                            <span className="text-[8px] px-1 py-0.2 rounded bg-gray-800 text-gray-400">
                              {t.origin || 'MANUAL'}
                            </span>
                          </div>
                          <TradeBadges model={badges} className="mt-1" />
                        </td>
                        <td className="p-2 text-gray-300">{t.quantity}</td>
                        <td className="p-2 text-gray-200 font-bold">${(t.entryPrice * t.quantity).toFixed(2)}</td>
                        <td className="p-2 text-gray-300">${t.entryPrice.toFixed(2)}</td>
                        <td className="p-2 text-gray-300">${t.exitPrice.toFixed(2)}</td>
                        <td className="p-2 text-[10px]">
                          <span className={`${t.slippageIncurred > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {t.slippageIncurred > 0 ? `$${t.slippageIncurred.toFixed(2)}` : '$0.00'}
                          </span>
                        </td>
                        <td className={`p-2 font-bold ${t.grossPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.grossPnL >= 0 ? '+' : ''}${t.grossPnL.toFixed(2)}
                        </td>
                        <td className="p-2 text-blue-400">${t.transactionCosts.toFixed(2)}</td>
                        <td className={`p-2 font-black ${isWin ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isWin ? '+' : ''}${t.realizedPnL.toFixed(2)} ({t.realizedPnLPct >= 0 ? '+' : ''}{t.realizedPnLPct.toFixed(1)}%)
                        </td>
                        <td className="p-2 text-amber-300">{fmtExcursion(cpm?.MFE_INR, 2, '$')}</td>
                        <td className="p-2 text-amber-300">{fmtExcursion(cpm?.MFE_PCT, 2, '', '%')}</td>
                        <td className="p-2 text-amber-300">{fmtExcursion(cpm?.MFE_R, 2)}</td>
                        <td className="p-2 text-rose-300">{fmtExcursion(cpm?.MAE_INR, 2, '$')}</td>
                        <td className="p-2 text-rose-300">{fmtExcursion(cpm?.MAE_PCT, 2, '', '%')}</td>
                        <td className="p-2 text-rose-300">{fmtExcursion(cpm?.MAE_R, 2)}</td>
                        <td className="p-2 text-cyan-300 font-bold">{fmtExcursion(profitCapturePct, 1, '', '%')}</td>
                        <td className="p-2 text-[10px] text-gray-400">{t.exitReason}</td>
                        <td className="p-2 text-right text-[10px] text-gray-400">{t.closedAtTime}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// PERF-003: pure presentation leaf — memoized against unrelated parent re-renders.
export const ClosedTradesTable = React.memo(ClosedTradesTableBase);
