import React from 'react';
import { PositionsTracker } from '../components/PositionsTracker.js';
import { ActivePosition, TradeOrder } from '../types.js';
import { ToastNotification } from '../components/ToastContainer.js';
import { AutomationHealthPanel } from '../components/AutomationHealthPanel.js';
import { ShadowBookPanel } from '../components/ShadowBookPanel.js';
import { LiteBookPanel } from '../components/LiteBookPanel.js';
import { LiveBookStrip } from '../components/LiveBookStrip.js';
import { RuntimeVerificationPanel } from '../components/RuntimeVerificationPanel.js';
import { useMarineDriveBrain } from '../hooks/useMarineDriveBrain.js';
import type { AutoTraderServerStatus, ServerExecutorStatus, ProviderProtectionStatus, ServerSelectionLedger } from '../hooks/useAutoTraderServerState.js';

interface PositionsDeskScreenProps {
  positions: ActivePosition[];
  setPositions: React.Dispatch<React.SetStateAction<ActivePosition[]>>;
  orderHistory: TradeOrder[];
  quotes: Record<string, any>;
  isFetchingQuotes: boolean;
  isSyncingBroker: boolean;
  triggerUserFeedback: (msg: string) => void;
  addToast: (type: ToastNotification['type'], title: string, message: string) => void;
  handleExitPosition: (pos: ActivePosition, customReason?: string) => Promise<void>;
  handleForceRemovePosition: (pos: ActivePosition) => void;
  handleFetchLiveQuotes: (silent?: boolean) => Promise<void>;
  handleSyncPositionsAndOrders: () => Promise<void>;
  serverAutoTrader?: AutoTraderServerStatus | null;
  serverExecutor?: ServerExecutorStatus | null;
  providerProtection?: ProviderProtectionStatus[];
  selectionLedger?: ServerSelectionLedger | null;
  tradingMode: 'SHADOW' | 'LIVE';
}

export const PositionsDeskScreen: React.FC<PositionsDeskScreenProps> = ({
  positions,
  setPositions,
  orderHistory,
  quotes,
  isFetchingQuotes,
  isSyncingBroker,
  triggerUserFeedback,
  addToast,
  handleExitPosition,
  handleForceRemovePosition,
  handleFetchLiveQuotes,
  handleSyncPositionsAndOrders,
  serverAutoTrader,
  serverExecutor,
  providerProtection = [],
  selectionLedger = null,
  tradingMode,
}) => {
  const { snapshot: brainSnapshot } = useMarineDriveBrain();
  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <section className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div><div className="text-xs text-slate-400 uppercase tracking-wider">MarineDrive AutoTrader Cockpit</div><div className="text-lg font-black text-white">Execution truth</div></div>
          <div className={`px-3 py-1 rounded font-black text-xs ${serverAutoTrader?.actual === 'RUNNING' ? 'bg-emerald-900 text-emerald-300' : serverAutoTrader?.actual === 'STALLED' ? 'bg-rose-900 text-rose-300' : 'bg-slate-800 text-slate-300'}`}>{serverAutoTrader?.actual ?? 'UNKNOWN'}</div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          {[
            ['MODE', tradingMode],
            ['OWNER', serverExecutor?.active ? 'SERVER' : 'BROWSER/FALLBACK'],
            ['SERVER CYCLES', String(serverExecutor?.cycleCount ?? 0)],
            ['SHADOW OPEN', String(serverExecutor?.openPositionCount ?? 0)],
            ['BROKER/BROWSER OPEN', String(positions.length)],
            ['PENDING ORDERS', String(orderHistory.filter(o=>o.status==='PENDING' && (o.mode!=='LIVE' || o.ownership==='MD')).length)],
            ['RECONCILIATION', serverAutoTrader?.reconciliationClean === true ? 'CLEAN' : serverAutoTrader?.reconciliationClean === false ? 'BLOCKED' : 'UNKNOWN'],
            ['FEED AGE', serverAutoTrader?.feedAgeMs == null ? 'UNKNOWN' : `${Math.round(serverAutoTrader.feedAgeMs/1000)}s`]
          ].map(([k,v])=><div key={k} className="rounded border border-slate-800 bg-slate-900 p-2"><div className="text-[10px] text-slate-500">{k}</div><div className="font-bold text-slate-100 truncate">{v}</div></div>)}
        </div>
        {serverAutoTrader?.stallReason && <div className="mt-3 rounded border border-amber-800 bg-amber-950/30 p-2 text-xs text-amber-300">{serverAutoTrader.stallReason}</div>}
        {providerProtection.length > 0 && <div className="mt-3 grid gap-2 md:grid-cols-2">{providerProtection.filter(p=>p.state!=='FLAT').map(p=><div key={p.symbol} className="rounded border border-slate-800 bg-slate-900 p-2 text-xs"><div className="flex justify-between"><strong>{p.symbol}</strong><span className={p.state==='PROTECTED'?'text-emerald-300':p.state==='UNKNOWN'?'text-rose-300':'text-amber-300'}>{p.state}</span></div><div className="text-slate-400">Qty {p.qty} · SL {p.stop ?? '—'} · Target {p.target ?? '—'}{p.providerOrderId ? ` · Alpaca ${p.providerOrderId.slice(0,8)}…` : ''}</div>{p.detail && <div className="text-slate-500 mt-1">{p.detail}</div>}</div>)}</div>}
        <div className="mt-3 text-[11px] text-slate-400">Lifecycle: scan → qualify → rank → order → broker fill → position → protection/management → exit → evidence. Broker and server truth override browser cache when they disagree.</div>
      </section>
      <ShadowBookPanel serverExecutor={serverExecutor} selectionLedger={selectionLedger} />
      <LiveBookStrip />
      {brainSnapshot?.liteBook && <LiteBookPanel book={brainSnapshot.liteBook} />}
      <AutomationHealthPanel positions={positions} />
      <RuntimeVerificationPanel />
      {/* Active Positions Desk */}
      <PositionsTracker
        positions={positions}
        orders={orderHistory}
        quotes={quotes}
        onExitPosition={handleExitPosition}
        onForceRemovePosition={handleForceRemovePosition}
        onRefreshQuotes={() => handleFetchLiveQuotes(false)}
        isFetchingQuotes={isFetchingQuotes}
        onSyncZerodhaPositions={handleSyncPositionsAndOrders}
        isSyncingBroker={isSyncingBroker}
        onUpdatePositionParams={(posId, updates) => {
          setPositions((prev) => prev.map((p) => (p.id === posId ? { ...p, ...updates } : p)));
          triggerUserFeedback(`Updated position risk parameters.`);
        }}
        onClearAllPositions={() => {
          setPositions([]);
          localStorage.removeItem('marinedrive_positions');
          triggerUserFeedback('Cleared all local positions from tracking desk.');
          addToast('INFO', 'Tracking Desk Cleared', 'All open positions removed from tracking desk.');
        }}
      />
    </div>
  );
};
