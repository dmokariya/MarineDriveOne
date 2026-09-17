// src/swingLab/discovery.ts
// SWING LAB — cheap broad-universe discovery pre-filter. RESEARCH ONLY.
//
// Uses snapshot-derived metrics (price, dollar volume, spread, day move, range, gap)
// to shortlist "unusual" US equities BEFORE any expensive daily-bar analysis. This is
// a nomination stage: surviving a gate is NOT a trade and NOT a prediction.
//
// Fail-closed: missing price/volume/spread inputs reject rather than pass.

import { SWING_DISCOVERY } from './config.js';
import type {
  SwingDiscoveryCandidate,
  SwingDiscoveryMetrics,
  SwingDiscoverySource
} from './types.js';

/** Minimal shape of a `/api/alpaca/quotes` equity quote consumed by discovery. */
export interface DiscoveryQuote {
  symbol?: string;
  lastPrice?: number | null;
  /** Server maps the previous daily close here. */
  close?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
  bid?: number | null;
  ask?: number | null;
  changePercent?: number | null;
  feed?: string;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const round = (v: number, d = 4): number => +v.toFixed(d);

function pos(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function finite(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Derive the cheap discovery metrics for one symbol. Never invents missing values. */
export function parseDiscoveryMetrics(symbol: string, q: DiscoveryQuote): SwingDiscoveryMetrics {
  const price = pos(q.lastPrice);
  const prevClose = pos(q.close) ?? pos(q.open) ?? null;
  const open = pos(q.open);
  const high = pos(q.high);
  const low = pos(q.low);
  const volume = pos(q.volume);
  const bid = pos(q.bid);
  const ask = pos(q.ask);

  const changePct = price !== null && prevClose !== null
    ? round(((price - prevClose) / prevClose) * 100, 4)
    : finite(q.changePercent);
  const gapPct = open !== null && prevClose !== null ? round(((open - prevClose) / prevClose) * 100, 4) : null;
  const rangePct = high !== null && low !== null && prevClose !== null ? round(((high - low) / prevClose) * 100, 4) : null;
  const dollarVolume = price !== null && volume !== null ? Math.round(price * volume) : null;
  const spreadPct = bid !== null && ask !== null && ask >= bid
    ? round(((ask - bid) / ((ask + bid) / 2)) * 100, 4)
    : null;

  return {
    symbol: String(symbol).toUpperCase(),
    price,
    prevClose,
    changePct,
    gapPct,
    rangePct,
    dollarVolume,
    spreadPct,
    feed: String(q.feed || 'UNKNOWN')
  };
}

/** Executability / liquidity gate. Missing inputs reject (fail closed). */
export function evaluateDiscoveryGate(m: SwingDiscoveryMetrics): { eligible: boolean; rejectReasons: string[] } {
  const rejectReasons: string[] = [];
  if (m.price === null || m.price < SWING_DISCOVERY.minPrice) rejectReasons.push('PRICE_TOO_LOW');
  if (m.dollarVolume === null || m.dollarVolume < SWING_DISCOVERY.minDollarVolume) rejectReasons.push('ILLIQUID');
  if (m.spreadPct === null) rejectReasons.push('SPREAD_UNAVAILABLE');
  else if (m.spreadPct > SWING_DISCOVERY.maxSpreadPct) rejectReasons.push('SPREAD_TOO_WIDE');
  return { eligible: rejectReasons.length === 0, rejectReasons };
}

/**
 * Score how "unusual" a symbol's day is. This is a discovery score only — it says
 * nothing about direction quality and is never presented as a probability.
 */
export function scoreDiscoveryMetrics(m: SwingDiscoveryMetrics): { score: number; reasons: string[] } {
  const activity = clamp01(Math.abs(m.changePct ?? 0) / 8);
  const range = clamp01((m.rangePct ?? 0) / 8);
  const gap = clamp01(Math.abs(m.gapPct ?? 0) / 5);
  const liquidity = clamp01(Math.log10(Math.max(m.dollarVolume ?? 0, 1) / 1e6) / 3);
  const score = +((activity * 0.35 + range * 0.25 + gap * 0.2 + liquidity * 0.2) * 100).toFixed(2);

  const reasons: string[] = [];
  if (m.changePct !== null && Math.abs(m.changePct) >= 3) reasons.push(`Price move ${m.changePct.toFixed(1)}%`);
  if (m.rangePct !== null && m.rangePct >= 4) reasons.push(`Range expansion ${m.rangePct.toFixed(1)}%`);
  if (m.gapPct !== null && Math.abs(m.gapPct) >= 2) reasons.push(`Gap ${m.gapPct.toFixed(1)}%`);
  if (m.dollarVolume !== null && m.dollarVolume >= 1e8) reasons.push(`Dollar volume $${(m.dollarVolume / 1e6).toFixed(0)}M`);
  return { score, reasons };
}

/**
 * Build the ordered discovery source map. Preserves first-seen order, dedupes
 * symbols, and caps the total distinct symbols to keep snapshot cost bounded.
 */
export function buildDiscoverySourceMap(
  entries: ReadonlyArray<{ symbols: readonly string[]; source: SwingDiscoverySource }>,
  cap: number = SWING_DISCOVERY.maxDiscoverySymbols
): Map<string, SwingDiscoverySource[]> {
  const map = new Map<string, SwingDiscoverySource[]>();
  for (const { symbols, source } of entries) {
    for (const raw of symbols) {
      const symbol = String(raw || '').trim().toUpperCase();
      if (!symbol || !/^[A-Z0-9.\-]{1,10}$/.test(symbol)) continue;
      const existing = map.get(symbol);
      if (existing) {
        if (!existing.includes(source)) existing.push(source);
        continue;
      }
      if (map.size >= cap) continue;
      map.set(symbol, [source]);
    }
  }
  return map;
}

/** Score every discovered symbol and rank eligible names first, strongest first. */
export function buildDiscoveryCandidates(
  quotes: readonly DiscoveryQuote[],
  sourcesBySymbol: ReadonlyMap<string, SwingDiscoverySource[]>
): SwingDiscoveryCandidate[] {
  const out: SwingDiscoveryCandidate[] = [];
  for (const q of quotes) {
    const symbol = String(q.symbol || '').trim().toUpperCase();
    if (!symbol) continue;
    const metrics = parseDiscoveryMetrics(symbol, q);
    const gate = evaluateDiscoveryGate(metrics);
    const { score, reasons } = scoreDiscoveryMetrics(metrics);
    out.push({
      symbol,
      sources: sourcesBySymbol.get(symbol) ?? [],
      metrics,
      score,
      reasons,
      eligible: gate.eligible,
      rejectReasons: gate.rejectReasons
    });
  }
  return out.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return b.score - a.score || a.symbol.localeCompare(b.symbol);
  });
}

/** Eligible symbols carried into deep analysis, strongest first, bounded. */
export function selectDiscoveryShortlist(
  candidates: readonly SwingDiscoveryCandidate[],
  max: number = SWING_DISCOVERY.maxShortlist
): SwingDiscoveryCandidate[] {
  return candidates.filter((c) => c.eligible).slice(0, max);
}
