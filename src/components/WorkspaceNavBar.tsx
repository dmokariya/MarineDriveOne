import React, { useState, useRef, useEffect } from 'react';
import { 
  Zap, 
  Layers, 
  BarChart2, 
  ChevronDown, 
  Brain, 
  Compass, 
  Cpu, 
  Briefcase, 
  FlaskConical, 
  History,
  AlertOctagon,
  Database,
  PieChart,
  HardDrive,
  Link,
  TrendingUp,
  Loader2,
  XCircle,
  Activity,
  AlertTriangle,
  Settings,
} from 'lucide-react';
import { AutoTraderCapacityPanel } from './AutoTraderCapacityPanel';
import { KillSwitchBanner } from './KillSwitchBanner';
import { TerminalStatusBadges } from './TerminalStatusBadges';
import { useTerminalStatusSignals } from '../hooks/useTerminalStatusSignals';
import type { ShadowCapacityReport } from '../utils/autoTraderCapacityReport';
import { performManualStoragePrune, getLocalStorageUsageKB } from '../utils/safeStorage';
import type { AutoTraderServerStatus, ServerExecutorStatus } from '../hooks/useAutoTraderServerState';

export type TerminalActiveTab = 
  | 'SNIPER_HUB'
  | 'POSITIONS_ORDERS'
  | 'PNL_STATEMENT'
  | 'OPTION_CHAIN'
  | 'TECHNICAL_CHART'
  | 'EVIDENCE_LAB'
  | 'REGIME_DISCOVERY'
  | 'MICROSTRUCTURE'
  | 'OPPORTUNITY_REPLAY'
  | 'QUANT_LAB'
  | 'QUANT_LEARNING'
  | 'BRAIN'
  | 'JOURNAL_LOGS'
  | 'ROLLING_STRANGLE'
  | 'DUAL_STRANGLE'
  | 'SWING_LAB';

/** Standard four primary operator destinations (GoldenGate/GreatWall mental model). */
export type PrimaryDestination = 'TRADE' | 'POSITIONS' | 'BRAIN' | 'SYSTEM';

/** Primary destination a given workspace screen belongs to. */
export const PRIMARY_DESTINATION_FOR_TAB: Record<TerminalActiveTab, PrimaryDestination> = {
  SNIPER_HUB: 'TRADE',
  OPTION_CHAIN: 'TRADE',
  TECHNICAL_CHART: 'TRADE',
  ROLLING_STRANGLE: 'TRADE',
  DUAL_STRANGLE: 'TRADE',
  POSITIONS_ORDERS: 'POSITIONS',
  PNL_STATEMENT: 'POSITIONS',
  BRAIN: 'BRAIN',
  QUANT_LEARNING: 'BRAIN',
  EVIDENCE_LAB: 'BRAIN',
  REGIME_DISCOVERY: 'BRAIN',
  OPPORTUNITY_REPLAY: 'BRAIN',
  QUANT_LAB: 'BRAIN',
  SWING_LAB: 'BRAIN',
  JOURNAL_LOGS: 'SYSTEM',
  MICROSTRUCTURE: 'SYSTEM'
};

/** Default screen shown when a primary destination is selected. */
export const DEFAULT_TAB_FOR_DESTINATION: Record<PrimaryDestination, TerminalActiveTab> = {
  TRADE: 'SNIPER_HUB',
  POSITIONS: 'POSITIONS_ORDERS',
  BRAIN: 'BRAIN',
  SYSTEM: 'JOURNAL_LOGS'
};

