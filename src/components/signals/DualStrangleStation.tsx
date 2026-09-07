import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Zap, AlertTriangle, CheckCircle, XCircle, RefreshCw, Settings, Play, Pause, Trash2, Shield, Link } from 'lucide-react';

interface DualStrangleStationProps {
  quotes: Record<string, any>;
  spotIndices: Record<string, number>;
  positions?: any[];
  tradingMode?: 'SHADOW' | 'LIVE';
  addLog?: (type: string, message: string, symbol?: string) => void;
  addToast?: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  handleExecuteSignalShadow: (signal: any, origin?: 'MANUAL' | 'AUTO') => Promise<boolean> | void;
  // Additional props from LiveSignalsView
  dualStrangleIndex?: 'SPY' | 'QQQ';
  setDualStrangleIndex?: React.Dispatch<React.SetStateAction<'SPY' | 'QQQ'>>;
  spotPrice?: number;
  onExecuteSignalZerodha?: (signal: any) => void;
  handleTriggerFeedback?: (msg: string) => void;
}

export const DualStrangleStation: React.FC<DualStrangleStationProps> = ({
  quotes = {},
  spotIndices = {},
  positions = [],
  tradingMode = 'SHADOW',
  addLog = () => {},
  addToast = () => {},
  handleExecuteSignalShadow,
  dualStrangleIndex,
  setDualStrangleIndex,
  spotPrice,
  onExecuteSignalZerodha,
  handleTriggerFeedback
}) => {
  const [selectedUnderlying, setSelectedUnderlying] = useState<'SPY' | 'QQQ'>('SPY');
  const [weeklyStrikes, setWeeklyStrikes] = useState<{call: number, put: number}>({call: 0, put: 0});
  const [monthlyStrikes, setMonthlyStrikes] = useState<{call: number, put: number}>({call: 0, put: 0});
  const [weeklyPrices, setWeeklyPrices] = useState({call: 0, put: 0});
  const [monthlyPrices, setMonthlyPrices] = useState({call: 0, put: 0});
  const [status, setStatus] = useState<'IDLE' | 'PREFLIGHT' | 'DEPLOYING' | 'ACTIVE'>('IDLE');
  const [quantity, setQuantity] = useState(1);
  const [expirySelection, setExpirySelection] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [lastDeployment, setLastDeployment] = useState<string | null>(null);

  const authorizedUnderlyings = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];

  useEffect(() => {
    // Use dualStrangleIndex from props if provided, otherwise use local state
    const underlying = dualStrangleIndex || selectedUnderlying;
    if (setDualStrangleIndex && dualStrangleIndex) {
      setSelectedUnderlying(dualStrangleIndex);
    }

    const spot = spotIndices[underlying];
    if (!spot) return;

    const stepSize = 1;
    const atmStrike = Math.round(spot / stepSize) * stepSize;

    // Weekly: ATM ± 1 strike
    const weeklyCall = atmStrike + stepSize;
    const weeklyPut = atmStrike - stepSize;

    // Monthly: ATM ± 2 strikes
    const monthlyCall = atmStrike + stepSize * 2;
    const monthlyPut = atmStrike - stepSize * 2;

    setWeeklyStrikes({call: weeklyCall, put: weeklyPut});
    setMonthlyStrikes({call: monthlyCall, put: monthlyPut});

    // Get prices from quotes
    const weeklyCallSym = `${underlying}${weeklyCall}C`;
    const weeklyPutSym = `${underlying}${weeklyPut}P`;
    const monthlyCallSym = `${underlying}${monthlyCall}C`;
    const monthlyPutSym = `${underlying}${monthlyPut}P`;

    setWeeklyPrices({
      call: quotes[weeklyCallSym]?.lastPrice || 0,
      put: quotes[weeklyPutSym]?.lastPrice || 0
    });
    setMonthlyPrices({
      call: quotes[monthlyCallSym]?.lastPrice || 0,
      put: quotes[monthlyPutSym]?.lastPrice || 0
    });
  }, [dualStrangleIndex, selectedUnderlying, spotIndices, quotes]);

  const getCurrentStrikes = () => expirySelection === 'WEEKLY' ? weeklyStrikes : monthlyStrikes;
  const getCurrentPrices = () => expirySelection === 'WEEKLY' ? weeklyPrices : monthlyPrices;

  const runPreflight = () => {
    const strikes = getCurrentStrikes();
    const prices = getCurrentPrices();
    const underlying = dualStrangleIndex || selectedUnderlying;
    const callSymbol = `${underlying}${strikes.call}C`;
    const putSymbol = `${underlying}${strikes.put}P`;
    const callQuote = quotes[callSymbol];
    const putQuote = quotes[putSymbol];

    if (!callQuote || !putQuote) {
      addToast('ERROR', 'Preflight Failed', 'Missing quotes for one or both legs');
      return false;
    }

    const callDepth = callQuote.depth?.sell?.[0]?.quantity || 0;
    const putDepth = putQuote.depth?.sell?.[0]?.quantity || 0;
    const callSpread = ((callQuote.depth?.sell?.[0]?.price - callQuote.depth?.buy?.[0]?.price) / callQuote.lastPrice) * 100;
    const putSpread = ((putQuote.depth?.sell?.[0]?.price - putQuote.depth?.buy?.[0]?.price) / putQuote.lastPrice) * 100;

    const maxSpread = tradingMode === 'SHADOW' ? 5.0 : 1.5;
    if (callSpread > maxSpread || putSpread > maxSpread) {
      addToast('WARNING', 'Wide Spread', `Spread exceeds ${tradingMode} limit`);
      return false;
    }

    if (callDepth < quantity || putDepth < quantity) {
      addToast('WARNING', 'Insufficient Depth', `Required: ${quantity} contracts`);
      return false;
    }

    setStatus('PREFLIGHT');
    addLog('SYSTEM', `Dual strangle preflight passed for ${underlying} ${expirySelection}`, underlying);
    return true;
  };

  const deployDualStrangle = async () => {
    if (!runPreflight()) return;

    setStatus('DEPLOYING');
    const strikes = getCurrentStrikes();
    const prices = getCurrentPrices();
    const underlying = dualStrangleIndex || selectedUnderlying;
    const callSymbol = `${underlying}${strikes.call}C`;
    const putSymbol = `${underlying}${strikes.put}P`;

    const callSignal = {
      id: `dual_call_${Date.now()}`,
      symbol: callSymbol,
      direction: 'SELL' as const,
      entryPrice: prices.call,
      stopLossPrice: prices.call * 1.5,
      targetPrice: prices.call * 0.2,
      quantity,
      optionStyle: 'CALL' as const,
      strategyVersion: 'DUAL_STRANGLE_STATION',
      goldenGateScore: 80,
      zerodhaPayload: { tradingsymbol: callSymbol, exchange: 'CBOE', quantity, price: prices.call }
    };

    const putSignal = {
      id: `dual_put_${Date.now()}`,
      symbol: putSymbol,
      direction: 'SELL' as const,
      entryPrice: prices.put,
      stopLossPrice: prices.put * 1.5,
      targetPrice: prices.put * 0.2,
      quantity,
      optionStyle: 'PUT' as const,
      strategyVersion: 'DUAL_STRANGLE_STATION',
      goldenGateScore: 80,
      zerodhaPayload: { tradingsymbol: putSymbol, exchange: 'CBOE', quantity, price: prices.put }
    };

    try {
      const callResult = await handleExecuteSignalShadow(callSignal, 'MANUAL');
      const putResult = await handleExecuteSignalShadow(putSignal, 'MANUAL');

      if (callResult && putResult) {
        setStatus('ACTIVE');
        setLastDeployment(new Date().toLocaleTimeString());
        addToast('SUCCESS', 'Dual Strangle Deployed', `${selectedUnderlying} ${expirySelection} ${strikes.call}C/${strikes.put}P`);
        addLog('SIGNAL', `🎯 DUAL STRANGLE: ${selectedUnderlying} ${expirySelection} ${strikes.call}C/${strikes.put}P`, selectedUnderlying);
      } else {
        addToast('ERROR', 'Partial Fill', 'One leg failed');
      }
    } catch (err: any) {
      setStatus('IDLE');
      addToast('ERROR', 'Deployment Failed', err?.message || 'Unknown error');
    }
  };

  const underlying = dualStrangleIndex || selectedUnderlying;
  const strikes = getCurrentStrikes();
  const prices = getCurrentPrices();

  return (
    <motion.div className="p-4 bg-gray-900 border border-gray-700 rounded-lg" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-white flex items-center gap-2">
          <Link className="text-purple-400" size={20} />
          Dual Strangle Station
        </h3>
        <span className={`px-2 py-1 rounded text-xs font-mono ${
          status === 'ACTIVE' ? 'bg-green-900 text-green-300' :
          status === 'PREFLIGHT' ? 'bg-yellow-900 text-yellow-300' :
          status === 'DEPLOYING' ? 'bg-blue-900 text-blue-300' :
          'bg-gray-700 text-gray-300'
        }`}>
          {status}
        </span>
      </div>

      <div className="flex gap-3 mb-4">
        {dualStrangleIndex ? (
          <div className="flex-1 bg-gray-800 border border-purple-500/50 rounded px-3 py-2 text-white text-sm">
            <span className="text-xs text-purple-400">Underlying: </span>
            <span className="font-mono font-bold">{dualStrangleIndex}</span>
          </div>
        ) : (
          <select
            value={selectedUnderlying}
            onChange={(e) => setSelectedUnderlying(e.target.value as 'SPY' | 'QQQ')}
            className="flex-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:ring-2 focus:ring-purple-400"
          >
            {authorizedUnderlyings.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
        )}

        <select
          value={expirySelection}
          onChange={(e) => setExpirySelection(e.target.value as 'WEEKLY' | 'MONTHLY')}
          className="w-32 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:ring-2 focus:ring-purple-400"
        >
          <option value="WEEKLY">Weekly</option>
          <option value="MONTHLY">Monthly</option>
        </select>

        <input
          type="number"
          value={quantity}
          onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
          min={1}
          max={10}
          className="w-20 bg-gray-800 border border-gray-600 rounded px-2 py-2 text-white text-sm text-center focus:ring-2 focus:ring-purple-400"
          placeholder="Qty"
        />
      </div>

      <div className="grid grid-cols-2 gap-4 mb-4">
        {/* Call Leg */}
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-gray-400">Call</span>
            <span className="text-green-400 font-medium">{strikes.call}C</span>
          </div>
          <div className="text-2xl font-mono text-white">${prices.call.toFixed(2)}</div>
          <div className="text-xs text-gray-500">Credit: ${prices.call.toFixed(2)}</div>
        </div>

        {/* Put Leg */}
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-gray-400">Put</span>
            <span className="text-red-400 font-medium">{strikes.put}P</span>
          </div>
          <div className="text-2xl font-mono text-white">${prices.put.toFixed(2)}</div>
          <div className="text-xs text-gray-500">Credit: ${prices.put.toFixed(2)}</div>
        </div>
      </div>

      <div className="bg-gray-800 p-3 rounded border border-gray-600 mb-4">
        <div className="flex justify-between text-sm">
          <span className="text-gray-400">Combined Credit</span>
          <span className="text-green-400 font-mono text-lg">${(prices.call + prices.put).toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-sm mt-1">
          <span className="text-gray-400">Max Risk (est.)</span>
          <span className="text-red-400 font-mono text-lg">${((strikes.call - strikes.put) * 100 - (prices.call + prices.put) * 100).toFixed(2)}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          onClick={runPreflight}
          disabled={tradingMode === 'LIVE' || status === 'DEPLOYING'}
          className="flex-1 px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded text-sm font-medium disabled:opacity-50"
        >
          <RefreshCw className="inline w-4 h-4 mr-1" /> Preflight
        </button>

        <button
          onClick={deployDualStrangle}
          disabled={tradingMode === 'LIVE' || status === 'DEPLOYING'}
          className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-500 text-white rounded text-sm font-medium disabled:opacity-50"
        >
          <Play className="inline w-4 h-4 mr-1" /> Deploy Dual Strangle
        </button>
      </div>

      {tradingMode === 'LIVE' && (
        <div className="mt-2 p-2 bg-yellow-900/30 border border-yellow-700 rounded text-xs text-yellow-300">
          <AlertTriangle className="inline w-3 h-3 mr-1" />
          Live deployment requires ROLL_LIVE_ARMED = true
        </div>
      )}

      {lastDeployment && (
        <div className="mt-2 text-xs text-gray-500">Last: {lastDeployment}</div>
      )}
    </motion.div>
  );
}

export default DualStrangleStation;