import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Compass, GitCompare, Sparkles, RefreshCw } from 'lucide-react';
import { getTerminalAuthHeaders } from '../../utils/authSession';
import { mapAlpacaBarsToCandles } from '../../utils/alpacaBars';
import { CandleData, TimeOfDayBucket } from '../../types';
import {
  calculateADX,
  evaluateAtrProfile,
  evaluateVwapProfile,
  evaluateRvolProfile,
  evaluateMultiTimeframeTrend,
  evaluateSupportResistanceStructure,
  evaluateMarketBreadth
} from '../../utils/edgeEngine';
import { calculateTrendPersistence, detectFailedBreakoutTrap } from '../../utils/regimeRouter';
import { buildRegimeSnapshot } from '../../utils/regimeSnapshot';
import { classifySnapshotRegime } from '../../utils/marketRegimeClassifier';
import { runWalkForwardValidation } from '../../utils/walkForwardEngine';
import { matchHistoricalSetups, getRealizedEvidenceLogs } from '../../utils/historicalMatcher';
import { TOP_LIQUID_EQUITIES } from '../../data/contracts';

const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
const SYMBOLS = Array.from(new Set([...CORE_ETFS, ...TOP_LIQUID_EQUITIES.map((e) => e.symbol)]));
// walkForwardEngine falls back to generateDemoCandles below 60 bars; the edge
// profiles emit fabricated defaults below their warm-up. Require a real,
// sufficient sample so no synthetic value ever reaches this research surface.
const MIN_REAL_CANDLES = 60;

interface EdgeResearchSectionProps {
  quotes: Record<string, any>;
}

type LoadState = 'LOADING' | 'READY' | 'INSUFFICIENT' | 'ERROR';

