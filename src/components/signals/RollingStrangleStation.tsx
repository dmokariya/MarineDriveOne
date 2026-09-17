import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  Zap, AlertTriangle, CheckCircle, XCircle, RefreshCw, Settings, Play, Pause, Trash2, Shield
} from 'lucide-react';

interface RollingStrangleStationProps {
  quotes: Record<string, any>;
  spotIndices: Record<string, number>;
  positions: any[];
  tradingMode: 'SHADOW' | 'LIVE';
  addLog: (type: string, message: string, symbol?: string) => void;
  addToast: (type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING', title: string, message: string) => void;
  handleExecuteSignalShadow: (signal: any, origin: 'MANUAL' | 'AUTO') => Promise<boolean>;
}

export const RollingStrangleStation: React.FC<RollingStrangleStationProps> = ({
  quotes,
  spotIndices,
  positions,
  tradingMode,
  addLog,
  addToast,
  handleExecuteSignalShadow
}) => {
  const [autoDeployShadow, setAutoDeployShadow] = useState(false);
  const [selectedUnderlying, setSelectedUnderlying] = useState('SPY');
  const [callStrike, setCallStrike] = useState(0);
  const [putStrike, setPutStrike] = useState(0);
  const [callPrice, setCallPrice] = useState(0);
  const [putPrice, setPutPrice] = useState(0);
  const [status, setStatus] = useState<'IDLE' | 'PREFLIGHT' | 'DEPLOYING' | 'ACTIVE' | 'ORPHAN_RECOVERY'>('IDLE');
  const [skewMetrics, setSkewMetrics] = useState<any>(null);
  const [lastDeployment, setLastDeployment] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [deployedCallSymbol, setDeployedCallSymbol] = useState<string | null>(null);
  const [deployedPutSymbol, setDeployedPutSymbol] = useState<string | null>(null);

  const authorizedUnderlyings = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];

  // Update strikes and prices when underlying or spot changes
  useEffect(() => {
    const spot = spotIndices[selectedUnderlying];
    if (spot) {
      const stepSize = 1; // US options typically $1 strikes
      const atmStrike = Math.round(spot / stepSize) * stepSize;
      setCallStrike(atmStrike + stepSize); // Slightly OTM call
      setPutStrike(atmStrike - stepSize);  // Slightly OTM put

      // Estimate prices from quotes
      const callSymbol = `${selectedUnderlying}${callStrike}C`;
      const putSymbol = `${selectedUnderlying}${putStrike}P`;
      const callQuote = quotes[callSymbol];
      const putQuote = quotes[putSymbol];
      setCallPrice(callQuote?.lastPrice || 0);
      setPutPrice(putQuote?.lastPrice || 0);
    }
  }, [selectedUnderlying, spotIndices, quotes]);

  const buildCallSymbol = (underlying: string, strike: number) => `${underlying}${strike}C`;
  const buildPutSymbol = (underlying: string, strike: number) => `${underlying}${strike}P`;

  const runPreflight = () => {
    const callSymbol = buildCallSymbol(selectedUnderlying, callStrike);
    const putSymbol = buildPutSymbol(selectedUnderlying, putStrike);
    const callQuote = quotes[callSymbol];
    const putQuote = quotes[putSymbol];

    if (!callQuote || !putQuote) {
      addToast('ERROR', 'Preflight Failed', 'Missing quotes for one or both legs');
      return false;
    }

    // Simple preflight checks
    const callDepth = callQuote.depth?.sell?.[0]?.quantity || 0;
    const putDepth = putQuote.depth?.sell?.[0]?.quantity || 0;
    const callSpread = ((callQuote.depth?.sell?.[0]?.price - callQuote.depth?.buy?.[0]?.price) / callQuote.lastPrice) * 100;
    const putSpread = ((putQuote.depth?.sell?.[0]?.price - putQuote.depth?.buy?.[0]?.price) / putQuote.lastPrice) * 100;

    const maxSpread = tradingMode === 'SHADOW' ? 5.0 : 1.5;
    if (callSpread > maxSpread || putSpread > maxSpread) {
      addToast('WARNING', 'Wide Spread', `Spread exceeds ${tradingMode} limit: Call ${callSpread.toFixed(2)}%, Put ${putSpread.toFixed(2)}%`);
      return false;
    }

    if (callDepth < quantity || putDepth < quantity) {
      addToast('WARNING', 'Insufficient Depth', `Call depth: ${callDepth}, Put depth: ${putDepth}, Required: ${quantity}`);
      return false;
    }

    setStatus('PREFLIGHT');
    addLog('SYSTEM', `Strangle preflight passed for ${selectedUnderlying} ${callStrike}C/${putStrike}P`, selectedUnderlying);
    return true;
  };

