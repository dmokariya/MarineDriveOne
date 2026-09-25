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
  learningSummary?: string | null;
  learningDetail?: string;
  brainState?: string | null;
  brainDetail?: string;
  killSwitchActive?: boolean;
  killSwitchReason?: string | null;
  onKillSwitchRefresh?: () => Promise<void> | void;
}

export const WorkspaceNavBar: React.FC<WorkspaceNavBarProps> = ({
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
  learningSummary,
  learningDetail,
  brainState,
  brainDetail,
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
  const [isResearchMenuOpen, setIsResearchMenuOpen] = useState(false);
  const [storageUsageKB, setStorageUsageKB] = useState<number>(() => getLocalStorageUsageKB());
  const [pruneToast, setPruneToast] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const researchButtonRef = useRef<HTMLButtonElement>(null);
  const [researchMenuPosition, setResearchMenuPosition] = useState({ top: 0, left: 8 });

  const handlePruneStorage = () => {
    const before = getLocalStorageUsageKB();
    const res = performManualStoragePrune();
    const after = getLocalStorageUsageKB();
    setStorageUsageKB(after);
    setPruneToast(`Pruned ${res.freedKB} KB (${res.itemsPruned} items)`);
    setTimeout(() => setPruneToast(null), 3500);
  };

  const positionResearchMenu = () => {
    const rect = researchButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 256;
    setResearchMenuPosition({
      top: rect.bottom + 6,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8))
    });
  };

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsResearchMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const isResearchActive = [
    'OPTION_CHAIN',
    'TECHNICAL_CHART',
    'REGIME_DISCOVERY',
    'MICROSTRUCTURE',
    'OPPORTUNITY_REPLAY',
    'QUANT_LAB',
    'ROLLING_STRANGLE',
    'DUAL_STRANGLE',
    'SWING_LAB'
  ].includes(activeTab);

  const getActiveResearchLabel = () => {
    switch (activeTab) {
      case 'OPTION_CHAIN':
        return '⛓️ OPTION CHAIN';
      case 'TECHNICAL_CHART':
        return '📉 TECHNICAL CHART';
      case 'REGIME_DISCOVERY':
        return '🧭 REGIME DISCOVERY';
      case 'MICROSTRUCTURE':
        return '⚙️ MICROSTRUCTURE';
      case 'OPPORTUNITY_REPLAY':
        return '⏪ OPPORTUNITY REPLAY';
      case 'QUANT_LAB':
        return '🧪 QUANT STRATEGY LAB';
      case 'ROLLING_STRANGLE':
        return '⚡ ROLLING STRANGLE';
      case 'DUAL_STRANGLE':
        return '🔗 DUAL STRANGLE';
      case 'SWING_LAB':
        return '📈 SWING LAB';
      default:
        return '🔬 Research & Quant Hub';
    }
  };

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
        learningSummary={learningSummary}
        learningDetail={learningDetail}
        brainState={brainState}
        brainDetail={brainDetail}
      />

      {/* ── ROW 1: PRIMARY WORKSPACE SCREENS (Tabs) ── */}
      <div className="px-2 sm:px-6 py-2 flex items-center justify-between border-b border-[#1E293B]/70 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-1.5 sm:space-x-2 text-xs font-black uppercase shrink-0">
          
          {/* TAB 1: Core Live Trading Desk */}
          <button
            id="tab-sniper-hub"
            onClick={() => setActiveTab('SNIPER_HUB')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'SNIPER_HUB'
                ? 'bg-cyan-500 text-slate-950 shadow-lg font-black'
                : 'bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Zap className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">🎯 SCANNER & SIGNALS</span>
            <span className="sm:hidden">🎯 SCANNER</span>
          </button>

          {/* TAB 2: Positions & Orders */}
          <button
            id="tab-positions-orders"
            onClick={() => setActiveTab('POSITIONS_ORDERS')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'POSITIONS_ORDERS'
                ? 'bg-blue-600 text-white shadow-lg font-black'
                : 'bg-gray-900 text-gray-300 hover:text-white hover:bg-gray-800'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">🤖 AUTOTRADER COCKPIT ({openPositionsCount})</span>
            <span className="sm:hidden">🤖 AUTOTRADER ({openPositionsCount})</span>
          </button>

          {/* TAB 3: Verified P&L Statement */}
          <button
            id="tab-pnl-statement"
            onClick={() => setActiveTab('PNL_STATEMENT')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'PNL_STATEMENT'
                ? 'bg-emerald-600 text-white shadow-lg font-black ring-1 ring-emerald-400'
                : 'bg-gray-900 text-emerald-400 hover:text-white hover:bg-gray-800'
            }`}
          >
            <BarChart2 className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">📊 VERIFIED P&L</span>
            <span className="sm:hidden">📊 P&L</span>
          </button>

          {/* TAB 4: Consolidated Quant Research & Analytics Dropdown Hub */}
          <div className="relative" ref={dropdownRef}>
            <button
              id="btn-research-hub-dropdown"
              ref={researchButtonRef}
              onClick={() => {
                positionResearchMenu();
                setIsResearchMenuOpen(!isResearchMenuOpen);
              }}
              className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
                isResearchActive
                  ? 'bg-purple-700 text-white shadow-lg font-black ring-1 ring-purple-400'
                  : 'bg-gray-900 text-purple-300 hover:text-white hover:bg-gray-800 border border-purple-900/40'
              }`}
            >
              <FlaskConical className="w-4 h-4 shrink-0 text-purple-300" />
              <span>{isResearchActive ? getActiveResearchLabel() : '🔬 RESEARCH & QUANT LABS'}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isResearchMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isResearchMenuOpen && (
              <div
                className="fixed w-64 max-h-[calc(100vh-1rem)] overflow-y-auto bg-[#0E131F] border border-purple-500/40 rounded-xl shadow-2xl z-[100] p-1.5 space-y-1 animate-in fade-in zoom-in-95 duration-150"
                style={{ top: researchMenuPosition.top, left: researchMenuPosition.left }}
              >
                <button
                  onClick={() => {
                    setActiveTab('OPTION_CHAIN');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'OPTION_CHAIN'
                      ? 'bg-purple-900/80 text-white border border-purple-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-purple-300'
                  }`}
                >
                  <Layers className="w-4 h-4 text-purple-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Option Chain Matrix</div>
                    <div className="text-[10px] text-gray-400">Live Greeks &Delta;, &Theta;, PCR & Max Pain</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('TECHNICAL_CHART');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'TECHNICAL_CHART'
                      ? 'bg-sky-900/80 text-white border border-sky-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-sky-300'
                  }`}
                >
                  <BarChart2 className="w-4 h-4 text-sky-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Technical Candle Chart</div>
                    <div className="text-[10px] text-gray-400">Live Alpaca Bars · EMA / VWAP / RSI</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('REGIME_DISCOVERY');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'REGIME_DISCOVERY'
                      ? 'bg-teal-900/80 text-white border border-teal-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-teal-300'
                  }`}
                >
                  <Compass className="w-4 h-4 text-teal-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Regime Discovery Matrix</div>
                    <div className="text-[10px] text-gray-400">Empirical Setup &times; Regime Win Rates</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('MICROSTRUCTURE');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'MICROSTRUCTURE'
                      ? 'bg-indigo-900/80 text-white border border-indigo-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-indigo-300'
                  }`}
                >
                  <Cpu className="w-4 h-4 text-indigo-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Microstructure & Slippage</div>
                    <div className="text-[10px] text-gray-400">Bid/Ask Spreads, Latency & EV Friction</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('OPPORTUNITY_REPLAY');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'OPPORTUNITY_REPLAY'
                      ? 'bg-cyan-900/80 text-white border border-cyan-400/50'
                      : 'text-gray-300 hover:text-gray-800 hover:text-cyan-300'
                  }`}
                >
                  <History className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Replay & Counterfactual</div>
                    <div className="text-[10px] text-gray-400">Filtered Trades & Alternative Exits</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('QUANT_LAB');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'QUANT_LAB'
                      ? 'bg-indigo-900/80 text-white border border-indigo-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-indigo-300'
                  }`}
                >
                  <FlaskConical className="w-4 h-4 text-indigo-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Strategy Research & Factors</div>
                    <div className="text-[10px] text-gray-400">Monte Carlo, Factor Attribution & Confluence</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('ROLLING_STRANGLE');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'ROLLING_STRANGLE'
                      ? 'bg-yellow-900/80 text-white border border-yellow-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-yellow-300'
                  }`}
                >
                  <Zap className="w-4 h-4 text-yellow-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Rolling Strangle Station</div>
                    <div className="text-[10px] text-gray-400">Delta-Neutral Skew Mgmt & Auto-Roll</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('DUAL_STRANGLE');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'DUAL_STRANGLE'
                      ? 'bg-purple-900/80 text-white border border-purple-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-purple-300'
                  }`}
                >
                  <Link className="w-4 h-4 text-purple-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Dual Strangle Station</div>
                    <div className="text-[10px] text-gray-400">Weekly/Monthly Multi-Expiry Deployment</div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setActiveTab('SWING_LAB');
                    setIsResearchMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-2.5 transition-colors ${
                    activeTab === 'SWING_LAB'
                      ? 'bg-sky-900/80 text-white border border-sky-400/50'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-sky-300'
                  }`}
                >
                  <TrendingUp className="w-4 h-4 text-sky-400 shrink-0" />
                  <div>
                    <div className="font-extrabold text-white">Swing Lab</div>
                    <div className="text-[10px] text-gray-400">5–10 Day Prospective Selection & Measurement (Research)</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* TAB 5: Evidence & Exit Research */}
          <button
            id="tab-evidence-lab"
            onClick={() => setActiveTab('EVIDENCE_LAB')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'EVIDENCE_LAB'
                ? 'bg-cyan-600 text-white shadow-lg font-black ring-1 ring-cyan-400'
                : 'bg-gray-900 text-cyan-300 hover:text-white hover:bg-gray-800 border border-cyan-900/40'
            }`}
          >
            <Database className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">🧾 EVIDENCE LAB</span>
            <span className="sm:hidden">🧾 EVIDENCE</span>
          </button>

          {/* TAB 6: Learning Dashboard */}
          <button
            id="tab-learning-dashboard"
            onClick={() => setActiveTab('QUANT_LEARNING')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'QUANT_LEARNING'
                ? 'bg-emerald-600 text-white shadow-lg font-black ring-1 ring-emerald-400'
                : 'bg-gray-900 text-emerald-300 hover:text-white hover:bg-gray-800 border border-emerald-900/40'
            }`}
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">🧠 LEARNING DASHBOARD</span>
            <span className="sm:hidden">🧠 LEARNING</span>
          </button>

          {/* TAB 7: Brain */}
          <button
            id="tab-brain"
            onClick={() => setActiveTab('BRAIN')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'BRAIN'
                ? 'bg-fuchsia-600 text-white shadow-lg font-black ring-1 ring-fuchsia-400'
                : 'bg-gray-900 text-fuchsia-300 hover:text-white hover:bg-gray-800 border border-fuchsia-900/40'
            }`}
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">🧠 BRAIN</span>
            <span className="sm:hidden">🧠 BRAIN</span>
          </button>

          {/* TAB 8: Audit & Journal Logs */}
          <button
            id="tab-audit-journal"
            onClick={() => setActiveTab('JOURNAL_LOGS')}
            className={`px-3 sm:px-4 py-2 rounded-md transition-colors flex items-center space-x-1.5 sm:space-x-2 whitespace-nowrap ${
              activeTab === 'JOURNAL_LOGS'
                ? 'bg-teal-600 text-white shadow-lg font-black'
                : 'bg-gray-900 text-gray-300 hover:text-white hover:bg-gray-800'
            }`}
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">📜 AUDIT & JOURNAL LOGS</span>
            <span className="sm:hidden">📜 LOGS</span>
          </button>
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
            title="Emergency Stop: Immediately Halt Auto-Trader, Cancel Orders, Unhook API, and Exit All Positions"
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
