import React, { useState, useEffect } from 'react';
import { ActivePosition } from '../types';
import { Clock, AlertTriangle, ShieldAlert, Zap, Package, CheckCircle2 } from 'lucide-react';
import { etMinutesOfDay, ET_TIMEZONE } from '../utils/etClock.js';

// US markets close at 16:00 ET; warn 15 minutes before. (The prior value was the
// India/Zerodha 15:25 IST intraday square-off, carried over from the fork.)
const SQUARE_OFF_WARNING_MIN = 15 * 60 + 45; // 15:45 ET

interface SquareOffNotificationBannerProps {
  openPositions: ActivePosition[];
  onExitAllPositions: (reason: string) => void;
  onConvertAllToDelivery: () => void;
}

export const SquareOffNotificationBanner: React.FC<SquareOffNotificationBannerProps> = ({
  openPositions,
  onExitAllPositions,
  onConvertAllToDelivery
}) => {
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');
  const [isSimulationActive, setIsSimulationActive] = useState<boolean>(false);
  const [minsUntil325, setMinsUntil325] = useState<number>(0);
  const [is325Triggered, setIs325Triggered] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const etMin = etMinutesOfDay(now.getTime());
      const hours = Math.floor(etMin / 60);
      const minutes = etMin % 60;

      // Format in ET (America/New_York) — the US market this terminal trades.
      const etTime = new Date(now).toLocaleString('en-US', { timeZone: ET_TIMEZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      const timeString = `${etTime} ET`;
      setCurrentTimeStr(timeString);

      const diffMins = SQUARE_OFF_WARNING_MIN - etMin;
      setMinsUntil325(diffMins);

      // Trigger once we are within the 15:45 ET warning window, or in simulation.
      if ((etMin >= SQUARE_OFF_WARNING_MIN) || isSimulationActive) {
        setIs325Triggered(true);
      } else {
        setIs325Triggered(false);
      }
    };

    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, [isSimulationActive]);

  // US markets close at 16:00 ET; this warning fires at 15:45 ET. (The previous
  // wording described India/Zerodha MIS intraday rules, which do not apply here.)
  if (openPositions.length === 0) {
    return (
      <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded-sm flex items-center justify-between font-mono text-xs text-gray-400">
        <div className="flex items-center space-x-2">
          <Clock className="w-4 h-4 text-blue-400" />
          <span>US Market-Close Monitor (ET): <strong className="text-white">{currentTimeStr}</strong></span>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
            0 Open Intraday Positions
          </span>
          <button
            type="button"
            onClick={() => setIsSimulationActive(!isSimulationActive)}
            className="text-[10px] bg-gray-800 hover:bg-gray-700 text-gray-300 px-2 py-0.5 rounded font-bold border border-gray-600"
          >
            {isSimulationActive ? 'Stop Close Test' : '🧪 Test Close Alert'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 font-mono">
      {/* Market-close warning banner */}
      {(is325Triggered || isSimulationActive) ? (
        <div className="bg-gradient-to-r from-red-950 via-rose-900 to-amber-950 border-2 border-red-500 p-4 rounded-sm shadow-2xl space-y-3 animate-pulse text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-red-500/40 pb-2">
            <div className="flex items-center space-x-2 text-red-200">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <div>
                <span className="font-extrabold text-sm uppercase text-white tracking-wider flex items-center space-x-2">
                  <span>🚨 US MARKET CLOSE — SQUARE-OFF REMINDER</span>
                  <span className="bg-red-500 text-white px-2 py-0.5 rounded text-[9.5px]">
                    {openPositions.length} POSITION{openPositions.length > 1 ? 'S' : ''} OPEN
                  </span>
                </span>
                <p className="text-[10.5px] text-red-200 mt-0.5">
                  Current Time: <strong>{currentTimeStr}</strong> • US markets close at <strong>16:00 ET</strong>.
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => setIsSimulationActive(!isSimulationActive)}
                className="text-[10px] bg-red-900/60 hover:bg-red-800 text-red-200 px-2 py-1 rounded font-bold border border-red-500/50"
              >
                {isSimulationActive ? 'Exit Test Mode' : '🧪 Test Alert'}
              </button>
            </div>
          </div>

          <div className="bg-black/40 p-2.5 rounded border border-red-500/30 text-gray-200 text-[11px] leading-relaxed">
            <p className="font-medium">
              ⚠️ <strong>Action advised:</strong> consider squaring off intraday positions before the 16:00 ET close to avoid holding overnight or end-of-day slippage.
            </p>
          </div>

          {/* Direct One-Click Actions */}
          <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                onExitAllPositions('USER_325PM_PREVENTIVE_SQUAREOFF');
                setActionNotice(`Squared off all ${openPositions.length} open position(s) before market close.`);
              }}
              className="w-full sm:w-auto bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold px-4 py-2 rounded shadow-lg flex items-center justify-center space-x-2 text-xs border border-emerald-400/40 uppercase tracking-wide"
            >
              <Zap className="w-4 h-4 text-emerald-200" />
              <span>⚡ SQUARE OFF ALL {openPositions.length} POSITIONS NOW</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onConvertAllToDelivery();
                setActionNotice('Converted all active positions to delivery/overnight hold.');
              }}
              className="w-full sm:w-auto bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold px-4 py-2 rounded shadow-lg flex items-center justify-center space-x-2 text-xs border border-blue-400/40 uppercase tracking-wide"
            >
              <Package className="w-4 h-4 text-blue-200" />
              <span>📦 HOLD OVERNIGHT (CONVERT TO DELIVERY)</span>
            </button>
          </div>

          {actionNotice && (
            <div className="bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 p-2 rounded text-[10.5px] font-bold flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{actionNotice}</span>
            </div>
          )}
        </div>
      ) : (
        /* Pre-close countdown bar */
        <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-gray-300">
          <div className="flex items-center space-x-2">
            <Clock className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <span className="font-bold text-white uppercase text-[11px]">
                US Market-Close Countdown (ET): <strong className="text-amber-300">{currentTimeStr}</strong>
              </span>
              <p className="text-[10px] text-gray-400">
                Square-off reminder set for 15:45 ET (15 minutes before the 16:00 ET close).
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <span className="text-[10.5px] bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2.5 py-1 rounded font-bold">
              {openPositions.length} Open Intraday Position{openPositions.length > 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => setIsSimulationActive(true)}
              className="text-[10px] bg-amber-600/20 hover:bg-amber-600/40 text-amber-300 px-2.5 py-1 rounded font-bold border border-amber-500/40 transition-colors"
            >
              🧪 Simulate Close Warning
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
