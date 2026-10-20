// src/utils/marketBias.ts
// Display-only market bias of a trade. For options the CONTRACT side is what
// matters (a long put is a bearish bet even though the order is a BUY), so raw
// BUY/SELL must never be rendered as "bullish/bearish" by itself.
import { optionStyleOfSymbol } from './occOptionParser.js';

export type MarketBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export function marketBiasOf(symbol?: string, direction?: string, isOptionSell = false): MarketBias {
  const style = optionStyleOfSymbol(symbol);
  if (style === 'CALL') return isOptionSell ? 'BEARISH' : 'BULLISH';
  if (style === 'PUT') return isOptionSell ? 'BULLISH' : 'BEARISH';
  const d = String(direction || '').toUpperCase();
  if (d === 'BUY' || d === 'LONG') return 'BULLISH';
  if (d === 'SELL' || d === 'SHORT') return 'BEARISH';
  return 'NEUTRAL';
}

export function marketBiasLabel(bias: MarketBias): string {
  return bias === 'BULLISH' ? 'BULLISH' : bias === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
}

export function marketBiasClasses(bias: MarketBias): string {
  return bias === 'BULLISH'
    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
    : bias === 'BEARISH'
      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
      : 'bg-slate-700/40 text-slate-300 border border-slate-600/50';
}

export function marketBiasGlyph(bias: MarketBias): string {
  return bias === 'BULLISH' ? '▲' : bias === 'BEARISH' ? '▼' : '•';
}
