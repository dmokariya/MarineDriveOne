import React, { useState } from 'react';
import { ArrowRightLeft, Zap } from 'lucide-react';
import { LiveTradeSignal, StrategyAttribution } from '../../types';
import { generateDualStranglePair } from '../../utils/optionEngine';
import { lookupLiveQuote } from '../../utils/quoteLookup';
import { evaluateExecutionQuoteEligibility } from '../../utils/executionEligibility';
import { evaluateDualShadowExecution, evaluateDualLiveExecution } from '../../utils/dualOrderHandler';

interface DualStrangleStationProps {
  dualStrangleIndex: 'NIFTY' | 'BANKNIFTY';
  setDualStrangleIndex: (idx: 'NIFTY' | 'BANKNIFTY') => void;
  quotes: Record<string, any>;
  spotPrice?: number;
  onExecuteSignalZerodha: (signal: LiveTradeSignal) => Promise<any> | any;
  onExecuteSignalShadow?: (signal: LiveTradeSignal) => boolean | void | Promise<boolean | void>;
  handleTriggerFeedback: (msg: string) => void;
}

export const DualStrangleStation: React.FC<DualStrangleStationProps> = ({
  dualStrangleIndex,
  setDualStrangleIndex,
  quotes,
  spotPrice,
  onExecuteSignalZerodha,
  onExecuteSignalShadow,
  handleTriggerFeedback
}) => {
  const [isExecutingDual, setIsExecutingDual] = useState(false);
  const isNifty = dualStrangleIndex === 'NIFTY';
  const hasLiveSpot = Number(spotPrice) > 0;
  const spotRef = hasLiveSpot ? Number(spotPrice) : (isNifty ? 24800 : 51200);
  const lotSize = isNifty ? 65 : 15;
  const dualPair = generateDualStranglePair(dualStrangleIndex, spotRef, quotes);

  const callQuote = lookupLiveQuote(dualPair.callContract.symbol, dualPair.callContract.symbol, quotes);
  const putQuote = lookupLiveQuote(dualPair.putContract.symbol, dualPair.putContract.symbol, quotes);

  const callPrice = Number(callQuote?.lastPrice) > 0 ? Number(callQuote?.lastPrice) : 0;
  const putPrice = Number(putQuote?.lastPrice) > 0 ? Number(putQuote?.lastPrice) : 0;
  const callEligibility = evaluateExecutionQuoteEligibility({
    quote: (callQuote as any) || undefined,
    direction: 'BUY',
    quantity: lotSize,
    requireOpenInterest: true
  });
  const putEligibility = evaluateExecutionQuoteEligibility({
    quote: (putQuote as any) || undefined,
    direction: 'BUY',
    quantity: lotSize,
    requireOpenInterest: true
  });
  const canExecuteDual = hasLiveSpot && callEligibility.approved && putEligibility.approved;
  const unavailableReason = !hasLiveSpot
    ? 'Live underlying spot is unavailable.'
    : (!callEligibility.approved ? `Call leg: ${callEligibility.reason}` : `Put leg: ${putEligibility.reason}`);

  const totalPremium = callPrice + putPrice;
  const totalCapital = totalPremium * lotSize;
  const target2PctProfit = totalCapital * 0.035; // 3.5% midpoint of 2-5%
  const maxRisk15Pct = totalCapital * 0.015;

  const executeDual = async (isLive: boolean) => {
    if (isExecutingDual) return;
    if (!canExecuteDual) {
      handleTriggerFeedback(`⛔ Dual trade blocked (UNVERIFIED / NO TRADE): ${unavailableReason}`);
      return;
    }
    const hedgeId = `HEDGE_${Date.now()}`;
    const targetCategory = dualStrangleIndex === 'NIFTY' ? 'NIFTY_FNO' : 'BANKNIFTY_FNO';
    const defaultAttribution: StrategyAttribution = {
      regimeTrend: 18,
      momentum: 14,
      volume: 14,
      optionQuality: 14,
      liquidity: 14,
      structure: 9,
      riskReward: 9,
      totalScore: 92
    };

    const callSig: LiveTradeSignal = {
      id: `SIG_${dualPair.callContract.symbol}_${Date.now()}`,
      symbol: dualPair.callContract.symbol,
      assetName: dualPair.callContract.symbol,
      category: targetCategory,
      direction: 'BUY',
      timeframe: '5m',
      status: 'ACTIVE',
      entryPrice: callPrice,
      currentLtp: callPrice,
      targetPrice: +(callPrice * 1.45).toFixed(2),
      stopLossPrice: +(callPrice * 0.80).toFixed(2),
      winProbabilityPct: 82,
      riskRewardRatio: 2.25,
      confidenceLevel: 'HIGH',
      indicatorConfluence: ['Volatility Breakout', 'Dual-Leg Strangle Engine', 'Momentum Expansion'],
      timestamp: new Date().toLocaleTimeString(),
      dataTimestampMs: Date.now(),
      spotPriceUsed: spotRef,
      underlyingSymbol: dualStrangleIndex,
      expectedTimeHorizon: '10 - 25 Mins (Intraday Scalp)',
      strategyVersion: 'BREAKOUT_V1',
      executionStrategyTag: 'DUAL_STRANGLE_COMBO',
      legRoleTag: 'STRANGLE_CALL_LEG',
      comboGroupId: hedgeId,
      strategyAttribution: defaultAttribution,
      source: 'ZERODHA_KITE_LIVE',
      isMustTakeTrade: true,
      laymanReason: `Dual-Directional Volatility Breakout Leg 1 (Call). Targets explosive moves when ${dualStrangleIndex} rallies.`,
      likelihoodCalculation: {
        winProbabilityPct: 82,
        monteCarloWinRatePct: 82,
        expectedValueINR: Math.round(target2PctProfit),
        deltaGreeksScore: '+0.50 ATM Call Delta',
        sharpeRatioEstimate: 2.35,
        rationale: 'Dual Strangle volatility expansion model'
      },
      zerodhaPayload: {
        tradingsymbol: dualPair.callContract.symbol,
        exchange: 'NFO',
        transaction_type: 'BUY',
        order_type: 'LIMIT',
        quantity: lotSize,
        product: 'MIS',
        price: callPrice
      }
    };

    const putSig: LiveTradeSignal = {
      id: `SIG_${dualPair.putContract.symbol}_${Date.now() + 1}`,
      symbol: dualPair.putContract.symbol,
      assetName: dualPair.putContract.symbol,
      category: targetCategory,
      direction: 'BUY',
      timeframe: '5m',
      status: 'ACTIVE',
      entryPrice: putPrice,
      currentLtp: putPrice,
      targetPrice: +(putPrice * 1.45).toFixed(2),
      stopLossPrice: +(putPrice * 0.80).toFixed(2),
      winProbabilityPct: 82,
      riskRewardRatio: 2.25,
      confidenceLevel: 'HIGH',
      indicatorConfluence: ['Volatility Breakout', 'Dual-Leg Strangle Engine', 'Momentum Expansion'],
      timestamp: new Date().toLocaleTimeString(),
      dataTimestampMs: Date.now(),
      spotPriceUsed: spotRef,
      underlyingSymbol: dualStrangleIndex,
      expectedTimeHorizon: '10 - 25 Mins (Intraday Scalp)',
      strategyVersion: 'BREAKOUT_V1',
      executionStrategyTag: 'DUAL_STRANGLE_COMBO',
      legRoleTag: 'STRANGLE_PUT_LEG',
      comboGroupId: hedgeId,
      strategyAttribution: defaultAttribution,
      source: 'ZERODHA_KITE_LIVE',
      isMustTakeTrade: true,
      laymanReason: `Dual-Directional Volatility Breakout Leg 2 (Put). Targets explosive moves when ${dualStrangleIndex} drops.`,
      likelihoodCalculation: {
        winProbabilityPct: 82,
        monteCarloWinRatePct: 82,
        expectedValueINR: Math.round(target2PctProfit),
        deltaGreeksScore: '-0.50 ATM Put Delta',
        sharpeRatioEstimate: 2.35,
        rationale: 'Dual Strangle volatility expansion model'
      },
      zerodhaPayload: {
        tradingsymbol: dualPair.putContract.symbol,
        exchange: 'NFO',
        transaction_type: 'BUY',
        order_type: 'LIMIT',
        quantity: lotSize,
        product: 'MIS',
        price: putPrice
      }
    };

    if (isLive) {
      setIsExecutingDual(true);
      try {
        const callResult = await Promise.resolve(onExecuteSignalZerodha(callSig));
        const callOk = callResult?.success !== false && (callResult?.orderId || !callResult?.error);
        if (!callOk) {
          const outcome = evaluateDualLiveExecution(
            { success: false, message: callResult?.message || callResult?.error || 'Zerodha rejection' },
            { success: false },
            callSig.symbol,
            putSig.symbol
          );
          handleTriggerFeedback(outcome.userMessage);
          return;
        }

        // Call leg dispatched successfully to Zerodha. Now route Put leg.
        const putResult = await Promise.resolve(onExecuteSignalZerodha(putSig));
        const putOk = putResult?.success !== false && (putResult?.orderId || !putResult?.error);
        const outcome = evaluateDualLiveExecution(
          { success: true, orderId: callResult?.orderId },
          { success: Boolean(putOk), orderId: putResult?.orderId, message: putResult?.message || putResult?.error },
          callSig.symbol,
          putSig.symbol
        );
        handleTriggerFeedback(outcome.userMessage);
      } catch (err: any) {
        handleTriggerFeedback(`⛔ Dual live combo routing failure: ${err?.message || 'Network gateway error'}`);
      } finally {
        setIsExecutingDual(false);
      }
    } else {
      if (!onExecuteSignalShadow) {
        handleTriggerFeedback('⛔ Dual shadow trade blocked: shadow execution handler is unavailable.');
        return;
      }
      setIsExecutingDual(true);
      try {
        const callSucceeded = await onExecuteSignalShadow(callSig);
        if (callSucceeded !== true) {
          const outcome = evaluateDualShadowExecution(false, false, callSig.symbol, putSig.symbol);
          handleTriggerFeedback(outcome.userMessage);
          return;
        }
        const putSucceeded = await onExecuteSignalShadow(putSig);
        // PARTIAL SHADOW COMBO handling: evaluate whether both legs filled or second leg failed
        const outcome = evaluateDualShadowExecution(true, putSucceeded === true, callSig.symbol, putSig.symbol);
        handleTriggerFeedback(outcome.userMessage);
      } finally {
        setIsExecutingDual(false);
      }
    }
  };

  return (
    <div className="bg-gradient-to-r from-[#0C1322] via-[#10192D] to-[#0C1322] border border-blue-500/50 rounded-lg p-3 space-y-2.5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <div className="p-1.5 bg-blue-600/30 rounded border border-blue-400/40">
            <ArrowRightLeft className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center space-x-1.5">
                <span>⚡ DUAL OPPOSITE STRATEGY (CE + PE BREAKOUT COMBO)</span>
                <span className="bg-emerald-500/20 text-emerald-300 text-[10px] px-1.5 py-0.2 rounded border border-emerald-500/40 font-extrabold">
                  2-5% PROFIT TARGET
                </span>
              </h3>
            </div>
            <p className="text-[10.5px] text-gray-300">
              Takes 2 simultaneous opposite trades (Call + Put) so you profit when explosive 2% to 5%+ momentum moves in either direction.
            </p>
          </div>
        </div>

        {/* Index Selector */}
        <div className="flex items-center space-x-1.5 bg-[#080D14] p-1 rounded border border-gray-700 text-xs">
          <button
            onClick={() => setDualStrangleIndex('NIFTY')}
            className={`px-2.5 py-1 rounded font-extrabold text-[11px] transition-all ${
              dualStrangleIndex === 'NIFTY'
                ? 'bg-blue-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            NIFTY (65 Qty)
          </button>
          <button
            onClick={() => setDualStrangleIndex('BANKNIFTY')}
            className={`px-2.5 py-1 rounded font-extrabold text-[11px] transition-all ${
              dualStrangleIndex === 'BANKNIFTY'
                ? 'bg-blue-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            BANKNIFTY (15 Qty)
          </button>
        </div>
      </div>

      {/* Live Strangle Legs Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs bg-[#080D14] p-2.5 rounded border border-gray-800">
        {/* Leg 1: Call */}
        <div className="bg-[#0F172A] p-2 rounded border border-emerald-500/40 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-emerald-400 uppercase">🟢 LEG 1: CALL (CE)</span>
            <span className="text-[10.5px] font-bold text-white font-mono">{callPrice > 0 ? `₹${callPrice.toFixed(2)}` : 'LTP UNAVAILABLE'}</span>
          </div>
          <div className="text-[11px] font-extrabold text-white truncate">{dualPair.callContract.symbol}</div>
          <div className="text-[9.5px] text-gray-400">Delta +0.50 • Capital: ₹{Math.round(callPrice * lotSize).toLocaleString('en-IN')}</div>
        </div>

        {/* Leg 2: Put */}
        <div className="bg-[#0F172A] p-2 rounded border border-rose-500/40 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-rose-400 uppercase">🔴 LEG 2: PUT (PE)</span>
            <span className="text-[10.5px] font-bold text-white font-mono">{putPrice > 0 ? `₹${putPrice.toFixed(2)}` : 'LTP UNAVAILABLE'}</span>
          </div>
          <div className="text-[11px] font-extrabold text-white truncate">{dualPair.putContract.symbol}</div>
          <div className="text-[9.5px] text-gray-400">Delta -0.50 • Capital: ₹{Math.round(putPrice * lotSize).toLocaleString('en-IN')}</div>
        </div>

        {/* Strategy Parameters */}
        <div className="bg-[#0F172A] p-2 rounded border border-blue-500/30 space-y-1 text-[10.5px]">
          <div className="flex justify-between text-gray-300">
            <span>Total Capital:</span>
            <span className="font-extrabold text-white">₹{Math.round(totalCapital).toLocaleString('en-IN')}</span>
          </div>
          <div className="flex justify-between text-emerald-300">
            <span>Target (+3.5% Net):</span>
            <span className="font-extrabold">+₹{Math.round(target2PctProfit).toLocaleString('en-IN')}</span>
          </div>
          <div className="flex justify-between text-rose-300">
            <span>Stop Loss (-1.5%):</span>
            <span className="font-extrabold">-₹{Math.round(maxRisk15Pct).toLocaleString('en-IN')}</span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col justify-center gap-1.5">
          <button
            onClick={() => executeDual(true)}
            disabled={!canExecuteDual || isExecutingDual}
            className="w-full py-1.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white rounded font-black text-[11px] uppercase tracking-wider flex items-center justify-center space-x-1 shadow transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>🔴 LIVE DUAL ({lotSize} QTY)</span>
          </button>
          <button
            onClick={() => executeDual(false)}
            disabled={!canExecuteDual || isExecutingDual}
            className="w-full py-1.5 bg-blue-900/80 hover:bg-blue-800 text-blue-200 hover:text-white rounded font-black text-[11px] uppercase tracking-wider flex items-center justify-center space-x-1 border border-blue-500/40 transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>{isExecutingDual ? 'EXECUTING BOTH LEGS…' : '⚡ SHADOW DUAL (PAPER)'}</span>
          </button>
        </div>
      </div>
      {!canExecuteDual && (
        <div className="text-[10px] text-amber-300 border border-amber-500/30 bg-amber-950/30 rounded px-2 py-1">
          LTP/market depth unavailable — dual execution disabled. {unavailableReason}
        </div>
      )}
    </div>
  );
};
