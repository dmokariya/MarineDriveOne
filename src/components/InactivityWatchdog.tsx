import React, { useState, useEffect, useMemo } from 'react';
import { 
  Clock, 
  ShieldAlert, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle, 
  Activity, 
  Cpu, 
  RefreshCw, 
  Filter, 
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Info
} from 'lucide-react';
import { LiveTradeSignal, ActivePosition } from '../types';

export interface InactivityDiagnostics {
  lastTradeTimestamp: number;
  minutesSinceLastTrade: number;
  totalSignalsScanned: number;
  rejectionsByGate: {
    rvolGate: number;
    spreadGate: number;
    evGate: number;
    vwapDistanceGate: number;
    cooldownGate: number;
    timeWindowGate: number;
    confidenceGate: number;
  };
  systemStatus: 'ACTIVE_SEARCH' | 'DEFENSIVE_HOLD' | 'STUCK_SUSPECTED';
  diagnosticSummary: string;
}

interface InactivityWatchdogProps {
  lastTradeTimestampMs?: number;
  positions?: ActivePosition[];
  signals: LiveTradeSignal[];
  tradingMode?: 'LIVE' | 'SHADOW';
  quotes?: Record<string, any>;
  onForceRecalibrate?: () => void;
  onRelaxFiltersInShadow?: () => void;
  onTriggerFeedback?: (message: string) => void;
}

