import React, { useEffect, useMemo, useState } from 'react';
import { CandleData } from '../types';
import { getTerminalAuthHeaders } from '../utils/authSession';
import { mapAlpacaBarsToCandles } from '../utils/alpacaBars';
import {
  calculateEMASeries,
  calculateRSISeries,
  calculateVWAPSeries
} from '../utils/technicalIndicators';
import { TOP_LIQUID_EQUITIES } from '../data/contracts';
import { BarChart2, RefreshCw, Zap } from 'lucide-react';

const CORE_ETFS = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLF'];
const DEFAULT_SYMBOLS = Array.from(
  new Set([...CORE_ETFS, ...TOP_LIQUID_EQUITIES.map((e) => e.symbol)])
);

type Timeframe = '1Min' | '5Min';
type LoadState = 'LOADING' | 'READY' | 'EMPTY' | 'ERROR';

interface CandleChartProps {
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  symbols?: string[];
  /** Optional. When omitted the chart is read-only (no order action rendered). */
  onTriggerOrderForSymbol?: (symbol: string, price: number, side: 'BUY' | 'SELL') => void;
}

function formatEtTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

export const CandleChart: React.FC<CandleChartProps> = ({
  selectedSymbol,
  onSelectSymbol,
  symbols = DEFAULT_SYMBOLS,
  onTriggerOrderForSymbol
}) => {
  const [timeframe, setTimeframe] = useState<Timeframe>('5Min');
  const [candles, setCandles] = useState<CandleData[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('LOADING');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [showEma, setShowEma] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showRsi, setShowRsi] = useState(true);
  const [hoveredCandle, setHoveredCandle] = useState<CandleData | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoadState('LOADING');
    setErrorMsg(null);

    (async () => {
      try {
        const res = await fetch(
          `/api/alpaca/historical?symbol=${encodeURIComponent(selectedSymbol)}&timeframe=${timeframe}&limit=60`,
          { headers: { ...getTerminalAuthHeaders() }, signal: controller.signal }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const mapped = mapAlpacaBarsToCandles(Array.isArray(data?.candles) ? data.candles : []);
        if (cancelled) return;
        if (mapped.length === 0) {
          setCandles([]);
          setLoadState('EMPTY');
          return;
        }
        setCandles(mapped);
        setLoadState('READY');
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setCandles([]);
        setLoadState('ERROR');
        setErrorMsg(err?.message || 'Candle feed unreachable');
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedSymbol, timeframe, refreshNonce]);

  const enriched = useMemo(() => {
    if (candles.length === 0) return [] as CandleData[];
    const ema9 = calculateEMASeries(candles, 9);
    const ema21 = calculateEMASeries(candles, 21);
    const vwap = calculateVWAPSeries(candles);
    const rsi14 = calculateRSISeries(candles, 14);
    return candles.map((c, i) => ({
      ...c,
      ema9: Number.isFinite(ema9[i]) ? ema9[i] : undefined,
      ema21: Number.isFinite(ema21[i]) ? ema21[i] : undefined,
      vwap: Number.isFinite(vwap[i]) ? vwap[i] : undefined,
      rsi14: Number.isFinite(rsi14[i]) ? rsi14[i] : undefined
    }));
  }, [candles]);

  const svgWidth = 720;
  const candleChartHeight = 220;
  const rsiChartHeight = 70;
  const padding = 30;

  const allPrices = enriched.flatMap((c) => [c.high, c.low, c.ema9 || c.close, c.ema21 || c.close]);
  const minPrice = Math.min(...(allPrices.length ? allPrices : [100])) * 0.995;
  const maxPrice = Math.max(...(allPrices.length ? allPrices : [110])) * 1.005;

  const getYForPrice = (p: number) =>
    candleChartHeight -
    padding -
    ((p - minPrice) / (maxPrice - minPrice || 1)) * (candleChartHeight - padding * 2);

  const candleWidth = Math.max(6, (svgWidth - padding * 2) / (enriched.length || 1) - 4);
  const lastCandle = enriched[enriched.length - 1];

  const toggleClass = (on: boolean, color: string) =>
    on ? `${color} font-bold` : 'text-gray-500';

  return (
    <div className="bg-[#111827] border border-[#1F2937] p-5 rounded-sm flex flex-col space-y-4 font-mono text-xs text-[#D1D5DB] relative overflow-hidden">
      {/* Chart Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2937] pb-3">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-2">
            <BarChart2 className="w-4 h-4 text-[#3B82F6]" />
            <h3 className="font-bold text-white text-sm uppercase tracking-wider">
              Technical Indicator &amp; Candle Chart
            </h3>
          </div>

          <select
            value={selectedSymbol}
            onChange={(e) => onSelectSymbol(e.target.value)}
            className="bg-[#0A0B0E] border border-[#1F2937] text-white text-xs font-mono px-3 py-1 rounded focus:outline-none focus:border-[#3B82F6] cursor-pointer"
          >
            {symbols.map((sym) => (
              <option key={sym} value={sym}>
                {sym}
              </option>
            ))}
          </select>
        </div>

        {/* Controls: Timeframe & Indicators */}
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <div className="flex bg-[#0A0B0E] border border-[#1F2937] p-1 rounded font-mono">
            <button
              onClick={() => setTimeframe('1Min')}
              className={`px-2.5 py-1 rounded transition-colors ${
                timeframe === '1Min' ? 'bg-[#3B82F6] text-white font-bold' : 'text-gray-400 hover:text-white'
              }`}
            >
              1m Candles
            </button>
            <button
              onClick={() => setTimeframe('5Min')}
              className={`px-2.5 py-1 rounded transition-colors ${
                timeframe === '5Min' ? 'bg-[#3B82F6] text-white font-bold' : 'text-gray-400 hover:text-white'
              }`}
            >
              5m Candles
            </button>
          </div>

          <div className="flex items-center space-x-1.5 bg-[#0A0B0E] border border-[#1F2937] px-2 py-1 rounded">
            <button
              onClick={() => setShowEma(!showEma)}
              className={`px-1.5 py-0.5 rounded text-[9px] ${toggleClass(showEma, 'bg-[#3B82F6]/20 text-[#3B82F6] border border-[#3B82F6]/40')}`}
            >
              EMA 9/21
            </button>
            <button
              onClick={() => setShowVwap(!showVwap)}
              className={`px-1.5 py-0.5 rounded text-[9px] ${toggleClass(showVwap, 'bg-amber-400/20 text-amber-400 border border-amber-400/40')}`}
            >
              VWAP
            </button>
            <button
              onClick={() => setShowRsi(!showRsi)}
              className={`px-1.5 py-0.5 rounded text-[9px] ${toggleClass(showRsi, 'bg-purple-400/20 text-purple-400 border border-purple-400/40')}`}
            >
              RSI (14)
            </button>
          </div>

          <button
            onClick={() => setRefreshNonce((n) => n + 1)}
            title="Refresh Candles Feed"
            className="p-1.5 bg-[#0A0B0E] border border-[#1F2937] text-gray-400 hover:text-white rounded"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Hover Info Banner */}
      <div className="bg-[#0A0B0E] p-2.5 border border-[#1F2937] rounded flex flex-wrap items-center justify-between text-[11px] font-mono gap-2">
        {hoveredCandle ? (
          <div className="flex flex-wrap items-center space-x-4">
            <span className="text-gray-400">Time: <strong className="text-white">{formatEtTime(hoveredCandle.time)} ET</strong></span>
            <span>O: <strong className="text-white">{hoveredCandle.open.toFixed(2)}</strong></span>
            <span>H: <strong className="text-[#10B981]">{hoveredCandle.high.toFixed(2)}</strong></span>
            <span>L: <strong className="text-[#EF4444]">{hoveredCandle.low.toFixed(2)}</strong></span>
            <span>C: <strong className="text-white">{hoveredCandle.close.toFixed(2)}</strong></span>
            {showEma && hoveredCandle.ema9 != null && (
              <span className="text-[#3B82F6]">EMA9: {hoveredCandle.ema9}</span>
            )}
            {showEma && hoveredCandle.ema21 != null && (
              <span className="text-indigo-400">EMA21: {hoveredCandle.ema21}</span>
            )}
            {showVwap && hoveredCandle.vwap != null && (
              <span className="text-amber-400">VWAP: {hoveredCandle.vwap}</span>
            )}
            {showRsi && hoveredCandle.rsi14 != null && (
              <span className="text-purple-400">RSI: {hoveredCandle.rsi14}</span>
            )}
          </div>
        ) : (
          <div className="text-gray-500 italic">
            {loadState === 'READY'
              ? 'Hover over any candle to inspect technical indicators & price levels...'
              : loadState === 'LOADING'
              ? 'Loading live candles from Alpaca...'
              : loadState === 'EMPTY'
              ? 'No live candles returned for this symbol/timeframe (market closed or no data).'
              : `Candle feed error: ${errorMsg}`}
          </div>
        )}

        {onTriggerOrderForSymbol && lastCandle && (
          <div className="flex items-center space-x-2">
            <button
              onClick={() => onTriggerOrderForSymbol(selectedSymbol, lastCandle.close, 'BUY')}
              className="px-2.5 py-1 bg-[#10B981] hover:bg-[#059669] text-white rounded text-[10px] font-bold flex items-center space-x-1"
            >
              <Zap className="w-3 h-3" />
              <span>QUICK BUY @ {lastCandle.close.toFixed(2)}</span>
            </button>
          </div>
        )}
      </div>

      {/* SVG Candle Chart */}
      <div className="bg-[#0A0B0E] border border-[#1F2937] p-3 rounded-sm relative overflow-hidden">
        {enriched.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-gray-500 text-xs">
            {loadState === 'LOADING' ? 'Loading…' : loadState === 'EMPTY' ? 'No candles available.' : 'Feed error.'}
          </div>
        ) : (
          <svg viewBox={`0 0 ${svgWidth} ${candleChartHeight + (showRsi ? rsiChartHeight : 0)}`} className="w-full h-auto">
            <line x1="0" y1="40" x2={svgWidth} y2="40" stroke="#1F2937" strokeWidth="0.5" strokeDasharray="3 3" />
            <line x1="0" y1="100" x2={svgWidth} y2="100" stroke="#1F2937" strokeWidth="0.5" strokeDasharray="3 3" />
            <line x1="0" y1="160" x2={svgWidth} y2="160" stroke="#1F2937" strokeWidth="0.5" strokeDasharray="3 3" />

            {enriched.map((candle, idx) => {
              const x = padding + (idx / (enriched.length - 1 || 1)) * (svgWidth - padding * 2);
              const yHigh = getYForPrice(candle.high);
              const yLow = getYForPrice(candle.low);
              const yOpen = getYForPrice(candle.open);
              const yClose = getYForPrice(candle.close);
              const isGreen = candle.close >= candle.open;
              const candleTop = Math.min(yOpen, yClose);
              const candleHeight = Math.max(2, Math.abs(yClose - yOpen));

              return (
                <g
                  key={idx}
                  className="cursor-pointer group"
                  onMouseEnter={() => setHoveredCandle(candle)}
                  onMouseLeave={() => setHoveredCandle(null)}
                >
                  <line
                    x1={x}
                    y1={yHigh}
                    x2={x}
                    y2={yLow}
                    stroke={isGreen ? '#10B981' : '#EF4444'}
                    strokeWidth="1.2"
                  />
                  <rect
                    x={x - candleWidth / 2}
                    y={candleTop}
                    width={candleWidth}
                    height={candleHeight}
                    fill={isGreen ? '#10B981' : '#EF4444'}
                    rx="1"
                  />
                </g>
              );
            })}

            {showEma && (
              <polyline
                fill="none"
                stroke="#3B82F6"
                strokeWidth="1.5"
                points={enriched
                  .map((c, idx) => {
                    const x = padding + (idx / (enriched.length - 1 || 1)) * (svgWidth - padding * 2);
                    const v = c.ema9 ?? c.close;
                    return `${x},${getYForPrice(v)}`;
                  })
                  .join(' ')}
              />
            )}

            {showEma && (
              <polyline
                fill="none"
                stroke="#818CF8"
                strokeWidth="1.5"
                strokeDasharray="4 2"
                points={enriched
                  .map((c, idx) => {
                    const x = padding + (idx / (enriched.length - 1 || 1)) * (svgWidth - padding * 2);
                    const v = c.ema21 ?? c.close;
                    return `${x},${getYForPrice(v)}`;
                  })
                  .join(' ')}
              />
            )}

            {showVwap && (
              <polyline
                fill="none"
                stroke="#F59E0B"
                strokeWidth="1.8"
                points={enriched
                  .map((c, idx) => {
                    const x = padding + (idx / (enriched.length - 1 || 1)) * (svgWidth - padding * 2);
                    const v = c.vwap ?? c.close;
                    return `${x},${getYForPrice(v)}`;
                  })
                  .join(' ')}
              />
            )}

            {showRsi && (
              <g transform={`translate(0, ${candleChartHeight + 10})`}>
                <rect x="0" y="0" width={svgWidth} height={rsiChartHeight} fill="#050608" rx="2" stroke="#1F2937" strokeWidth="0.5" />
                <line x1="0" y1={rsiChartHeight * 0.3} x2={svgWidth} y2={rsiChartHeight * 0.3} stroke="#EF4444" strokeWidth="0.5" strokeDasharray="2 2" />
                <line x1="0" y1={rsiChartHeight * 0.7} x2={svgWidth} y2={rsiChartHeight * 0.7} stroke="#10B981" strokeWidth="0.5" strokeDasharray="2 2" />

                <polyline
                  fill="none"
                  stroke="#C084FC"
                  strokeWidth="1.5"
                  points={enriched
                    .map((c, idx) => {
                      const x = padding + (idx / (enriched.length - 1 || 1)) * (svgWidth - padding * 2);
                      const rsiVal = c.rsi14 ?? 50;
                      const y = rsiChartHeight - (rsiVal / 100) * rsiChartHeight;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
                <text x="10" y="15" fill="#C084FC" fontSize="9" fontWeight="bold">
                  RSI (14): {lastCandle?.rsi14 ?? '—'}
                </text>
              </g>
            )}
          </svg>
        )}
      </div>

      <div className="text-[10px] text-gray-500 font-mono">
        {loadState === 'READY'
          ? `Live Alpaca bars: ${enriched.length} × ${timeframe} (ET) · source /api/alpaca/historical`
          : loadState === 'LOADING'
          ? 'Fetching live bars…'
          : 'No live candle data — nothing is fabricated.'}
      </div>
    </div>
  );
};
