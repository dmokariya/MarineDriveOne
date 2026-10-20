import React from 'react';
import { marketBiasClasses, marketBiasGlyph, marketBiasLabel, marketBiasOf } from '../utils/marketBias.js';

/** Compact market-bias chip: CE/equity-long = BULLISH, PE/equity-short = BEARISH. */
export const MarketBiasBadge: React.FC<{
  symbol?: string;
  direction?: string;
  isOptionSell?: boolean;
  className?: string;
}> = ({ symbol, direction, isOptionSell = false, className = '' }) => {
  const bias = marketBiasOf(symbol, direction, isOptionSell);
  return (
    <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-black tracking-wide ${marketBiasClasses(bias)} ${className}`}>
      {marketBiasGlyph(bias)} {marketBiasLabel(bias)}
    </span>
  );
};