  const deployStrangle = async () => {
    if (!runPreflight()) return;

    setStatus('DEPLOYING');
    const callSymbol = buildCallSymbol(selectedUnderlying, callStrike);
    const putSymbol = buildPutSymbol(selectedUnderlying, putStrike);

    // Create synthetic signals for both legs
    const callSignal = {
      id: `strangle_call_${Date.now()}`,
      symbol: callSymbol,
      direction: 'SELL' as const,
      entryPrice: callPrice,
      stopLossPrice: callPrice * 1.5,
      targetPrice: callPrice * 0.2,
      quantity,
      optionStyle: 'CALL' as const,
      strategyVersion: 'ROLLING_STRANGLE_STATION',
      goldenGateScore: 80,
      zerodhaPayload: { tradingsymbol: callSymbol, exchange: 'CBOE', quantity, price: callPrice }
    };

    const putSignal = {
      id: `strangle_put_${Date.now()}`,
      symbol: putSymbol,
      direction: 'SELL' as const,
      entryPrice: putPrice,
      stopLossPrice: putPrice * 1.5,
      targetPrice: putPrice * 0.2,
      quantity,
      optionStyle: 'PUT' as const,
      strategyVersion: 'ROLLING_STRANGLE_STATION',
      goldenGateScore: 80,
      zerodhaPayload: { tradingsymbol: putSymbol, exchange: 'CBOE', quantity, price: putPrice }
    };

    try {
      // Execute both legs in Shadow mode
      setDeployedCallSymbol(callSymbol);
      setDeployedPutSymbol(putSymbol);
      const callResult = await handleExecuteSignalShadow(callSignal, 'MANUAL');
      const putResult = await handleExecuteSignalShadow(putSignal, 'MANUAL');

      if (callResult && putResult) {
        setStatus('ACTIVE');
        setLastDeployment(new Date().toLocaleTimeString());
        addToast('SUCCESS', 'Strangle Deployed', `${selectedUnderlying} ${callStrike}C/${putStrike}P deployed successfully`);
        addLog('SIGNAL', `🎯 STRANGLE DEPLOYED: ${selectedUnderlying} ${callStrike}C/${putStrike}P @ ${callPrice}/${putPrice}`, selectedUnderlying);
      } else {
        setStatus('ORPHAN_RECOVERY');
        addToast('ERROR', 'Partial Fill', 'One leg failed - check positions for orphan recovery');
      }
    } catch (err: any) {
      setStatus('IDLE');
      addToast('ERROR', 'Deployment Failed', err?.message || 'Unknown error');
    }
  };

  const handleOrphanRecovery = async () => {
    if (status !== 'ORPHAN_RECOVERY') return;
    // GGMD-022: probe the actual tracked book before acting — a timeout is not
    // proof of fill/cancel. Only a confirmed orphan is flattened; ambiguity is
    // escalated for manual review (never guessed).
    const isOpen = (sym: string | null) =>
      !!sym && positions.some((p) => (p.tradingsymbol || p.symbol) === sym && p.status === 'OPEN');

    const callOpen = isOpen(deployedCallSymbol);
    const putOpen = isOpen(deployedPutSymbol);

    if (callOpen && putOpen) {
      // Both legs actually landed — reconcile the pair, no unwind.
      setStatus('ACTIVE');
      addLog('SYSTEM', `Orphan probe: both legs present (${deployedCallSymbol}/${deployedPutSymbol}) — pair reconciled, no unwind.`, selectedUnderlying);
      addToast('INFO', 'Pair Reconciled', 'Both legs found on the book; orphan resolved without flattening.');
      return;
    }

    const flatten = async (symbol: string, optionStyle: 'CALL' | 'PUT', price: number) => {
      const unwindSignal = {
        id: `orphan_unwind_${Date.now()}`,
        symbol,
        direction: 'BUY' as const,
        entryPrice: price,
        stopLossPrice: 0,
        targetPrice: 0,
        quantity,
        optionStyle,
        strategyVersion: 'ORPHAN_UNWIND',
        goldenGateScore: 0,
        zerodhaPayload: { tradingsymbol: symbol, exchange: 'CBOE', quantity, price }
      };
      await handleExecuteSignalShadow(unwindSignal, 'MANUAL');
    };

    if (callOpen && !putOpen && deployedCallSymbol) {
      addLog('SYSTEM', `Orphan probe: call leg ${deployedCallSymbol} filled, put sibling absent — flattening the confirmed call orphan.`, selectedUnderlying);
      await flatten(deployedCallSymbol, 'CALL', callPrice);
      setStatus('IDLE');
      addToast('WARNING', 'Orphan Flattened', `Closed the orphaned call leg ${deployedCallSymbol}.`);
      return;
    }

    if (!callOpen && putOpen && deployedPutSymbol) {
      addLog('SYSTEM', `Orphan probe: put leg ${deployedPutSymbol} filled, call sibling absent — flattening the confirmed put orphan.`, selectedUnderlying);
      await flatten(deployedPutSymbol, 'PUT', putPrice);
      setStatus('IDLE');
      addToast('WARNING', 'Orphan Flattened', `Closed the orphaned put leg ${deployedPutSymbol}.`);
      return;
    }

    // Ambiguous (neither leg found, or unconfirmed): escalate, never guess.
    addLog('SYSTEM', 'Orphan probe: state ambiguous — no confirmed orphan to flatten; manual review required.', selectedUnderlying);
    addToast('ERROR', 'Recovery Escalated', 'Cannot determine which leg is orphaned. Manual review required — no action taken.');
  };