export const EdgeResearchSection: React.FC<EdgeResearchSectionProps> = ({ quotes }) => {
  const [symbol, setSymbol] = useState('SPY');
  const [candles, setCandles] = useState<CandleData[]>([]);
  const [state, setState] = useState<LoadState>('LOADING');
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState('LOADING');
    setError(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/alpaca/historical?symbol=${encodeURIComponent(symbol)}&timeframe=5Min&limit=120`,
          { headers: { ...getTerminalAuthHeaders() }, signal: controller.signal }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const mapped = mapAlpacaBarsToCandles(Array.isArray(data?.candles) ? data.candles : []);
        if (cancelled) return;
        if (mapped.length < MIN_REAL_CANDLES) {
          setCandles([]);
          setState('INSUFFICIENT');
          return;
        }
        setCandles(mapped);
        setState('READY');
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setCandles([]);
        setState('ERROR');
        setError(err?.message || 'candle feed unreachable');
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [symbol, nonce]);

  const research = useMemo(() => {
    if (state !== 'READY' || candles.length < MIN_REAL_CANDLES) return null;
    const spot = candles[candles.length - 1].close;
    const adx = calculateADX(candles);
    const atr = evaluateAtrProfile(candles);
    const vwap = evaluateVwapProfile(candles);
    const rvol = evaluateRvolProfile(candles);
    const mtf = evaluateMultiTimeframeTrend(candles, spot);
    const persistence = calculateTrendPersistence(candles);
    const structure = evaluateSupportResistanceStructure(candles, spot);
    const trap = detectFailedBreakoutTrap(candles, structure, vwap);
    const breadth = evaluateMarketBreadth({}, quotes || {});
    const snapshot = buildRegimeSnapshot(candles, spot, adx, atr, vwap, persistence, trap, symbol);
    const classification = classifySnapshotRegime(snapshot);
    const walkForward = runWalkForwardValidation('EMA_VWAP_PULLBACK_TREND', symbol, '5m', candles);
    const timeBucket: TimeOfDayBucket = 'MORNING_TREND';
    const historical = matchHistoricalSetups(
      {
        mtfScore: mtf.alignmentScore,
        vwapSlope: vwap.slopeBpsPerBar,
        adx: adx.adx,
        rvol: rvol.rvol,
        breadthScore: breadth.breadthScore,
        pcr: 0,
        timeOfDayBucket: timeBucket,
        dte: 3.5
      },
      symbol,
      30
    );
    const realizedLogs = getRealizedEvidenceLogs();
    return { spot, adx, atr, vwap, rvol, persistence, trap, breadth, snapshot, classification, walkForward, historical, realizedLogs };
  }, [state, candles, quotes, symbol]);

  const card = 'bg-[#111827] border border-[#1F2937] rounded-sm p-4 space-y-2';
  const sectionTitle = 'text-[11px] font-black uppercase tracking-widest text-slate-300 flex items-center gap-2';
  const kv = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-3 text-[10px]">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-200 font-bold text-right">{value}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className={sectionTitle}>
          <Compass className="w-4 h-4 text-teal-400" />
          <span>Edge / Regime / Walk-Forward Research</span>
          <span className="text-[9px] px-2 py-0.5 rounded bg-teal-500/20 text-teal-300 border border-teal-500/30">
            RESEARCH ONLY · mayAlterTrading:false
          </span>
        </div>
        <select
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="ml-auto bg-[#0A0B0E] border border-[#1F2937] text-white text-[11px] px-2 py-1 rounded"
        >
          {SYMBOLS.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="p-1.5 bg-[#0A0B0E] border border-[#1F2937] text-slate-400 hover:text-white rounded"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${state === 'LOADING' ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {state !== 'READY' || !research ? (
        <div className={card}>
          <div className="text-[11px] text-slate-400">
            {state === 'LOADING'
              ? 'Loading real 5m bars…'
              : state === 'INSUFFICIENT'
              ? `Insufficient real candles (< ${MIN_REAL_CANDLES}) — no research is computed from synthetic data.`
              : `Candle feed error: ${error}`}
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className={card}>
            <div className={sectionTitle}><Activity className="w-4 h-4 text-teal-400" /><span>Regime Snapshot</span></div>
            {kv('6-Way Regime', research.classification.regime6Way)}
            {kv('Directional', research.snapshot.directionalRegime)}
            {kv('Volatility', research.snapshot.volatilityRegime)}
            {kv('Confidence', research.snapshot.confidence)}
            {kv('Data Freshness', research.snapshot.dataFreshness)}
            {kv('ADX', `${research.adx.adx.toFixed(1)} (${research.adx.trendStrength})`)}
            {kv('ATR %', `${research.atr.atrPct.toFixed(2)}%`)}
            {kv('VWAP', `$${research.vwap.vwapValue.toFixed(2)} (${research.vwap.priceLocation})`)}
            {kv('RVOL', research.rvol.rvol.toFixed(2))}
            {kv('Persistence', research.persistence.persistenceRegime)}
            {kv('Trap', research.trap.trapDetected ? `${research.trap.trapType} (${research.trap.trapSeverity})` : 'NONE')}
            {kv('Breadth', research.breadth.measured ? `${research.breadth.overallBreadthBias} (${research.breadth.breadthScore})` : 'UNMEASURED')}
            <div className="text-[10px] text-slate-500 pt-1 border-t border-[#1F2937]">{research.classification.reason}</div>
          </div>

          <div className={card}>
            <div className={sectionTitle}><GitCompare className="w-4 h-4 text-emerald-400" /><span>Walk-Forward Robustness</span></div>
            {kv('In-Sample', research.walkForward.inSample.totalTrades ?? '—')}
            {kv('Out-of-Sample', research.walkForward.outOfSample.totalTrades ?? '—')}
            {kv('Walk-Forward', research.walkForward.walkForward.totalTrades ?? '—')}
            {kv('WFE %', research.walkForward.walkForwardEfficiencyPct?.toFixed(1) ?? '—')}
            {kv('Param Stability', research.walkForward.parameterStabilityScore?.toFixed(0) ?? '—')}
            {kv('OOS Degradation %', research.walkForward.outOfSampleDegradationPct?.toFixed(1) ?? '—')}
            {kv('Overfit Warning', research.walkForward.isOverfitWarning ? 'YES' : 'NO')}
            <div className="text-[10px] text-slate-500 pt-1 border-t border-[#1F2937]">
              {research.walkForward.provenance?.totalCandleBars ?? candles.length} real bars · hash {String(research.walkForward.provenance?.immutableHash || '').slice(0, 12)}
            </div>
          </div>

          <div className={card}>
            <div className={sectionTitle}><Sparkles className="w-4 h-4 text-violet-400" /><span>Historical Pattern Matcher</span></div>
            {kv('Sample Size (N)', research.historical.sampleSize)}
            {kv('Significant (N≥10)', research.historical.isStatisticallySignificant ? 'YES' : 'NO')}
            {kv('Win Rate', research.historical.historicalWinRatePct != null ? `${research.historical.historicalWinRatePct}%` : 'NOT SHOWN (N<10)')}
            {kv('Expectancy (R)', research.historical.expectancyInR?.toFixed(2) ?? '—')}
            <div className="text-[10px] text-slate-500 pt-1 border-t border-[#1F2937]">{research.historical.probabilityStatusMessage}</div>
          </div>

          <div className={card}>
            <div className={sectionTitle}><Activity className="w-4 h-4 text-amber-400" /><span>Realized Evidence Logs</span></div>
            {research.realizedLogs.length === 0 ? (
              <div className="text-[10px] text-slate-500">No realized evidence logs recorded yet.</div>
            ) : (
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {research.realizedLogs.slice(0, 15).map((log: any, i: number) => (
                  <div key={i} className="text-[10px] text-slate-300 bg-[#0A0B0E] border border-[#1F2937] rounded px-2 py-1">
                    {log.symbol || log.id || 'log'} · {log.outcome || log.result || log.reason || ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
