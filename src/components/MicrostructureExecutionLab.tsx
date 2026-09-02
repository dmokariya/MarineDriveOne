import React, { useState, useEffect } from 'react';
import { 
  getMicrostructureLogs, 
  recordMicrostructureExecution,
  evaluateSmartContractSelection
} from '../utils/microstructureExecutionEngine';
import { MicrostructureExecutionLog, SmartContractSelectionVerdict } from '../types';
import { 
  Activity, 
  Layers, 
  Zap, 
  CheckCircle2, 
  AlertTriangle, 
  Clock, 
  RefreshCw, 
  Scale, 
  TrendingDown, 
  TrendingUp,
  Cpu
} from 'lucide-react';

export const MicrostructureExecutionLab: React.FC = () => {
  const [logs, setLogs] = useState<MicrostructureExecutionLog[]>([]);
  const [testUnderlying, setTestUnderlying] = useState<'NIFTY' | 'BANKNIFTY' | 'SENSEX'>('NIFTY');
  const [testSpot, setTestSpot] = useState<number>(24520);
  const [testOptionType, setTestOptionType] = useState<'CE' | 'PE'>('CE');
  const [testStrike, setTestStrike] = useState<number>(24550);
  const [testLtp, setTestLtp] = useState<number>(145.0);
  const [testBid, setTestBid] = useState<number>(144.6);
  const [testAsk, setTestAsk] = useState<number>(145.4);
  const [verdict, setVerdict] = useState<SmartContractSelectionVerdict | null>(null);

  const refreshLogs = () => {
    const currentLogs = getMicrostructureLogs();
    setLogs(currentLogs);
  };

  useEffect(() => {
    refreshLogs();
    handleEvaluateContract();
  }, []);

  const handleEvaluateContract = () => {
    const v = evaluateSmartContractSelection({
      symbol: `${testUnderlying} ${testStrike} ${testOptionType}`,
      underlyingSpot: testSpot,
      strike: testStrike,
      optionType: testOptionType,
      ltp: testLtp,
      bestBid: testBid,
      bestAsk: testAsk,
      daysToExpiry: 2
    });
    setVerdict(v);
  };

  // Aggregate Microstructure Statistics
  const completedOrders = logs.filter(l => l.orderStatus === 'COMPLETE');
  const avgSlippage = completedOrders.length > 0
    ? completedOrders.reduce((acc, l) => acc + l.slippageINR, 0) / completedOrders.length
    : 0;
  const avgLatency = completedOrders.length > 0
    ? completedOrders.reduce((acc, l) => acc + l.executionLatencyMs, 0) / completedOrders.length
    : 0;
  const totalFriction = logs.reduce((acc, l) => acc + l.totalStatutoryCostsINR, 0);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-[#0D1117] border border-[#1F2937] rounded-xl p-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-lg bg-indigo-950/80 border border-indigo-500/40 flex items-center justify-center">
            <Cpu className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              Zerodha Microstructure &amp; Contract Selection Engine
              <span className="text-[9px] bg-indigo-900/60 text-indigo-300 px-2 py-0.5 rounded border border-indigo-500/30 font-mono">
                Micro-Edge vs Gross-Edge
              </span>
            </h2>
            <p className="text-xs text-gray-400">
              Recorded execution evidence and a separate hypothetical research calculator. Calculator approval is not execution permission.
            </p>
          </div>
        </div>

        <button
          onClick={refreshLogs}
          className="p-1.5 bg-[#1F2937] hover:bg-[#374151] text-gray-300 rounded text-xs flex items-center gap-1.5 px-3"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Fills</span>
        </button>
      </div>

      {/* Aggregate Microstructure Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
          <div className="text-[10px] text-gray-400 font-bold uppercase">Avg Entry Slippage</div>
          <div className={`text-xl font-bold font-mono mt-1 ${avgSlippage <= 0.8 ? 'text-emerald-400' : 'text-amber-400'}`}>
            {avgSlippage >= 0 ? `+₹${avgSlippage.toFixed(2)}` : `-₹${Math.abs(avgSlippage).toFixed(2)}`}
          </div>
          <div className="text-[9.5px] text-gray-500 mt-0.5">Across all completed market orders</div>
        </div>

        <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
          <div className="text-[10px] text-cyan-400 font-bold uppercase">Avg Routing Latency</div>
          <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
            {Math.round(avgLatency)} ms
          </div>
          <div className="text-[9.5px] text-gray-500 mt-0.5">Kite Connect proxy roundtrip</div>
        </div>

        <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
          <div className="text-[10px] text-purple-400 font-bold uppercase">Statutory Friction Logged</div>
          <div className="text-xl font-bold font-mono text-purple-400 mt-1">
            ₹{totalFriction.toFixed(2)}
          </div>
          <div className="text-[9.5px] text-gray-500 mt-0.5">STT + GST + Stamp + Exchange</div>
        </div>

        <div className="bg-[#0A0B0E] border border-gray-800 p-3 rounded-lg">
          <div className="text-[10px] text-emerald-400 font-bold uppercase">Fill Quality Ratio</div>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
            {logs.length > 0 ? `${((completedOrders.length / logs.length) * 100).toFixed(0)}%` : 'N/A — no fills'}
          </div>
          <div className="text-[9.5px] text-gray-500 mt-0.5">{completedOrders.length} filled / {logs.length} logged</div>
        </div>
      </div>

      {/* Interactive Smart Contract Selection Evaluator */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] rounded-xl p-4 space-y-3">
        <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
          <Scale className="w-4 h-4 text-indigo-400" />
          Research-only hypothetical contract calculator
        </h3>
        <p className="text-xs text-slate-400">
          Evaluates if a candidate contract provides sufficient delta responsiveness without suffering high spread or theta decay traps.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
          <div>
            <label className="text-[10px] text-gray-400 font-semibold block mb-1">Underlying</label>
            <select
              value={testUnderlying}
              onChange={(e) => {
                const u = e.target.value as any;
                setTestUnderlying(u);
                if (u === 'BANKNIFTY') { setTestSpot(52200); setTestStrike(52200); setTestLtp(280); }
                else if (u === 'SENSEX') { setTestSpot(80500); setTestStrike(80500); setTestLtp(320); }
                else { setTestSpot(24520); setTestStrike(24550); setTestLtp(145); }
              }}
              className="w-full bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
            >
              <option value="NIFTY">NIFTY</option>
              <option value="BANKNIFTY">BANKNIFTY</option>
              <option value="SENSEX">SENSEX</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] text-gray-400 font-semibold block mb-1">Spot Price</label>
            <input
              type="number"
              value={testSpot}
              onChange={(e) => setTestSpot(+e.target.value)}
              className="w-full bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
            />
          </div>

          <div>
            <label className="text-[10px] text-gray-400 font-semibold block mb-1">Strike &amp; Type</label>
            <div className="flex gap-1">
              <input
                type="number"
                value={testStrike}
                onChange={(e) => setTestStrike(+e.target.value)}
                className="w-full bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
              />
              <select
                value={testOptionType}
                onChange={(e) => setTestOptionType(e.target.value as any)}
                className="bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
              >
                <option value="CE">CE</option>
                <option value="PE">PE</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-[10px] text-gray-400 font-semibold block mb-1">Option LTP (₹)</label>
            <input
              type="number"
              value={testLtp}
              onChange={(e) => {
                const l = +e.target.value;
                setTestLtp(l);
                setTestBid(+(l * 0.995).toFixed(2));
                setTestAsk(+(l * 1.005).toFixed(2));
              }}
              className="w-full bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
            />
          </div>

          <div>
            <label className="text-[10px] text-gray-400 font-semibold block mb-1">Bid / Ask (₹)</label>
            <div className="flex gap-1">
              <input
                type="number"
                value={testBid}
                onChange={(e) => setTestBid(+e.target.value)}
                className="w-1/2 bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
              />
              <input
                type="number"
                value={testAsk}
                onChange={(e) => setTestAsk(+e.target.value)}
                className="w-1/2 bg-[#161B22] border border-gray-700 rounded p-1.5 text-white font-mono"
              />
            </div>
          </div>

          <div className="flex items-end">
            <button
              onClick={handleEvaluateContract}
              className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold p-1.5 rounded transition shadow"
            >
              Evaluate Strike
            </button>
          </div>
        </div>

        {verdict && (
          <div className={`p-3 rounded-lg border flex items-center justify-between flex-wrap gap-2 ${
            verdict.verdict === 'APPROVED_FOR_EXECUTION'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
          }`}>
            <div className="flex items-center gap-2 text-xs">
              {verdict.verdict === 'APPROVED_FOR_EXECUTION' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <div>
                <span className="font-bold uppercase tracking-wider">HYPOTHETICAL: {verdict.verdict === 'APPROVED_FOR_EXECUTION' ? 'PASSES CALCULATOR RULES — NOT TRADE APPROVAL' : verdict.verdict.replace(/_/g, ' ')}</span>
                <p className="text-[11px] opacity-90">{verdict.rationale}</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono">
              <span>Delta: <strong className="text-white">{verdict.delta}</strong></span>
              <span>Spread: <strong className="text-white">{verdict.spreadPct}%</strong></span>
              <span>Theta Risk: <strong className="text-white">{verdict.thetaDecayRiskPct}%/day</strong></span>
              <span className="px-2 py-0.5 rounded bg-black/40 border border-white/10 font-bold">
                Score: {verdict.selectionScore}/100
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Microstructure Fill Logs Table */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] rounded-xl overflow-hidden shadow-lg">
        <div className="p-3 bg-[#111827] border-b border-gray-800 text-xs font-bold text-gray-300 uppercase">
          Microstructure Execution &amp; Fill Slippage Log
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#111827]/70 text-gray-400 text-[10px] uppercase border-b border-gray-800">
                <th className="p-2.5">Time</th>
                <th className="p-2.5">Symbol</th>
                <th className="p-2.5">Signal Price</th>
                <th className="p-2.5">Bid / Ask</th>
                <th className="p-2.5">Requested vs Fill</th>
                <th className="p-2.5">Slippage</th>
                <th className="p-2.5">Latency</th>
                <th className="p-2.5">Friction Costs</th>
                <th className="p-2.5">Achievable Net $R$</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60 font-mono">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400 font-sans">
                    <Activity className="w-6 h-6 mx-auto mb-2 text-slate-600 animate-pulse" />
                    <p className="font-semibold text-slate-300">No Microstructure Execution Records Logged Yet</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Live broker execution timestamps, latency, order fills, and statutory friction will automatically be recorded here upon order execution.
                    </p>
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-900/40">
                    <td className="p-2.5 text-gray-400 text-[10px]">{log.timestampStr}</td>
                    <td className="p-2.5">
                      <div className="font-bold text-white">{log.symbol}</div>
                      <div className="text-[8.5px] text-cyan-400 font-sans">{log.strategyVersion}</div>
                    </td>
                    <td className="p-2.5 text-gray-300">₹{log.signalPrice.toFixed(2)}</td>
                    <td className="p-2.5 text-gray-400 text-[10px]">
                      ₹{log.bestBid.toFixed(1)} / ₹{log.bestAsk.toFixed(1)}
                      <div className="text-[8.5px] text-gray-500 font-sans">Spread: {log.bidAskSpreadPct}%</div>
                    </td>
                    <td className="p-2.5">
                      <div className="text-gray-300">₹{log.requestedPrice.toFixed(2)} &rarr; ₹{log.actualFillPrice.toFixed(2)}</div>
                      <div className="text-[8.5px] text-gray-500 font-sans">{log.orderStatus}</div>
                    </td>
                    <td className={`p-2.5 font-bold ${log.slippageINR <= 0.5 ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {log.slippageINR >= 0 ? `+₹${log.slippageINR.toFixed(2)}` : `-₹${Math.abs(log.slippageINR).toFixed(2)}`}
                    </td>
                    <td className="p-2.5 text-cyan-400">{log.executionLatencyMs} ms</td>
                    <td className="p-2.5 text-purple-400">₹{log.totalStatutoryCostsINR.toFixed(2)}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        log.netAchievableExpectancyR > 0.8 
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40' 
                          : 'bg-amber-950 text-amber-300 border border-amber-500/40'
                      }`}>
                        +{log.netAchievableExpectancyR}R
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
