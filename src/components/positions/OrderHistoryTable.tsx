import React from 'react';
import { TradeOrder } from '../../types';
import { lookupLiveQuote, calculateRealtimePnL } from '../../utils/quoteLookup';
import { History } from 'lucide-react';

interface OrderHistoryTableProps {
  orders: TradeOrder[];
  quotes: Record<string, any>;
}

const OrderHistoryTableBase: React.FC<OrderHistoryTableProps> = ({
  orders,
  quotes
}) => {
  if (orders.length === 0) {
    return (
      <div className="bg-[#0A0B0E] border border-[#1F2937] rounded p-8 text-center space-y-2">
        <History className="w-8 h-8 text-gray-600 mx-auto" />
        <p className="text-gray-400 font-bold text-xs uppercase">No Order History Yet</p>
        <p className="text-[10px] text-gray-500">
          Executed orders and square-offs will be logged here with complete timestamps and Alpaca execution IDs.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto border border-[#1F2937] rounded">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-[#0A0B0E] text-gray-400 text-[10px] uppercase border-b border-[#1F2937]">
            <th className="p-2.5">Time</th>
            <th className="p-2.5">Order ID & Origin</th>
            <th className="p-2.5">Verification</th>
            <th className="p-2.5">Symbol</th>
            <th className="p-2.5">Side</th>
            <th className="p-2.5">Qty</th>
            <th className="p-2.5">Entry Price</th>
            <th className="p-2.5">Live LTP</th>
            <th className="p-2.5">Live MTM P&L</th>
            <th className="p-2.5 text-right">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1F2937] text-[11px]">
          {orders.map((ord) => {
            const q = lookupLiveQuote(ord.symbol, ord.tradingsymbol, quotes);
            const ltp = q && q.lastPrice > 0 ? q.lastPrice : ord.price;
            const { pnlVal, pnlPct } = calculateRealtimePnL(ord.price, ltp, ord.quantity, ord.side);
            const isExternal = ord.mode === 'LIVE' && ord.ownership !== 'MD';
            const isBrokerVerified = Boolean(
              ord.brokerOrderId &&
              ord.fillPrice &&
              ord.fillPrice > 0 &&
              ord.quoteSource &&
              ord.timestamp &&
              ord.mode === 'LIVE' &&
              !isExternal
            );
            const isVerifiedShadow = Boolean(
              ord.mode === 'SHADOW' &&
              (ord.quoteSource === 'ALPACA_LIVE' || ord.verificationStatus === 'VERIFIED_SHADOW')
            );

            let verificationStatus = 'Estimated';
            let badgeStyle = 'bg-purple-950 text-purple-300 border-purple-500/50';

            if (isExternal) {
              verificationStatus = 'External';
              badgeStyle = 'bg-slate-900 text-slate-300 border-slate-600';
            } else if (isBrokerVerified || ord.verificationStatus === 'BROKER_CONFIRMED') {
              verificationStatus = 'Broker-confirmed';
              badgeStyle = 'bg-emerald-950 text-emerald-300 border-emerald-500/50';
            } else if (isVerifiedShadow || ord.verificationStatus === 'VERIFIED_SHADOW') {
              verificationStatus = 'Verified Shadow';
              badgeStyle = 'bg-cyan-950 text-cyan-300 border-cyan-500/50';
            } else if (ord.mode === 'LIVE') {
              verificationStatus = 'Unverified';
              badgeStyle = 'bg-amber-950 text-amber-300 border-amber-500/50';
            }

            return (
              <tr key={ord.id} className="hover:bg-[#1F2937]/30 transition-colors">
                <td className="p-2.5 text-gray-400 text-[10px]">{ord.timestamp}</td>
                <td className="p-2.5 text-[10px]">
                  <div className="text-blue-400 font-bold font-mono">{ord.id}</div>
                  <div className="flex items-center space-x-1 mt-0.5">
                    <span className="text-[8px] px-1 py-0.2 rounded bg-gray-800 text-gray-300 font-mono">
                      {ord.origin || 'AUTO'}
                    </span>
                    {isExternal && (
                      <span
                        className="text-[8px] px-1 py-0.2 rounded bg-slate-800 text-slate-300 font-mono"
                        title="Not opened by MarineDrive; shared Alpaca account. Excluded from learning."
                      >
                        EXTERNAL
                      </span>
                    )}
                    {ord.entryOrderId && (
                      <span className="text-[7.5px] text-cyan-400 font-mono">Reconciled: {ord.entryOrderId}</span>
                    )}
                  </div>
                </td>
                <td className="p-2.5">
                  <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${badgeStyle}`}>
                    {verificationStatus}
                  </span>
                </td>
                <td className="p-2.5 font-bold text-white">
                  <div>{ord.symbol}</div>
                  {ord.mode && (
                    <span className={`text-[8.5px] px-1 py-0.2 rounded font-black ${ord.mode === 'SHADOW' ? 'bg-blue-900/60 text-blue-300' : 'bg-emerald-900/60 text-emerald-300'}`}>
                      {ord.mode}
                    </span>
                  )}
                </td>
                <td className="p-2.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                      ord.side === 'BUY' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-red-500/20 text-red-400 border border-red-500/30'
                    }`}
                  >
                    {ord.side}
                  </span>
                </td>
                <td className="p-2.5 font-bold text-gray-200">{ord.quantity} Qty</td>
                <td className="p-2.5 text-gray-300 font-bold">${ord.price.toFixed(2)}</td>
                <td className="p-2.5 text-blue-300 font-bold font-mono">
                  {q && q.lastPrice > 0 ? (
                    <div className="flex items-center space-x-1">
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-cyan-500"></span>
                      </span>
                      <span>${ltp.toFixed(2)}</span>
                    </div>
                  ) : (
                    <span className="text-gray-500">${ord.price.toFixed(2)}</span>
                  )}
                </td>
                <td className="p-2.5 font-mono">
                  <span className={`font-black ${pnlVal >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {pnlVal >= 0 ? '+' : ''}${pnlVal.toFixed(2)} ({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(1)}%)
                  </span>
                </td>
                <td className="p-2.5 text-right">
                  <span
                    className={`px-2 py-0.5 rounded text-[9.5px] font-bold ${
                      ord.status === 'FILLED'
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : ord.status === 'PENDING'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        : 'bg-red-500/20 text-red-400 border border-red-500/30'
                    }`}
                  >
                    {ord.status}
                  </span>
                  {ord.rejectionReason && (
                    <div className="text-[9px] text-rose-400 font-sans max-w-[180px] ml-auto mt-1 leading-tight text-right break-words" title={ord.rejectionReason}>
                      ⚠️ {ord.rejectionReason}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

// PERF-003: pure presentation leaf — memoized against unrelated parent re-renders.
export const OrderHistoryTable = React.memo(OrderHistoryTableBase);
