import React, { useState, useMemo } from 'react';
import { ActivePosition, LiveTradeSignal } from '../types.js';
import { TrendingUp, TrendingDown, Clock, ShieldCheck, Activity, Layers, ArrowUpRight, ArrowDownRight } from 'lucide-react';

interface ContractSparklineProps {
  symbol: string;
  candles?: Array<{ open: number; high: number; low: number; close: number; time?: string; timestamp?: number; volume?: number }>;
  currentLtp?: number;
  positions?: ActivePosition[];
  orderHistory?: any[];
  liveSignals?: LiveTradeSignal[];
  width?: number;
  height?: number;
  showTooltip?: boolean;
}

// PERF-003: a stable default. `candles = []` created a brand-new array on every
// render, so the `pricePoints` useMemo below could never hold a cache hit.
const EMPTY_CANDLES: NonNullable<ContractSparklineProps['candles']> = [];
const EMPTY_POSITIONS: NonNullable<ContractSparklineProps['positions']> = [];
const EMPTY_ORDERS: NonNullable<ContractSparklineProps['orderHistory']> = [];
const EMPTY_SIGNALS: NonNullable<ContractSparklineProps['liveSignals']> = [];

const ContractSparklineBase: React.FC<ContractSparklineProps> = ({
  symbol,
  candles = EMPTY_CANDLES,
  currentLtp = 0,
  positions = EMPTY_POSITIONS,
  orderHistory = EMPTY_ORDERS,
  liveSignals = EMPTY_SIGNALS,
  width = 110,
  height = 36,
  showTooltip = true
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // Derive mini-candle / price point array
  const pricePoints = useMemo(() => {
    if (candles && candles.length >= 3) {
      return candles.slice(-15).map((c) => ({
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        time: c.time || ''
      }));
    }
    // Fallback pseudo-history around LTP if candles are not yet loaded
    if (currentLtp > 0) {
      const base = currentLtp;
      const pts = [];
      for (let i = 8; i >= 0; i--) {
        // Deterministic pseudo-history: a random jitter made the sparkline redraw a
        // different shape on every render (and on every StrictMode double-render).
        const jitter = (Math.sin(i * 1.5) * 0.004 + Math.sin(i * 2.7) * 0.0015) * base;
        const close = Math.max(0.05, +(base - jitter).toFixed(2));
        const high = +(close * 1.002).toFixed(2);
        const low = +(close * 0.998).toFixed(2);
        pts.push({ open: close, high, low, close, time: `${i}m ago` });
      }
      pts.push({ open: base, high: base * 1.001, low: base * 0.999, close: base, time: 'Now' });
      return pts;
    }
    return [];
  }, [candles, currentLtp]);

  // Find autotrader/execution events for this symbol
  const tradeEvents = useMemo(() => {
    const symUpper = symbol.toUpperCase();
    const activePos = positions.filter((p) => p.symbol.toUpperCase() === symUpper);
    const relatedOrders = (orderHistory || []).filter(
      (o) => (o.symbol || o.tradingsymbol || '').toUpperCase() === symUpper
        && !(o.mode === 'LIVE' && o.ownership !== 'MD')
    );
    const signal = liveSignals.find((s) => s.symbol.toUpperCase() === symUpper);

    return {
      hasActivePosition: activePos.length > 0,
      activePosition: activePos[0],
      entryPrice: activePos[0]?.entryPrice || relatedOrders.find((o) => o.status === 'FILLED')?.fillPrice,
      exitPrice: activePos[0]?.currentPrice,
      isAutoTrader: activePos[0]?.origin === 'AUTO' || relatedOrders.some((o) => o.origin === 'AUTO'),
      signalVerdict: signal?.executionVerdict,
      score: signal?.goldenGateScore,
      targetPrice: signal?.targetPrice,
      stopLossPrice: signal?.stopLossPrice
    };
  }, [symbol, positions, orderHistory, liveSignals]);

  if (pricePoints.length < 2) {
    return (
      <div
        className="flex items-center justify-center text-[9px] text-gray-500 font-mono italic"
        style={{ width: `${width}px`, height: `${height}px` }}
      >
        <span className="opacity-60">no tick data</span>
      </div>
    );
  }

  const closes = pricePoints.map((p) => p.close);
  const minPrice = Math.min(...closes);
  const maxPrice = Math.max(...closes);
  const priceRange = maxPrice - minPrice || 1;

  const isUp = closes[closes.length - 1] >= closes[0];
  const strokeColor = isUp ? '#10B981' : '#F43F5E';
  const fillColor = isUp ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)';

  const paddingX = 4;
  const paddingY = 4;
  const usableWidth = width - paddingX * 2;
  const usableHeight = height - paddingY * 2;

  const points = pricePoints.map((p, idx) => {
    const x = paddingX + (idx / (pricePoints.length - 1)) * usableWidth;
    const y = paddingY + usableHeight - ((p.close - minPrice) / priceRange) * usableHeight;
    return { x, y, ...p };
  });

  const pathD = points.reduce((acc, pt, idx) => {
    return `${acc} ${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }, '');

  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`;

  const hoveredPoint = hoverIndex !== null && points[hoverIndex] ? points[hoverIndex] : points[points.length - 1];

  return (
    <div
      className="relative inline-block select-none"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false);
        setHoverIndex(null);
      }}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const index = Math.round(((mouseX - paddingX) / usableWidth) * (pricePoints.length - 1));
        const clamped = Math.max(0, Math.min(pricePoints.length - 1, index));
        setHoverIndex(clamped);
      }}
      style={{ width: `${width}px`, height: `${height}px` }}
    >
      <svg
        width={width}
        height={height}
        className="overflow-visible cursor-crosshair"
      >
        <defs>
          <linearGradient id={`grad-${symbol}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.3} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
          </linearGradient>
        </defs>

        {/* Area fill */}
        <path d={areaD} fill={`url(#grad-${symbol})`} />

        {/* Sparkline stroke */}
        <path
          d={pathD}
          fill="none"
          stroke={strokeColor}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* AutoTrader Entry Marker on Sparkline */}
        {tradeEvents.entryPrice && (
          <g>
            {(() => {
              const entryY = Math.max(
                paddingY,
                Math.min(
                  height - paddingY,
                  paddingY + usableHeight - ((tradeEvents.entryPrice - minPrice) / priceRange) * usableHeight
                )
              );
              return (
                <>
                  <circle
                    cx={paddingX + usableWidth * 0.3}
                    cy={entryY}
                    r={3}
                    className="fill-amber-400 stroke-amber-950 stroke-[1.5px] animate-pulse"
                  />
                  <line
                    x1={paddingX}
                    y1={entryY}
                    x2={width - paddingX}
                    y2={entryY}
                    stroke="#F59E0B"
                    strokeWidth={0.75}
                    strokeDasharray="2 2"
                    opacity={0.6}
                  />
                </>
              );
            })()}
          </g>
        )}

        {/* Target and SL levels if present */}
        {tradeEvents.targetPrice && (
          <line
            x1={paddingX}
            y1={Math.max(
              paddingY,
              Math.min(
                height - paddingY,
                paddingY + usableHeight - ((tradeEvents.targetPrice - minPrice) / priceRange) * usableHeight
              )
            )}
            x2={width - paddingX}
            y2={Math.max(
              paddingY,
              Math.min(
                height - paddingY,
                paddingY + usableHeight - ((tradeEvents.targetPrice - minPrice) / priceRange) * usableHeight
              )
            )}
            stroke="#10B981"
            strokeWidth={0.75}
            strokeDasharray="1 2"
            opacity={0.5}
          />
        )}

        {/* Last / Hover dot */}
        {hoveredPoint && (
          <circle
            cx={hoveredPoint.x}
            cy={hoveredPoint.y}
            r={isHovered ? 3.5 : 2}
            fill={strokeColor}
            className="transition-all duration-75"
          />
        )}
      </svg>

      {/* AutoTrader Badge */}
      {tradeEvents.hasActivePosition && (
        <div className="absolute -top-1 -right-1 z-10 flex items-center space-x-0.5 bg-blue-600 text-white text-[7.5px] font-black px-1 py-0.2 rounded-full border border-blue-400 shadow-sm animate-pulse">
          <span>{tradeEvents.isAutoTrader ? 'AUTO' : 'POS'}</span>
        </div>
      )}

      {/* Hover Tooltip Overlay with Live Prices and AutoTrader Status */}
      {showTooltip && isHovered && hoveredPoint && (
        <div className="absolute left-1/2 -top-16 -translate-x-1/2 bg-[#0F172A] border border-gray-700/80 rounded-md px-2 py-1 shadow-2xl z-50 pointer-events-none min-w-[120px] backdrop-blur-md">
          <div className="flex items-center justify-between gap-1 text-[9px] font-mono">
            <span className="text-gray-400">{hoveredPoint.time || 'Quote'}</span>
            <span className={`font-bold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
              ${hoveredPoint.close.toFixed(2)}
            </span>
          </div>

          {tradeEvents.entryPrice && (
            <div className="flex items-center justify-between gap-1 text-[8.5px] font-mono border-t border-gray-800 pt-0.5 mt-0.5">
              <span className="text-amber-300 font-semibold">
                {tradeEvents.isAutoTrader ? '🤖 Auto Entry:' : 'Entry:'}
              </span>
              <span className="text-gray-200">${tradeEvents.entryPrice.toFixed(2)}</span>
            </div>
          )}

          {tradeEvents.score !== undefined && (
            <div className="flex items-center justify-between gap-1 text-[8px] font-mono text-gray-400">
              <span>Score:</span>
              <span className="text-cyan-300 font-bold">{tradeEvents.score}/100</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// PERF-003: pure presentational leaf — memoize so quote churn elsewhere in the
// tree does not force it to recompute its sparkline geometry and markers.
export const ContractSparkline = React.memo(ContractSparklineBase);
