import React from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';

interface LiveTradingCornerIndicatorProps {
  tradingMode: 'LIVE' | 'SHADOW';
  onSwitchToShadow: () => void;
  zerodhaUser?: string;
  isZerodhaConnected: boolean;
  activePositionsCount: number;
}

export const LiveTradingCornerIndicator: React.FC<LiveTradingCornerIndicatorProps> = ({
  tradingMode,
  onSwitchToShadow,
  isZerodhaConnected
}) => {
  if (tradingMode !== 'LIVE') return null;

  return (
    <div
      id="live-trading-corner-caution"
      className="fixed bottom-3 right-3 z-50 font-mono select-none"
      role="status"
      aria-label="Live trading is active"
    >
      <div className="flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-400/95 p-1 pl-2 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.45)] backdrop-blur">
        <AlertTriangle className="h-4 w-4 shrink-0 animate-pulse" />
        <span className="text-[9px] font-black tracking-wider">LIVE{isZerodhaConnected ? '' : ' • DISCONNECTED'}</span>
        <button
          type="button"
          onClick={onSwitchToShadow}
          className="flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-700 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-white shadow hover:bg-emerald-600 active:scale-95"
          title="Stop live routing and switch to Shadow paper trading"
        >
          <ShieldCheck className="h-3 w-3" />
          Shadow
        </button>
      </div>
    </div>
  );
};
