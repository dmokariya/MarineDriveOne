// src/hooks/useSwingLab.ts
// SWING LAB — RESEARCH ONLY orchestration.
// Runs the daily selection (freeze once per trading day) and forward tracking
// (append observations + freeze horizon outcomes). It NEVER places orders, creates
// positions, or touches the trading engine/journal.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getTerminalAuthHeaders } from '../utils/authSession.js';
import { etDateKey } from '../utils/etClock.js';
import { lookupLiveQuote } from '../utils/quoteLookup.js';
import { hydrateSwingPredictionsFromFirestore } from '../services/firestoreDurableStore.js';
import { SWING_LOOKBACK_DAYS, SWING_MODEL_VERSION, SWING_UNIVERSE, SWING_HORIZONS, SWING_DISCOVERY, SWING_LIMITS } from '../swingLab/config.js';
import { isSwingTradingDay } from '../swingLab/calendar.js';
import { computeSwingFeatures, parseAlpacaDailyBars } from '../swingLab/scanner.js';
import {
  buildDiscoveryCandidates,
  buildDiscoverySourceMap,
  selectDiscoveryShortlist,
  type DiscoveryQuote
} from '../swingLab/discovery.js';
import { rankSwingCandidates, selectDailySwingPredictions, universeMedianReturn20d } from '../swingLab/ranker.js';
import { freezeSwingPrediction } from '../swingLab/prediction.js';
import {
  appendSwingObservation,
  appendSwingOutcome,
  freezeSwingPredictionRecord,
  getSwingPredictionRecord,
  getSwingPredictionRecords,
  hydrateSwingPredictionsFromDurableSource
} from '../swingLab/predictionStore.js';
import { buildSwingObservation } from '../swingLab/tracker.js';
import { evaluateSwingOutcome } from '../swingLab/outcomeEvaluator.js';
import { computeSwingMetrics } from '../swingLab/metrics.js';
import type { DailyCandle, SwingDiscoveryCandidate, SwingDiscoverySource, SwingPredictionRecord } from '../swingLab/types.js';

const MAX_TRACKED_PER_CYCLE = 30;
/** The longest configured horizon decides when a prediction is fully measured. */
const FINAL_HORIZON = SWING_HORIZONS[SWING_HORIZONS.length - 1];

