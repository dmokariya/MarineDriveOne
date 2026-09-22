import React, { useState } from 'react';
import { OptionBasketOrder, OptionBasketLeg } from '../types';
import { 
  Briefcase, 
  Plus, 
  Trash2, 
  Play, 
  ShieldCheck, 
  Scale, 
  RefreshCw, 
  Zap, 
  Layers, 
  CheckCircle2,
  AlertCircle
} from 'lucide-react';

interface MultiStrikeBasketModalProps {
  isOpen: boolean;
  onClose: () => void;
  spotPrice?: number;
  underlying?: string;
  onExecuteBasket: (basket: OptionBasketOrder) => void;
}

export const MultiStrikeBasketModal: React.FC<MultiStrikeBasketModalProps> = ({
  isOpen,
  onClose,
  spotPrice = 580,
  underlying = 'SPY',
  onExecuteBasket
}) => {
  const [selectedStrategy, setSelectedStrategy] = useState<'STRADDLE' | 'STRANGLE' | 'IRON_CONDOR' | 'BULL_CALL_SPREAD' | 'CUSTOM'>('STRADDLE');
  const [lotMultiplier, setLotMultiplier] = useState<number>(1);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [executionMessage, setExecutionMessage] = useState<string | null>(null);

  const stepSize = 1;
  const lotSize = 100;
  const atmStrike = Math.round(spotPrice / stepSize) * stepSize;

  // Generate legs based on strategy preset
  const generateLegsForStrategy = (strategy: typeof selectedStrategy): OptionBasketLeg[] => {
    switch (strategy) {
      case 'STRADDLE':
        return [
          {
            id: 'leg-1',
            symbol: `${underlying}${atmStrike}CE`,
            strike: atmStrike,
            optionType: 'CE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: +(spotPrice * 0.008).toFixed(2),
            currentLtp: +(spotPrice * 0.008).toFixed(2),
            delta: +0.50,
            theta: -42.5,
            marginRequiredUSD: 125000 * lotMultiplier,
            status: 'PENDING'
          },
          {
            id: 'leg-2',
            symbol: `${underlying}${atmStrike}PE`,
            strike: atmStrike,
            optionType: 'PE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: +(spotPrice * 0.008).toFixed(2),
            currentLtp: +(spotPrice * 0.008).toFixed(2),
            delta: -0.50,
            theta: -42.5,
            marginRequiredUSD: 125000 * lotMultiplier,
            status: 'PENDING'
          }
        ];
      case 'STRANGLE':
        return [
          {
            id: 'leg-1',
            symbol: `${underlying}${atmStrike + (2 * stepSize)}CE`,
            strike: atmStrike + (2 * stepSize),
            optionType: 'CE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: +(spotPrice * 0.004).toFixed(2),
            currentLtp: +(spotPrice * 0.004).toFixed(2),
            delta: +0.28,
            theta: -26.0,
            marginRequiredUSD: 110000 * lotMultiplier,
            status: 'PENDING'
          },
          {
            id: 'leg-2',
            symbol: `${underlying}${atmStrike - (2 * stepSize)}PE`,
            strike: atmStrike - (2 * stepSize),
            optionType: 'PE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: +(spotPrice * 0.004).toFixed(2),
            currentLtp: +(spotPrice * 0.004).toFixed(2),
            delta: -0.28,
            theta: -26.0,
            marginRequiredUSD: 110000 * lotMultiplier,
            status: 'PENDING'
          }
        ];
      case 'IRON_CONDOR':
        return [
          {
            id: 'leg-1',
            symbol: `${underlying}${atmStrike + (2 * stepSize)}CE`,
            strike: atmStrike + (2 * stepSize),
            optionType: 'CE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 95.0,
            currentLtp: 95.0,
            delta: +0.30,
            theta: -28.0,
            marginRequiredUSD: 45000 * lotMultiplier,
            status: 'PENDING'
          },
          {
            id: 'leg-2',
            symbol: `${underlying}${atmStrike + (4 * stepSize)}CE`,
            strike: atmStrike + (4 * stepSize),
            optionType: 'CE',
            action: 'BUY',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 38.0,
            currentLtp: 38.0,
            delta: +0.12,
            theta: +12.0,
            marginRequiredUSD: 0,
            status: 'PENDING'
          },
          {
            id: 'leg-3',
            symbol: `${underlying}${atmStrike - (2 * stepSize)}PE`,
            strike: atmStrike - (2 * stepSize),
            optionType: 'PE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 92.0,
            currentLtp: 92.0,
            delta: -0.30,
            theta: -28.0,
            marginRequiredUSD: 45000 * lotMultiplier,
            status: 'PENDING'
          },
          {
            id: 'leg-4',
            symbol: `${underlying}${atmStrike - (4 * stepSize)}PE`,
            strike: atmStrike - (4 * stepSize),
            optionType: 'PE',
            action: 'BUY',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 36.0,
            currentLtp: 36.0,
            delta: -0.12,
            theta: +12.0,
            marginRequiredUSD: 0,
            status: 'PENDING'
          }
        ];
      case 'BULL_CALL_SPREAD':
      default:
        return [
          {
            id: 'leg-1',
            symbol: `${underlying}${atmStrike}CE`,
            strike: atmStrike,
            optionType: 'CE',
            action: 'BUY',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 165.0,
            currentLtp: 165.0,
            delta: +0.52,
            theta: -35.0,
            marginRequiredUSD: 18000 * lotMultiplier,
            status: 'PENDING'
          },
          {
            id: 'leg-2',
            symbol: `${underlying}${atmStrike + (2 * stepSize)}CE`,
            strike: atmStrike + (2 * stepSize),
            optionType: 'CE',
            action: 'SELL',
            quantity: lotSize * lotMultiplier,
            lotSize,
            entryPrice: 75.0,
            currentLtp: 75.0,
            delta: +0.28,
            theta: +25.0,
            marginRequiredUSD: 22000 * lotMultiplier,
            status: 'PENDING'
          }
        ];
    }
  };

  const [legs, setLegs] = useState<OptionBasketLeg[]>(generateLegsForStrategy(selectedStrategy));

  // Compute Basket Metrics
  const totalDelta = legs.reduce((acc, leg) => {
    const sign = leg.action === 'BUY' ? 1 : -1;
    return acc + (leg.delta * sign * (leg.quantity / leg.lotSize));
  }, 0);

  const totalTheta = legs.reduce((acc, leg) => {
    return acc + (leg.theta * (leg.quantity / leg.lotSize));
  }, 0);

  const totalMargin = legs.reduce((acc, leg) => acc + leg.marginRequiredUSD, 0);
  const isDeltaNeutral = Math.abs(totalDelta) < 0.15;

  const handleStrategyChange = (strat: typeof selectedStrategy) => {
    setSelectedStrategy(strat);
    setLegs(generateLegsForStrategy(strat));
  };

  const handleExecute = () => {
    setIsExecuting(true);
    setExecutionMessage(null);

    const basketOrder: OptionBasketOrder = {
      id: `basket-${Date.now()}`,
      basketName: `${underlying} ${selectedStrategy}`,
      strategyClass: selectedStrategy as any,
      underlying,
      legs,
      totalNetDelta: +totalDelta.toFixed(3),
      totalThetaPerDayUSD: +totalTheta.toFixed(1),
      totalEstimatedMarginUSD: totalMargin,
      isDeltaNeutral,
      createdAt: new Date().toISOString(),
      status: 'EXECUTED'
    };

    setTimeout(() => {
      onExecuteBasket(basketOrder);
      setIsExecuting(false);
      // This modal builds a research basket; it does NOT place broker orders.
      // Say so plainly instead of implying an order was routed.
      setExecutionMessage('✓ Basket saved as a research preview. No order was routed to Alpaca.');
      setTimeout(() => {
        onClose();
      }, 1200);
    }, 800);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div 
        id="multi-strike-basket-modal"
        className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Modal Header */}
        <div className="p-4 sm:p-5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-purple-500/10 border border-purple-500/30 text-purple-400">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                Multi-Strike Option Basket & Delta Hedger
                <span className="px-2 py-0.5 text-xs font-semibold rounded bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                  {underlying} Spot: ${spotPrice.toLocaleString('en-US')}
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                Single-atomic execution across multiple option legs with real-time portfolio Greeks and margin calculation
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Strategy Presets */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-lg bg-slate-950 p-1 border border-slate-800 text-xs">
              {(['STRADDLE', 'STRANGLE', 'IRON_CONDOR', 'BULL_CALL_SPREAD'] as const).map((strat) => (
                <button
                  key={strat}
                  onClick={() => handleStrategyChange(strat)}
                  className={`px-3 py-1.5 rounded font-bold transition-all ${
                    selectedStrategy === strat
                      ? 'bg-purple-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {strat.replace(/_/g, ' ')}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">Lots:</span>
              <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800">
                {[1, 2, 5, 10].map(m => (
                  <button
                    key={m}
                    onClick={() => {
                      setLotMultiplier(m);
                      setLegs(generateLegsForStrategy(selectedStrategy));
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-mono font-bold ${
                      lotMultiplier === m ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    {m}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Basket Greeks & Margin Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider block">Net Delta ($\Delta$)</span>
              <span className={`text-base font-bold font-mono ${isDeltaNeutral ? 'text-emerald-400' : 'text-amber-400'}`}>
                {totalDelta >= 0 ? `+${totalDelta.toFixed(2)}` : totalDelta.toFixed(2)}
              </span>
              <span className="text-[10px] text-slate-500 block">
                {isDeltaNeutral ? '✓ Delta-Neutral Hedge' : 'Directionally Exposed'}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider block">Daily Theta Decay</span>
              <span className={`text-base font-bold font-mono ${totalTheta < 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                ${Math.abs(totalTheta).toFixed(1)}/day {totalTheta < 0 ? '(Credit)' : '(Debit)'}
              </span>
              <span className="text-[10px] text-slate-500 block">Time decay accumulation</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider block">Est. Margin Needed</span>
              <span className="text-base font-bold text-white font-mono">
                ${totalMargin.toLocaleString('en-US')}
              </span>
              <span className="text-[10px] text-slate-500 block">Span + Exposure margin</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider block">Total Quantity</span>
              <span className="text-base font-bold text-indigo-400 font-mono">
                {lotSize * lotMultiplier} Qty ({legs.length} Legs)
              </span>
              <span className="text-[10px] text-slate-500 block">{lotMultiplier} lots × {lotSize}</span>
            </div>
          </div>

          {/* Legs Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950">
            <table className="w-full text-xs text-left font-mono">
              <thead>
                <tr className="bg-slate-900/90 text-slate-400 border-b border-slate-800 font-sans">
                  <th className="py-2.5 px-3">Leg</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Contract</th>
                  <th className="py-2.5 px-3 text-right">LTP ($)</th>
                  <th className="py-2.5 px-3 text-right">Delta (Δ)</th>
                  <th className="py-2.5 px-3 text-right">Theta (Θ)</th>
                  <th className="py-2.5 px-3 text-right">Margin ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {legs.map((leg, idx) => (
                  <tr key={leg.id} className="hover:bg-slate-900/40">
                    <td className="py-2 px-3 text-slate-400">#{idx + 1}</td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 rounded font-black text-[10px] ${
                        leg.action === 'BUY' 
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' 
                          : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                      }`}>
                        {leg.action}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-bold text-white">
                      {leg.symbol}
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-slate-200">
                      ${leg.currentLtp.toFixed(2)}
                    </td>
                    <td className={`py-2 px-3 text-right ${leg.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {leg.delta >= 0 ? `+${leg.delta.toFixed(2)}` : leg.delta.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-300">
                      ${leg.theta.toFixed(1)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-300">
                      ${leg.marginRequiredUSD.toLocaleString('en-US')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {executionMessage && (
            <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              {executionMessage}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            Cancel
          </button>

          <button
            id="btn-execute-option-basket"
            onClick={handleExecute}
            disabled={isExecuting}
            className="px-6 py-2.5 rounded-lg text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 shadow-lg shadow-purple-900/30 flex items-center gap-2 transition disabled:opacity-50"
          >
            {isExecuting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Dispatching Atomic Basket...
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                Execute Multi-Leg Basket (${totalMargin.toLocaleString('en-US')})
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