export const InactivityWatchdog: React.FC<InactivityWatchdogProps> = ({
  lastTradeTimestampMs,
  positions = [],
  signals,
  tradingMode = 'SHADOW',
  quotes,
  onForceRecalibrate,
  onRelaxFiltersInShadow,
  onTriggerFeedback
}) => {
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(Date.now());
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTimeMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Compute resolved last trade timestamp from props, storage, or positions
  const effectiveLastTradeMs = useMemo(() => {
    if (lastTradeTimestampMs && lastTradeTimestampMs > 0) {
      return lastTradeTimestampMs;
    }
    try {
      const stored = localStorage.getItem('marinedrive_last_trade_time_ms');
      if (stored) {
        const parsed = parseInt(stored, 10);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
    } catch {}

    if (positions && positions.length > 0) {
      const timestamps = positions
        .map(p => {
          const t = p.openedAtMs || (p as any).entryTime || (p as any).createdAt;
          if (typeof t === 'number') return t;
          if (typeof t === 'string') {
            const parsed = new Date(t).getTime();
            return isNaN(parsed) ? 0 : parsed;
          }
          return 0;
        })
        .filter(t => t > 0);
      if (timestamps.length > 0) {
        return Math.max(...timestamps);
      }
    }
    return 0;
  }, [lastTradeTimestampMs, positions]);

  // Compute minutes since last trade
  const minutesSinceLastTrade = useMemo(() => {
    if (!effectiveLastTradeMs || effectiveLastTradeMs === 0) return 0;
    const diff = Math.max(0, currentTimeMs - effectiveLastTradeMs);
    return Math.floor(diff / 60000);
  }, [currentTimeMs, effectiveLastTradeMs]);

  // Analyze rejected signals & gate bottlenecks
  const diagnostics: InactivityDiagnostics = useMemo(() => {
    let rvolCount = 0;
    let spreadCount = 0;
    let evCount = 0;
    let vwapCount = 0;
    let cooldownCount = 0;
    let timeWindowCount = 0;
    let confidenceCount = 0;

    signals.forEach(sig => {
      const reason = (sig.laymanReason || sig.discardReason || '').toUpperCase();
      if (sig.isBadTradeWarning || sig.status === 'DISCARDED') {
        if (reason.includes('RVOL') || reason.includes('VOLUME')) rvolCount++;
        else if (reason.includes('SPREAD')) spreadCount++;
        else if (reason.includes('EV') || reason.includes('EXPECTED VALUE') || reason.includes('NEGATIVE EV')) evCount++;
        else if (reason.includes('VWAP') || reason.includes('DISTANCE')) vwapCount++;
        else if (reason.includes('COOLDOWN') || reason.includes('RECENT')) cooldownCount++;
        else if (reason.includes('EXPIRED') || reason.includes('WINDOW')) timeWindowCount++;
        else if (reason.includes('CONFIDENCE') || reason.includes('SCORE') || reason.includes('WILSON')) confidenceCount++;
        else evCount++; // fallback
      }
    });

    let systemStatus: 'ACTIVE_SEARCH' | 'DEFENSIVE_HOLD' | 'STUCK_SUSPECTED' = 'ACTIVE_SEARCH';
    let summary = '';

    if (minutesSinceLastTrade > 45) {
      systemStatus = 'STUCK_SUSPECTED';
      summary = `AutoTrader has been quiet for ${minutesSinceLastTrade}m. High selectivity active or current market consolidation is suppressing RVOL breakouts.`;
    } else if (minutesSinceLastTrade > 20) {
      systemStatus = 'DEFENSIVE_HOLD';
      summary = `Normal defensive pause (${minutesSinceLastTrade}m). Protecting capital against choppy low-RVOL regimes.`;
    } else {
      systemStatus = 'ACTIVE_SEARCH';
      summary = `Active execution pipeline. Scanned ${signals.length} universe contracts in real-time.`;
    }

    return {
      lastTradeTimestamp: effectiveLastTradeMs,
      minutesSinceLastTrade,
      totalSignalsScanned: signals.length,
      rejectionsByGate: {
        rvolGate: rvolCount,
        spreadGate: spreadCount,
        evGate: evCount,
        vwapDistanceGate: vwapCount,
        cooldownGate: cooldownCount,
        timeWindowGate: timeWindowCount,
        confidenceGate: confidenceCount
      },
      systemStatus,
      diagnosticSummary: summary
    };
  }, [signals, minutesSinceLastTrade, lastTradeTimestampMs]);

  // Format digital stopwatch display
  const hours = Math.floor(minutesSinceLastTrade / 60);
  const mins = minutesSinceLastTrade % 60;
  const secs = Math.floor((Math.max(0, currentTimeMs - (effectiveLastTradeMs || currentTimeMs)) % 60000) / 1000);

  const formattedTimer = effectiveLastTradeMs && effectiveLastTradeMs > 0
    ? `${hours > 0 ? `${hours}h ` : ''}${mins}m ${secs.toString().padStart(2, '0')}s`
    : 'No Trades Today (Awaiting Setup)';

  return (
    <div id="inactivity-watchdog-panel" className="bg-[#0B0F19] border border-gray-800 rounded-xl p-3 sm:p-4 text-xs font-mono text-gray-300 shadow-md">
      <div className="flex flex-wrap items-center justify-between gap-3">
        
        {/* Left: Inactivity Timer & Status Badge */}
        <div className="flex items-center space-x-3">
          <div className={`p-2 rounded-lg ${
            diagnostics.systemStatus === 'STUCK_SUSPECTED' 
              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' 
              : diagnostics.systemStatus === 'DEFENSIVE_HOLD'
              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
              : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
          }`}>
            <Clock className="w-5 h-5 animate-pulse" />
          </div>

          <div>
            <div className="flex items-center space-x-2">
              <span className="text-[10px] text-gray-400 uppercase font-bold">AutoTrader Inactivity Watchdog</span>
              <span className={`text-[9.5px] px-1.5 py-0.5 rounded font-black uppercase ${
                diagnostics.systemStatus === 'STUCK_SUSPECTED'
                  ? 'bg-rose-900/60 text-rose-300 border border-rose-700'
                  : diagnostics.systemStatus === 'DEFENSIVE_HOLD'
                  ? 'bg-amber-900/60 text-amber-300 border border-amber-700'
                  : 'bg-emerald-900/60 text-emerald-300 border border-emerald-700'
              }`}>
                {diagnostics.systemStatus === 'STUCK_SUSPECTED' ? '⚠️ High Selectivity (Quiet)' : diagnostics.systemStatus === 'DEFENSIVE_HOLD' ? '🛡️ Defensive Capital Hold' : '⚡ Active Real-Time Scanner'}
              </span>
            </div>
            
            <div className="flex items-center space-x-2 mt-0.5">
              <span className="text-sm sm:text-base font-black text-white">
                Time Since Last Trade: <span className="text-amber-400">{formattedTimer}</span>
              </span>
              <span className="text-[10.5px] text-gray-400 hidden sm:inline">
                ({tradingMode === 'LIVE' ? '🔴 Live Broker Filter' : '🟢 Shadow Quant Sandbox'})
              </span>
            </div>
          </div>
        </div>

        {/* Right: Quick Action Controls */}
        <div className="flex items-center space-x-2">
          {onForceRecalibrate && (
            <button
              onClick={onForceRecalibrate}
              className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 hover:text-white border border-gray-700 rounded font-bold text-[11px] flex items-center space-x-1.5 transition-all cursor-pointer active:scale-95"
              title="Force full re-calibration of all universe candidates against current tick"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>Force Re-Scan Universe</span>
            </button>
          )}

          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white rounded border border-gray-700 cursor-pointer"
            title="Toggle Gate Bottleneck Breakdown"
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expandable Diagnostic Breakdown */}
      {isExpanded && (
        <div className="mt-4 pt-3 border-t border-gray-800 space-y-3 animate-in fade-in duration-150">
          <p className="text-[11px] text-gray-400 leading-relaxed">
            {diagnostics.diagnosticSummary}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-center">
            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">RVOL Gate (&gt;1.4x)</span>
              <span className="text-sm font-black text-amber-400">{diagnostics.rejectionsByGate.rvolGate}</span>
              <span className="text-[9px] text-gray-400 block">Low Vol Blocked</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">Spread Gate (&lt;0.6%)</span>
              <span className="text-sm font-black text-blue-400">{diagnostics.rejectionsByGate.spreadGate}</span>
              <span className="text-[9px] text-gray-400 block">Illiquidity Filter</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">Net EV Gate (&gt;₹0)</span>
              <span className="text-sm font-black text-rose-400">{diagnostics.rejectionsByGate.evGate}</span>
              <span className="text-[9px] text-gray-400 block">Negative Expectancy</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">VWAP Proximity</span>
              <span className="text-sm font-black text-purple-400">{diagnostics.rejectionsByGate.vwapDistanceGate}</span>
              <span className="text-[9px] text-gray-400 block">Over-extended</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">Re-entry Lock</span>
              <span className="text-sm font-black text-teal-400">{diagnostics.rejectionsByGate.cooldownGate}</span>
              <span className="text-[9px] text-gray-400 block">15m Cooldown</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">Expiry Window</span>
              <span className="text-sm font-black text-emerald-400">{diagnostics.rejectionsByGate.timeWindowGate}</span>
              <span className="text-[9px] text-gray-400 block">15m Intraday Window</span>
            </div>

            <div className="bg-gray-900/80 p-2 rounded border border-gray-800">
              <span className="text-[9.5px] text-gray-400 uppercase block font-bold">Wilson Score</span>
              <span className="text-sm font-black text-amber-300">{diagnostics.rejectionsByGate.confidenceGate}</span>
              <span className="text-[9px] text-gray-400 block">&lt;52% Confidence</span>
            </div>
          </div>

          <div className="bg-[#07090E] p-2.5 rounded border border-gray-800 flex items-start space-x-2 text-[10.5px]">
            <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-gray-200">Quant Insight: </span>
              <span className="text-gray-400">
                Loss-making signals naturally represent the ~35%–42% inherent statistical variance in quantitative scalping. The AutoTrader protects capital by strictly cutting losers via Dynamic Trailing Stop Loss (TSL) and 12-minute Time-Stops before Theta decay compounds.
              </span>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