/** Derive an explainable 4-way regime from the universe's own momentum/volatility. */
function deriveUniverseRegime(medianReturn20d: number | null, medianAtrPct: number | null): string {
  if (medianAtrPct !== null && medianAtrPct >= 3.5) return 'HIGH_VOLATILITY';
  if (medianReturn20d === null) return 'UNKNOWN';
  if (medianReturn20d >= 2) return 'BULLISH_TREND';
  if (medianReturn20d <= -2) return 'BEARISH_TREND';
  return 'CHOPPY_SIDEWAYS';
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export interface UseSwingLabArgs {
  enabled: boolean;
  quotes: Record<string, any>;
}

export interface SwingWatchItem {
  symbol: string;
  direction: string;
  score: number;
  confidence: number;
  reasons: string[];
}

/** Why a run produced no (or few) suggestions — visibility, never a forced pick. */
export interface SwingScanDiagnostics {
  sessionDate: string;
  symbolsTried: number;
  symbolsWithData: number;
  features: number;
  eligible: number;
  topScore: number | null;
  minScore: number;
  published: number;
  /** Last historical-bars failure (e.g. "SPY: HTTP 403 ..."), or null. */
  barError: string | null;
  /** Top-ranked candidates even when below the publish threshold (research watchlist). */
  watchlist: SwingWatchItem[];
}

export interface SwingLabState {
  records: SwingPredictionRecord[];
  metrics: ReturnType<typeof computeSwingMetrics>;
  scanning: boolean;
  lastScanAtMs: number | null;
  lastError: string | null;
  diagnostics: SwingScanDiagnostics | null;
  scanNow: () => Promise<void>;
}

export function useSwingLab({ enabled, quotes }: UseSwingLabArgs): SwingLabState {
  const [records, setRecords] = useState<SwingPredictionRecord[]>([]);
  const [scanning, setScanning] = useState(false);
  const [lastScanAtMs, setLastScanAtMs] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<SwingScanDiagnostics | null>(null);
  const lastBarErrorRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;

  const refreshRecords = useCallback(() => {
    setRecords([...getSwingPredictionRecords()]);
  }, []);

  const fetchDailyBars = useCallback(async (symbol: string): Promise<DailyCandle[]> => {
    try {
      const res = await fetch(
        `/api/alpaca/historical?symbol=${encodeURIComponent(symbol)}&days=${SWING_LOOKBACK_DAYS}`,
        { headers: getTerminalAuthHeaders() }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        lastBarErrorRef.current = `${symbol}: HTTP ${res.status}${body?.error ? ` ${body.error}` : ''}`;
        return [];
      }
      const data = await res.json();
      if (!data?.ok || !Array.isArray(data.candles)) {
        lastBarErrorRef.current = `${symbol}: malformed candles response`;
        return [];
      }
      lastBarErrorRef.current = null;
      return parseAlpacaDailyBars(data.candles).filter((c) => isSwingTradingDay(c.date));
    } catch (err) {
      lastBarErrorRef.current = `${symbol}: ${err instanceof Error ? err.message : 'network error'}`;
      return [];
    }
  }, []);

  const fetchJson = useCallback(async (url: string): Promise<any> => {
    try {
      const res = await fetch(url, { headers: getTerminalAuthHeaders() });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }, []);

  const fetchDiscoveryQuotes = useCallback(async (symbols: string[]): Promise<DiscoveryQuote[]> => {
    if (symbols.length === 0) return [];
    try {
      const res = await fetch('/api/alpaca/quotes', {
        method: 'POST',
        headers: { ...getTerminalAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols })
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.quotes) ? (data.quotes as DiscoveryQuote[]) : [];
    } catch {
      return [];
    }
  }, []);

  /**
   * Cheap broad discovery: Alpaca screener → batch snapshots → liquidity/spread gates.
   * Best-effort; on failure the curated baseline still receives deep analysis.
   */
  const fetchDiscoveryCandidates = useCallback(async (): Promise<Map<string, SwingDiscoveryCandidate>> => {
    const result = new Map<string, SwingDiscoveryCandidate>();
    const [actives, movers] = await Promise.all([
      fetchJson(`/api/alpaca/screener/most-actives?top=${SWING_DISCOVERY.mostActivesTop}`),
      fetchJson(`/api/alpaca/screener/movers?top=${SWING_DISCOVERY.moversTop}`)
    ]);
    const symbolsOf = (rows: unknown): string[] =>
      Array.isArray(rows) ? rows.map((r: any) => String(r?.symbol || '')) : [];
    const entries: Array<{ symbols: string[]; source: SwingDiscoverySource }> = [
      { symbols: symbolsOf(actives?.mostActives), source: 'MOST_ACTIVE' },
      { symbols: symbolsOf(movers?.gainers), source: 'MOVER_GAINER' },
      { symbols: symbolsOf(movers?.losers), source: 'MOVER_LOSER' },
      { symbols: SWING_UNIVERSE.map((e) => e.symbol), source: 'CURATED_BASELINE' }
    ];
    const sourceMap = buildDiscoverySourceMap(entries);
    if (sourceMap.size === 0) return result;
    const quotes = await fetchDiscoveryQuotes([...sourceMap.keys()]);
    for (const candidate of buildDiscoveryCandidates(quotes, sourceMap)) result.set(candidate.symbol, candidate);
    return result;
  }, [fetchJson, fetchDiscoveryQuotes]);

  const runScan = useCallback(async (candleCache: Map<string, DailyCandle[]>): Promise<void> => {
    const sessionDate = etDateKey();
    const diag = (over: Partial<SwingScanDiagnostics> = {}): SwingScanDiagnostics => ({
      sessionDate,
      symbolsTried: 0,
      symbolsWithData: 0,
      features: 0,
      eligible: 0,
      topScore: null,
      minScore: SWING_LIMITS.minScore,
      published: 0,
      barError: null,
      watchlist: [],
      ...over
    });

    if (!isSwingTradingDay(sessionDate)) {
      setDiagnostics(diag({ barError: 'Not a US trading day.' }));
      return;
    }

    const existing = getSwingPredictionRecords();
    if (existing.some((r) => r.prediction.sessionDate === sessionDate)) {
      setDiagnostics(diag({ barError: 'Already frozen today (scan runs once per session).' }));
      return; // already frozen today
    }

    lastBarErrorRef.current = null;
    const discovery = await fetchDiscoveryCandidates();
    const shortlist = selectDiscoveryShortlist([...discovery.values()]);
    const deepSymbols = new Map<string, SwingDiscoveryCandidate | null>();
    for (const c of shortlist) deepSymbols.set(c.symbol, c);
    for (const eq of SWING_UNIVERSE) if (!deepSymbols.has(eq.symbol)) deepSymbols.set(eq.symbol, null);
    const symbolsToAnalyze = [...deepSymbols.keys()].slice(0, SWING_DISCOVERY.maxDeepAnalysis);

    const features = [];
    let symbolsWithData = 0;
    for (const symbol of symbolsToAnalyze) {
      const equity = SWING_UNIVERSE.find((e) => e.symbol === symbol);
      const candles = await fetchDailyBars(symbol);
      candleCache.set(symbol, candles);
      if (candles.length === 0) continue;
      symbolsWithData++;
      features.push(computeSwingFeatures(symbol, equity?.name ?? symbol, equity?.sector ?? 'Unknown', candles));
    }

    if (features.length < 3) {
      setDiagnostics(diag({ symbolsTried: symbolsToAnalyze.length, symbolsWithData, features: features.length, barError: lastBarErrorRef.current }));
      setLastError('Swing scan skipped: insufficient market data (Alpaca history required).');
      return;
    }

    const ranked = rankSwingCandidates(features);
    const selected = selectDailySwingPredictions(ranked);
    const watchlist: SwingWatchItem[] = ranked.slice(0, 5).map((c) => ({
      symbol: c.features.symbol,
      direction: c.direction,
      score: c.score,
      confidence: c.confidence,
      reasons: c.reasons.slice(0, 2)
    }));
    setDiagnostics(diag({
      symbolsTried: symbolsToAnalyze.length,
      symbolsWithData,
      features: features.length,
      eligible: ranked.length,
      topScore: ranked[0]?.score ?? null,
      published: selected.length,
      barError: lastBarErrorRef.current,
      watchlist
    }));
    if (selected.length === 0) {
      // No forced selection — quality was too poor today. Diagnostics above show why.
      setLastError(null);
      return;
    }

    const medianRet20 = universeMedianReturn20d(features);
    const medianAtr = medianOf(features.map((f) => f.atrPct14).filter((v): v is number => v !== null));
    const regime = deriveUniverseRegime(medianRet20, medianAtr);
    const nowMs = Date.now();

    selected.forEach((candidate, index) => {
      const symbol = candidate.features.symbol;
      const quote = lookupLiveQuote(symbol, symbol, quotesRef.current);
      const livePrice = quote && quote.lastPrice > 0 ? quote.lastPrice : null;
      const referencePrice = livePrice ?? candidate.features.lastClose;
      const discovered = discovery.get(symbol);
      const prediction = freezeSwingPrediction({
        candidate,
        sessionDate,
        timestampMs: nowMs,
        referencePrice,
        referencePriceSource: livePrice !== null ? 'ALPACA_LIVE' : 'DAILY_CLOSE',
        rank: index + 1,
        regime,
        volatilityRegime: null,
        universeMedianReturn20dPct: medianRet20,
        candidatesConsidered: features.length,
        modelVersion: SWING_MODEL_VERSION,
        discovery: discovered ? { sources: discovered.sources, discoveryScore: discovered.score } : undefined
      });
      freezeSwingPredictionRecord(prediction);
    });
    setLastError(null);
  }, [fetchDailyBars, fetchDiscoveryCandidates]);

  const runTracking = useCallback(async (candleCache: Map<string, DailyCandle[]>): Promise<void> => {
    const all = getSwingPredictionRecords();
    const pending = all.filter((r) => !r.outcomes.some((o) => o.horizon === FINAL_HORIZON && o.status === 'COMPLETED'));
    for (const record of pending.slice(0, MAX_TRACKED_PER_CYCLE)) {
      const symbol = record.prediction.symbol;
      let candles = candleCache.get(symbol);
      if (!candles) {
        candles = await fetchDailyBars(symbol);
        candleCache.set(symbol, candles);
      }
      const forward = candles.filter((c) => c.date > record.prediction.sessionDate);
      for (const candle of forward) {
        const observation = buildSwingObservation(record.prediction, getSwingPredictionRecord(record.id)?.observations ?? [], candle, 'ALPACA_DAILY');
        if (observation) appendSwingObservation(record.id, observation);
      }
      const fresh = getSwingPredictionRecord(record.id);
      if (!fresh) continue;
      for (const horizon of SWING_HORIZONS) {
        const already = fresh.outcomes.find((o) => o.horizon === horizon && o.status === 'COMPLETED');
        if (already) continue;
        const outcome = evaluateSwingOutcome(fresh.prediction, fresh.observations, horizon, Date.now());
        if (outcome.status === 'COMPLETED') appendSwingOutcome(record.id, outcome);
      }
    }
  }, [fetchDailyBars]);

  const scanNow = useCallback(async () => {
    if (scanning) return;
    setScanning(true);
    setLastError(null);
    try {
      if (!hydratedRef.current) {
        hydratedRef.current = true;
        const durable = await hydrateSwingPredictionsFromFirestore().catch(() => []);
        if (durable.length > 0) hydrateSwingPredictionsFromDurableSource(durable);
      }
      const candleCache = new Map<string, DailyCandle[]>();
      await runScan(candleCache);
      await runTracking(candleCache);
      setLastScanAtMs(Date.now());
      refreshRecords();
    } catch (err: any) {
      setLastError(err?.message || 'Swing Lab cycle failed.');
    } finally {
      setScanning(false);
    }
  }, [scanning, runScan, runTracking, refreshRecords]);

  useEffect(() => {
    if (!enabled) return;
    refreshRecords();
    void scanNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const metrics = useMemo(() => computeSwingMetrics(records), [records]);

  return { records, metrics, scanning, lastScanAtMs, lastError, diagnostics, scanNow };
}