const DESTINATION_TABS: Record<PrimaryDestination, Array<{ tab: TerminalActiveTab; label: string; short: string }>> = {
  TRADE: [
    { tab: 'SNIPER_HUB', label: '🎯 SCANNER & SIGNALS', short: '🎯 SCANNER' },
    { tab: 'OPTION_CHAIN', label: '⛓️ OPTION CHAIN', short: '⛓️ CHAIN' },
    { tab: 'TECHNICAL_CHART', label: '📉 TECHNICAL CHART', short: '📉 CHART' },
    { tab: 'ROLLING_STRANGLE', label: '⚡ ROLLING STRANGLE', short: '⚡ ROLL' },
    { tab: 'DUAL_STRANGLE', label: '🔗 DUAL STRANGLE', short: '🔗 DUAL' }
  ],
  POSITIONS: [
    { tab: 'POSITIONS_ORDERS', label: '🤖 AUTOTRADER COCKPIT', short: '🤖 AUTO' },
    { tab: 'PNL_STATEMENT', label: '📊 VERIFIED P&L', short: '📊 P&L' }
  ],
  BRAIN: [
    { tab: 'BRAIN', label: '🧠 BRAIN', short: '🧠 BRAIN' },
    { tab: 'QUANT_LEARNING', label: '🧠 LEARNING DASHBOARD', short: '🧠 LEARN' },
    { tab: 'EVIDENCE_LAB', label: '🧾 EVIDENCE LAB', short: '🧾 EVIDENCE' },
    { tab: 'REGIME_DISCOVERY', label: '🧭 REGIME DISCOVERY', short: '🧭 REGIME' },
    { tab: 'OPPORTUNITY_REPLAY', label: '⏪ OPPORTUNITY REPLAY', short: '⏪ REPLAY' },
    { tab: 'QUANT_LAB', label: '🧪 STRATEGY RESEARCH', short: '🧪 LAB' },
    { tab: 'SWING_LAB', label: '📈 SWING LAB', short: '📈 SWING' }
  ],
  SYSTEM: [
    { tab: 'JOURNAL_LOGS', label: '📜 AUDIT & JOURNAL LOGS', short: '📜 LOGS' },
    { tab: 'MICROSTRUCTURE', label: '⚙️ MICROSTRUCTURE', short: '⚙️ MICRO' }
  ]
};

export function primaryDestinationForTab(tab: TerminalActiveTab): PrimaryDestination {
  return PRIMARY_DESTINATION_FOR_TAB[tab] ?? 'TRADE';
}

interface WorkspaceNavBarProps {
  activeTab: TerminalActiveTab;
  setActiveTab: (tab: TerminalActiveTab) => void;
  openPositionsCount: number;
  tradingMode: 'SHADOW' | 'LIVE';
  brokerIsPaper?: boolean;
  isAutoTrading?: boolean;
  targetSessionTrades?: number | null;
  sessionTradesCount?: number;
  onChangeTargetSessionTrades?: (val: number | null) => void;
  onToggleAutoTrading?: () => void;
  onOpenEmergencyStop?: () => void;
  onOpenDataLogbook?: () => void;
  onOpenBasketModal: () => void;
  onOpenAnalyticsReport?: () => void;
  onOpenJournalModal?: () => void;
  capacityReport?: ShadowCapacityReport;
  showCapacityPanel?: boolean;
  showCapacityReport?: boolean;
  serverAutoTrader?: AutoTraderServerStatus | null;
  serverExecutor?: ServerExecutorStatus | null;
  killSwitchActive?: boolean;
  killSwitchReason?: string | null;
  onKillSwitchRefresh?: () => Promise<void> | void;
}