  return (
    <motion.div className="p-4 bg-gray-900 border border-gray-700 rounded-lg" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-white flex items-center gap-2">
          <Zap className="text-yellow-400" size={20} />
          Rolling Strangle Station
        </h3>
        <span className={`px-2 py-1 rounded text-xs font-mono ${
          status === 'ACTIVE' ? 'bg-green-900 text-green-300' :
          status === 'PREFLIGHT' ? 'bg-yellow-900 text-yellow-300' :
          status === 'DEPLOYING' ? 'bg-blue-900 text-blue-300' :
          status === 'ORPHAN_RECOVERY' ? 'bg-red-900 text-red-300' :
          'bg-gray-700 text-gray-300'
        }`}>
          {status}
        </span>
      </div>

      {/* Configuration */}
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div>
          <label className="block text-xs text-gray-400 mb-1">Underlying</label>
          <select
            value={selectedUnderlying}
            onChange={(e) => setSelectedUnderlying(e.target.value)}
            className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:ring-2 focus:ring-yellow-400"
          >
            {authorizedUnderlyings.map(u => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-gray-400 mb-1">Quantity (contracts)</label>
          <input
            type="number"
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
            min={1}
            max={10}
            className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:ring-2 focus:ring-yellow-400"
          />
        </div>
      </div>

      {/* Strikes & Prices */}
      <div className="grid grid-cols-4 gap-3 mb-4">
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="text-xs text-gray-400">Call Strike</div>
          <div className="text-xl font-mono text-yellow-300">{callStrike}</div>
          <div className="text-xs text-gray-500">${callPrice.toFixed(2)}</div>
        </div>
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="text-xs text-gray-400">Put Strike</div>
          <div className="text-xl font-mono text-yellow-300">{putStrike}</div>
          <div className="text-xs text-gray-500">${putPrice.toFixed(2)}</div>
        </div>
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="text-xs text-gray-400">Spot</div>
          <div className="text-xl font-mono text-white">${spotIndices[selectedUnderlying]?.toFixed(2) || 'N/A'}</div>
        </div>
        <div className="bg-gray-800 p-3 rounded border border-gray-600">
          <div className="text-xs text-gray-400">Combined Credit</div>
          <div className="text-xl font-mono text-green-400">${(callPrice + putPrice).toFixed(2)}</div>
        </div>
      </div>

      {/* Skew Metrics */}
      {skewMetrics && (
        <div className="mb-4 p-3 bg-gray-800 rounded border border-gray-600">
          <div className="text-xs text-gray-400 mb-2">Skew Metrics</div>
          <div className="grid grid-cols-4 gap-2 text-xs">
            <div>Call Δ: <span className="text-white">{skewMetrics.callDelta?.toFixed(2)}</span></div>
            <div>Put Δ: <span className="text-white">{skewMetrics.putDelta?.toFixed(2)}</span></div>
            <div>Imbalance: <span className={skewMetrics.deltaImbalance > 0 ? 'text-green-400' : 'text-red-400'}>{skewMetrics.deltaImbalance?.toFixed(2)}</span></div>
            <div>Action: <span className="text-yellow-300">{skewMetrics.recommendedAction}</span></div>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap gap-2 mb-4">
        <button
          onClick={runPreflight}
          disabled={tradingMode === 'LIVE' || status === 'DEPLOYING'}
          className="flex-1 px-4 py-2 bg-yellow-600 hover:bg-yellow-500 text-white rounded text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw className="inline w-4 h-4 mr-1" /> Run Preflight
        </button>

        <button
          onClick={deployStrangle}
          disabled={tradingMode === 'LIVE' || status === 'DEPLOYING' || !autoDeployShadow}
          className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-500 text-white rounded text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Play className="inline w-4 h-4 mr-1" /> Deploy Strangle
        </button>

        {status === 'ORPHAN_RECOVERY' && (
          <button
            onClick={handleOrphanRecovery}
            className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded text-sm font-medium"
          >
            <Shield className="inline w-4 h-4 mr-1" /> Resolve Orphan
          </button>
        )}
      </div>

      {/* Auto-deploy toggle (Shadow only) */}
      {tradingMode === 'SHADOW' && (
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <input
            type="checkbox"
            checked={autoDeployShadow}
            onChange={(e) => setAutoDeployShadow(e.target.checked)}
            className="w-4 h-4 accent-yellow-500"
          />
          Auto-deploy in Shadow when skew triggers (disabled in Live)
        </label>
      )}

      {tradingMode === 'LIVE' && (
        <div className="mt-2 p-2 bg-yellow-900/30 border border-yellow-700 rounded text-xs text-yellow-300">
          <AlertTriangle className="inline w-3 h-3 mr-1" />
          Live deployment requires ROLL_LIVE_ARMED = true (safety gate)
        </div>
      )}

      {lastDeployment && (
        <div className="mt-2 text-xs text-gray-500">
          Last deployment: {lastDeployment}
        </div>
      )}
    </motion.div>
  );
}

export default RollingStrangleStation;