const WorkspaceNavBarComponent: React.FC<WorkspaceNavBarProps> = ({
  activeTab,
  setActiveTab,
  openPositionsCount,
  tradingMode,
  brokerIsPaper = false,
  isAutoTrading = false,
  targetSessionTrades = 20,
  sessionTradesCount = 0,
  onChangeTargetSessionTrades,
  onToggleAutoTrading,
  onOpenEmergencyStop,
  onOpenDataLogbook,
  onOpenBasketModal,
  onOpenAnalyticsReport,
  onOpenJournalModal,
  capacityReport,
  showCapacityPanel = true,
  showCapacityReport = true,
  serverAutoTrader,
  serverExecutor,
  killSwitchActive = false,
  killSwitchReason = null,
  onKillSwitchRefresh
}) => {
  // Use server-authoritative AutoTrader status; fall back to local isAutoTrading
  const serverActual = serverAutoTrader?.actual ?? null;
  const serverDesiredRunning = serverAutoTrader?.desiredRunning ?? false;
  const effectiveIsAutoTrading = serverActual === 'RUNNING' || (serverDesiredRunning && serverActual !== 'STOPPED');
  const displayIsAutoTrading = effectiveIsAutoTrading || isAutoTrading;
  const isStalled = serverActual === 'STALLED';
  const isStarting = serverActual === 'STARTING' || serverActual === 'AWAITING_EXECUTOR';
  const [storageUsageKB, setStorageUsageKB] = useState<number>(() => getLocalStorageUsageKB());
  const [pruneToast, setPruneToast] = useState<string | null>(null);
  // ONE shared bounded poll for the LEARNING/BRAIN badges. Mounted once here (the
  // strip is above the screen tabs) so no screen adds another poller.
  const signals = useTerminalStatusSignals();

  const handlePruneStorage = () => {
    const before = getLocalStorageUsageKB();
    const res = performManualStoragePrune();
    const after = getLocalStorageUsageKB();
    setStorageUsageKB(after);
    setPruneToast(`Pruned ${res.freedKB} KB (${res.itemsPruned} items)`);
    setTimeout(() => setPruneToast(null), 3500);
  };




  const activeDestination = primaryDestinationForTab(activeTab);

  return (
    <div className="bg-[#0B0F19] border-b border-[#1E293B] flex flex-col font-mono text-xs">

      {/* ── ROW 0: STANDARD PRIMARY DESTINATIONS (TRADE | POSITIONS | BRAIN | SYSTEM) ── */}
      <div className="px-2 sm:px-6 pt-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Primary destinations">
        {([
          ['TRADE', Zap, 'TRADE'],
          ['POSITIONS', Briefcase, 'POSITIONS'],
          ['BRAIN', Brain, 'BRAIN'],
          ['SYSTEM', Settings, 'SYSTEM']
        ] as Array<[PrimaryDestination, typeof Zap, string]>).map(([dest, Icon, label]) => {
          const active = primaryDestinationForTab(activeTab) === dest;
          return (
            <button
              key={dest}
              id={`primary-${dest.toLowerCase()}`}
              onClick={() => setActiveTab(DEFAULT_TAB_FOR_DESTINATION[dest])}
              aria-selected={active}
              className={`px-3 sm:px-5 py-2 rounded-md transition-colors flex items-center gap-2 whitespace-nowrap text-xs font-black uppercase tracking-wide ${
                active
                  ? 'bg-cyan-500 text-slate-950 shadow-lg'
                  : 'bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          );
        })}
      </div>
      
      {/* ── ROW 0b: SIX STANDARD OPERATOR STATUS BADGES ──
          MODE | AUTOTRADER | BROKER | SERVER | LEARNING | BRAIN
          Present on every screen. Server state is truth; an unknown signal reads
          UNKNOWN rather than being smoothed into a healthy colour. */}
      <TerminalStatusBadges
        tradingMode={tradingMode}
        brokerIsPaper={brokerIsPaper}
        serverAutoTrader={serverAutoTrader}
        serverExecutor={serverExecutor}
        signals={signals}
      />

            {/* ── ROW 1: PRIMARY WORKSPACE SCREENS (Tabs) ── */}
      {/* Contextual sub-tabs for the ACTIVE destination only (no cross-row
          duplication): TRADE | POSITIONS | BRAIN | SYSTEM each own their screens. */}
      <div className="px-2 sm:px-6 py-2 flex items-center justify-between border-b border-[#1E293B]/70 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-1.5 sm:space-x-2 text-xs font-black uppercase shrink-0">
          {DESTINATION_TABS[activeDestination].map(({ tab, label, short }) => {
            const active = activeTab === tab;
            const longText = tab === 'POSITIONS_ORDERS' ? `${label} (${openPositionsCount})` : label;
            const shortText = tab === 'POSITIONS_ORDERS' ? `${short} (${openPositionsCount})` : short;
            return (
              <button
                key={tab}
                id={`tab-${tab.toLowerCase().replace(/_/g, '-')}`}
                onClick={() => setActiveTab(tab)}
                aria-selected={active}
                className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center whitespace-nowrap ${
                  active
                    ? 'bg-cyan-500 text-slate-950 shadow-lg font-black'
                    : 'bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                <span className="hidden sm:inline">{longText}</span>
                <span className="sm:hidden">{shortText}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden lg:flex items-center space-x-2 text-[11px] text-slate-400 pl-2 shrink-0">
          <span>Active Book: <strong className={tradingMode === 'LIVE' ? 'text-rose-400' : 'text-emerald-400'}>{tradingMode === 'LIVE' ? (brokerIsPaper ? '🟠 LIVE-API (PAPER)' : '🔴 LIVE ALPACA') : '🟢 SHADOW PAPER'}</strong></span>
        </div>
      </div>

      {/* ── ROW 2 (MIDDLE UTILITY ROW IN EXACT REQUESTED ORDER): ──
          1. EMERGENCY STOP
          2. START AUTO-TRADE
          3. PE/CE BREAKDOWN
          4. QUANT JOURNAL
          5. DATA LOGBOOK
          6. BASKET/HEDGE
      ── */}
      <div className="bg-[#0e1320] px-2 sm:px-6 py-2 flex items-center space-x-2 sm:space-x-3 overflow-x-auto no-scrollbar border-b border-[#1E293B]/40">
        
        {/* 1. EMERGENCY STOP */}
        {onOpenEmergencyStop && (
          <button
            id="btn-emergency-stop"
            onClick={onOpenEmergencyStop}
            className="flex items-center space-x-1.5 bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 hover:from-rose-600 hover:to-red-500 text-white font-black px-3 py-1.5 rounded text-[11px] shadow-lg border border-rose-400 transition-colors uppercase tracking-wider active:scale-95 shrink-0"
            title="Emergency / Leave Safe: choose to stop trading only (positions stay at the broker) or flatten every LIVE position first, then stop"
          >
            <AlertOctagon className="w-3.5 h-3.5 text-white animate-pulse" />
            <span className="whitespace-nowrap">🚨 EMERGENCY STOP</span>
          </button>
        )}

        {/* 2. START AUTO-TRADE & QUOTA CONTROLS */}
        {onToggleAutoTrading && (
          <div className="flex items-center space-x-1.5 shrink-0">
            <button
              id="btn-start-autotrade"
              onClick={onToggleAutoTrading}
              className={`flex items-center space-x-1.5 font-black px-3 py-1.5 rounded text-[11px] shadow border transition-colors uppercase tracking-wider active:scale-95 shrink-0 whitespace-nowrap ${
                displayIsAutoTrading
                  ? 'bg-gradient-to-r from-emerald-400 via-cyan-400 to-emerald-500 text-slate-950 border-white ring-4 ring-emerald-300/60 shadow-[0_0_24px_rgba(52,211,153,0.9)] animate-pulse'
                  : isStalled
                  ? 'bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 text-white border-rose-400 ring-2 ring-rose-400/20'
                  : isStarting
                  ? 'bg-gradient-to-r from-amber-700 via-amber-600 to-amber-700 text-white border-amber-400 ring-2 ring-amber-400/20 animate-pulse'
                  : 'bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-950 hover:from-emerald-900 hover:to-emerald-900 text-emerald-200 border-emerald-400/80 ring-2 ring-emerald-400/20 shadow-[0_0_14px_rgba(52,211,153,0.35)]'
              }`}
              title={isStalled ? `AutoTrader STALLED: ${serverAutoTrader?.stallReason || 'Cycles stopped unexpectedly'}` : isStarting ? 'AutoTrader starting...' : 'Toggle Automated Quant Execution Engine'}
            >
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75 animate-ping" />
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${displayIsAutoTrading ? 'bg-white' : isStalled ? 'bg-rose-400' : isStarting ? 'bg-amber-400' : 'bg-emerald-400'}`} />
              </span>
              <Zap className={`w-3.5 h-3.5 ${displayIsAutoTrading ? 'text-slate-950' : isStalled ? 'text-white' : isStarting ? 'text-white' : 'text-amber-300'}`} />
              <span>
                {isStalled ? '🤖 AUTO-TRADE STALLED' : isStarting ? '🤖 AUTO-TRADE STARTING...' : displayIsAutoTrading ? '🤖 AUTO-TRADE ACTIVE (ON)' : '🤖 START AUTO-TRADE'}
              </span>
            </button>
          </div>
        )}

        {/* 3. PE/CE BREAKDOWN */}
        {onOpenAnalyticsReport && (
          <button
            id="btn-open-pe-ce-breakdown"
            onClick={onOpenAnalyticsReport}
            className="flex items-center space-x-1.5 bg-gradient-to-r from-indigo-700 via-purple-700 to-indigo-800 hover:from-indigo-600 hover:to-purple-600 text-white font-extrabold px-3 py-1.5 rounded text-[11px] shadow border border-indigo-400 transition-colors uppercase tracking-wider active:scale-95 shrink-0 whitespace-nowrap"
            title="Win/Loss Breakdown: Index PE vs CE vs Equities, Return Rates, Profit Factor & Quantitative Alpha"
          >
            <PieChart className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
            <span>📊 PE/CE BREAKDOWN</span>
          </button>
        )}

        {/* 4. QUANT JOURNAL */}
        {onOpenJournalModal && (
          <button
            id="btn-open-quant-journal"
            onClick={onOpenJournalModal}
            className="flex items-center space-x-1.5 bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-500 hover:from-amber-500 hover:to-yellow-400 text-black font-black px-3 py-1.5 rounded text-[11px] shadow border border-amber-300 transition-colors uppercase tracking-wider active:scale-95 shrink-0 whitespace-nowrap"
            title="Quant Learning Journal & Historical Memory Modal"
          >
            <Brain className="w-3.5 h-3.5 text-black" />
            <span>🧠 QUANT JOURNAL</span>
          </button>
        )}

        {/* 5. DATA LOGBOOK */}
        {onOpenDataLogbook && (
          <button
            id="btn-open-data-logbook"
            onClick={onOpenDataLogbook}
            className="flex items-center space-x-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold px-3 py-1.5 rounded text-[11px] shadow border border-slate-700 transition-colors uppercase tracking-wider active:scale-95 shrink-0 whitespace-nowrap"
            title="Data Files & Permanent Audit Hub: Real Live vs Shadow P&L, Rejected Trades, Price Errors & Exports"
          >
            <Database className="w-3.5 h-3.5 text-amber-400" />
            <span>📁 DATA LOGBOOK</span>
          </button>
        )}

        {/* 6. BASKET/HEDGE */}
        <button
          id="btn-open-multi-strike-basket"
          onClick={onOpenBasketModal}
          className="px-3 py-1.5 rounded transition-colors flex items-center space-x-1.5 whitespace-nowrap bg-gradient-to-r from-purple-900/80 to-indigo-900/80 hover:from-purple-800 hover:to-indigo-800 text-purple-200 border border-purple-500/50 shadow active:scale-95 text-[11px] font-black shrink-0"
          title="Multi-Strike Basket & Hedge Order Desk"
        >
          <Briefcase className="w-3.5 h-3.5 shrink-0 text-purple-300" />
          <span>🧺 BASKET / HEDGE</span>
        </button>

        {/* 7. SAFE STORAGE PRUNE (1-CLICK CLEANUP) */}
        <button
          id="btn-prune-storage"
          onClick={handlePruneStorage}
          className="px-3 py-1.5 rounded transition-colors flex items-center space-x-1.5 whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-cyan-500/40 shadow active:scale-95 text-[11px] font-bold shrink-0"
          title="Safe Storage Quota Shield: Prune disposable replay logs and cache while preserving credentials"
        >
          <HardDrive className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
          <span>🧹 PRUNE STORAGE ({storageUsageKB} KB)</span>
        </button>

        {pruneToast && (
          <span className="text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-400/60 px-2 py-0.5 rounded font-mono font-bold animate-pulse whitespace-nowrap shrink-0">
            ✓ {pruneToast}
          </span>
        )}

      </div>

      {/* FIXED QUOTA + CAPACITY STRIP — its own stable line directly below the
          utility row, so the live capacity readout can never reflow the action
          buttons above it. */}
      {onToggleAutoTrading && (
        <div className="bg-[#0b101d] px-2 sm:px-6 py-1.5 flex items-center gap-2 sm:gap-3 overflow-x-auto no-scrollbar border-b border-[#1E293B]/40">
          {/* Quota Selector & Session Counter Strip */}
          <div className="flex items-center bg-[#131B2E] border border-emerald-500/40 rounded px-2 py-1 space-x-1.5 text-[10.5px] shrink-0">
            <span className="text-gray-400 font-bold hidden md:inline">Quota:</span>
            <div className="flex items-center space-x-1">
              {[
                { value: 5, label: '5' },
                { value: 10, label: '10' },
                { value: 20, label: '20' },
                { value: 40, label: '40' },
                { value: 60, label: '60' },
                { value: 100, label: '100' },
                { value: null, label: '∞' }
              ].map((item) => {
                const isSelected = targetSessionTrades === item.value;
                return (
                  <button
                    key={String(item.value)}
                    type="button"
                    onClick={() => onChangeTargetSessionTrades?.(item.value)}
                    className={`px-1.5 py-0.5 rounded font-black transition-colors ${
                      isSelected
                        ? 'bg-emerald-500 text-slate-950 shadow-sm'
                        : 'text-gray-400 hover:text-gray-200 hover:bg-slate-800'
                    }`}
                    title={item.value ? `Auto-stop after ${item.value} trades` : 'Continuous / Unlimited trades'}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {displayIsAutoTrading && (
              <span className="text-[10px] bg-emerald-950/80 border border-emerald-400/50 text-emerald-300 px-1.5 py-0.5 rounded font-mono font-black animate-pulse whitespace-nowrap ml-1">
                ⚡ {sessionTradesCount}/{targetSessionTrades ?? '∞'}
              </span>
            )}
          </div>

          {/* Compact kill-switch latch control (lives beside the quota strip). */}
          <KillSwitchBanner active={killSwitchActive} reason={killSwitchReason} onRefresh={onKillSwitchRefresh ?? (() => {})} />

          {/* Fixed-width capacity readout: min-width keeps the numeric churn from
              shifting the strip as scan/blocked counts change. */}
          {capacityReport && displayIsAutoTrading && showCapacityPanel && showCapacityReport && (
            <div className="shrink-0 min-w-[300px] sm:min-w-[380px]">
              <AutoTraderCapacityPanel report={capacityReport} />
            </div>
          )}
        </div>
      )}

    </div>
  );
};

export const WorkspaceNavBar = React.memo(WorkspaceNavBarComponent);
