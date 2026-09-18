import React, { useState, useEffect, useRef } from 'react';
import { OptionChainMatrixResult, OptionChainStrikeRow } from '../types';
import { 
  TrendingUp, 
  TrendingDown, 
  Activity, 
  Layers, 
  RefreshCw, 
  ShieldAlert, 
  Zap, 
  SlidersHorizontal,
  ChevronRight,
  Info,
  Radio
} from 'lucide-react';
import { getTerminalAuthHeaders } from '../utils/authSession';
import {
  selectChainExpiration,
  buildChainMatrix,
  fmtChainNum,
  type AlpacaChainContract,
  type AlpacaChainQuote
} from '../utils/alpacaChainMatrix';

interface OptionChainViewProps {
  currentSpotPrices: {
    SPY?: number;
    QQQ?: number;
    DIA?: number;
    IWM?: number;
  };
  onSelectStrike?: (symbol: string, strike: number, type: 'CE' | 'PE' | 'CALL' | 'PUT', price: number) => void;
}

export const OptionChainView: React.FC<OptionChainViewProps> = ({
  currentSpotPrices,
  onSelectStrike
}) => {
  const [selectedUnderlying, setSelectedUnderlying] = useState<'SPY' | 'QQQ' | 'DIA' | 'IWM'>('SPY');
  const [strikesRange, setStrikesRange] = useState<number>(7);
  const [chainData, setChainData] = useState<OptionChainMatrixResult | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'ALL' | 'GREEKS' | 'OI'>('ALL');
  const [expiration, setExpiration] = useState<string | null>(null);
  // spot changes on every quote tick; closing over it made the 4s interval tear
  // down and re-arm every tick, so it never fired while the feed was live.
  const spotRef = useRef(currentSpotPrices);
  useEffect(() => { spotRef.current = currentSpotPrices; }, [currentSpotPrices]);
  const [contracts, setContracts] = useState<{ calls: AlpacaChainContract[]; puts: AlpacaChainContract[] }>({ calls: [], puts: [] });
  const [feedNote, setFeedNote] = useState<string | null>(null);
  const [entitlement, setEntitlement] = useState<'OPRA' | 'NONE' | 'UNKNOWN' | null>(null);

  const spot = currentSpotPrices[selectedUnderlying] ||
    (selectedUnderlying === 'DIA' ? 440 : (selectedUnderlying === 'QQQ' ? 520 : (selectedUnderlying === 'IWM' ? 220 : 580)));

  // GGMD-27 + GG-MD-FEED-002: surface options market-data entitlement so the
  // operator knows WHY option signals are silent (empty chain / unentitled feed).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/alpaca/config', { headers: { ...getTerminalAuthHeaders() } });
        if (res.ok) {
          const json = await res.json();
          if (!cancelled && json && typeof json.optionEntitlement === 'string') {
            setEntitlement(json.optionEntitlement);
          }
        }
      } catch { /* leave entitlement null */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // GGMD-27: chain renders ONLY real Alpaca contracts/snapshots. Heavy chain
  // load runs on underlying change; the 4s refresh re-quotes the visible
  // window only (free-tier friendly).
  const loadChain = async (): Promise<{ calls: AlpacaChainContract[]; puts: AlpacaChainContract[]; expiration: string | null } | null> => {
    const res = await fetch(`/api/alpaca/options/chain?underlying=${selectedUnderlying}`, {
      headers: { ...getTerminalAuthHeaders() }
    });
    if (!res.ok) {
      let detail = '';
      try {
        const errBody = await res.json();
        if (errBody && typeof errBody.error === 'string') detail = `: ${errBody.error}`;
      } catch { /* non-JSON error body */ }
      setErrorMsg(`Option chain unavailable (HTTP ${res.status})${detail}. Connect Alpaca Paper with options entitlement for live OPRA data.`);
      setChainData(null);
      return null;
    }
    const json = await res.json();
    if (!json.ok || (!Array.isArray(json.calls) && !Array.isArray(json.puts))) {
      setErrorMsg(json.error || 'Alpaca option chain returned no contracts for this underlying.');
      setChainData(null);
      return null;
    }
    const calls = (json.calls || []) as AlpacaChainContract[];
    const puts = (json.puts || []) as AlpacaChainContract[];
    const exp = selectChainExpiration(calls, puts);
    if (!exp) {
      setErrorMsg(`No tradable ${selectedUnderlying} expiration found on Alpaca.`);
      setChainData(null);
      setContracts({ calls: [], puts: [] });
      setExpiration(null);
      return null;
    }
    setContracts({ calls, puts });
    setExpiration(exp);
    return { calls, puts, expiration: exp };
  };

  const refreshQuotes = async (
    calls: AlpacaChainContract[],
    puts: AlpacaChainContract[],
    exp: string
  ) => {
    try {
      const expCalls = calls.filter((c) => c.expirationDate === exp && c.tradable);
      const expPuts = puts.filter((c) => c.expirationDate === exp && c.tradable);
      const strikeSet = Array.from(new Set(
        [...expCalls, ...expPuts].map((c) => c.strikePrice).filter((s) => Number.isFinite(s) && s > 0)
      )).sort((a, b) => a - b);
      if (strikeSet.length === 0) {
        setErrorMsg(`Alpaca returned no strikes for ${selectedUnderlying} ${exp}.`);
        setChainData(null);
        return;
      }
      // Use the latest spot for the ATM window; the interval is stable regardless.
      const liveSpot = spotRef.current[selectedUnderlying] ?? spot;
      let atmIdx = 0;
      for (let i = 0; i < strikeSet.length; i += 1) {
        if (Math.abs(strikeSet[i] - liveSpot) < Math.abs(strikeSet[atmIdx] - liveSpot)) atmIdx = i;
      }
      const half = Math.floor(strikesRange / 2);
      const start = Math.min(Math.max(atmIdx - half, 0), Math.max(strikeSet.length - strikesRange, 0));
      const window = strikeSet.slice(start, start + strikesRange);
      const wanted = new Set<string>();
      for (const s of window) {
        const c = expCalls.find((x) => x.strikePrice === s);
        const p = expPuts.find((x) => x.strikePrice === s);
        if (c) wanted.add(c.id.toUpperCase());
        if (p) wanted.add(p.id.toUpperCase());
      }
      const quotesBySymbol = new Map<string, AlpacaChainQuote>();
      let note: string | null = null;
      if (wanted.size > 0) {
        const qres = await fetch('/api/alpaca/options/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ symbols: Array.from(wanted) })
        });
        if (qres.ok) {
          const qjson = await qres.json();
          for (const q of (qjson.quotes || []) as AlpacaChainQuote[]) {
            quotesBySymbol.set(String(q.symbol).toUpperCase(), q);
          }
          // FEED-11: inspect EVERY returned quote, not just the first — a batch
          // that fell back to indicative must surface the banner.
          const anyIndicative = ((qjson.quotes || []) as AlpacaChainQuote[])
            .some((q) => (q as { feedProvenance?: string }).feedProvenance === 'INDICATIVE');
          if (anyIndicative) {
            note = 'Options entitlement absent: quotes are INDICATIVE, not executable evidence.';
          }
        }
      }
      setFeedNote(note);
      setErrorMsg(null);
      setChainData(buildChainMatrix(selectedUnderlying, spotRef.current[selectedUnderlying] ?? spot, exp, calls, puts, quotesBySymbol, strikesRange));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error communicating with Alpaca option-chain API');
      setChainData(null);
    }
  };

  const fetchOptionChain = async (reloadContracts = false) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (reloadContracts || contracts.calls.length === 0) {
        const loaded = await loadChain();
        if (!loaded || !loaded.expiration) return;
        await refreshQuotes(loaded.calls, loaded.puts, loaded.expiration);
      } else if (expiration) {
        await refreshQuotes(contracts.calls, contracts.puts, expiration);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error communicating with Alpaca option-chain API');
      setChainData(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOptionChain(true);
    const interval = setInterval(() => fetchOptionChain(false), 4000);
    return () => clearInterval(interval);
    // Re-arm only when the user changes the underlying/range, not on every quote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUnderlying, strikesRange]);

  const pcr = chainData?.pcrRatio || 0;
  const sentiment = chainData?.sentiment || 'NEUTRAL';
  const isLive = !!chainData?.isLiveFeedActive;

  const getSentimentBadge = () => {
    if (!isLive || pcr === 0) {
      return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700">OI / Greeks Offline</span>;
    }
    switch (sentiment) {
      case 'STRONG_BULLISH':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">PCR Bullish ({pcr})</span>;
      case 'MODERATE_BULLISH':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-teal-500/20 text-teal-400 border border-teal-500/30">PCR Mild Bullish ({pcr})</span>;
      case 'STRONG_BEARISH':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30">PCR Bearish ({pcr})</span>;
      case 'MODERATE_BEARISH':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">PCR Mild Bearish ({pcr})</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-slate-700 text-slate-300 border border-slate-600">PCR Neutral ({pcr})</span>;
    }
  };

  return (
    <div id="option-chain-view-container" className="space-y-4 text-slate-200">
      {/* Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-900/90 border border-slate-800 rounded-xl">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-wide flex items-center gap-2">
              Institutional Option Chain Matrix
              {getSentimentBadge()}
            </h2>
            <p className="text-xs text-slate-400">
              Live Greeks, Open Interest (OI) distribution, ATM Dynamic Range & Max Pain
              {expiration ? <span className="text-cyan-400 font-mono"> · Expiry {expiration}</span> : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Underlying Selector */}
          <div className="flex rounded-lg bg-slate-950 p-1 border border-slate-800">
            {(['SPY', 'QQQ', 'DIA', 'IWM'] as const).map((und) => (
              <button
                key={und}
                id={`btn-select-chain-${und}`}
                onClick={() => setSelectedUnderlying(und)}
                className={`px-3 py-1 text-xs font-semibold rounded transition-colors ${
                  selectedUnderlying === und 
                    ? 'bg-indigo-600 text-white shadow' 
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                }`}
              >
                {und}
              </button>
            ))}
          </div>

          {/* View Mode Toggle */}
          <div className="flex rounded-lg bg-slate-950 p-1 border border-slate-800 text-xs">
            <button
              onClick={() => setViewMode('ALL')}
              className={`px-2.5 py-1 rounded font-medium ${viewMode === 'ALL' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Standard
            </button>
            <button
              onClick={() => setViewMode('GREEKS')}
              className={`px-2.5 py-1 rounded font-medium ${viewMode === 'GREEKS' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Greeks ($\Delta, \Theta$)
            </button>
            <button
              onClick={() => setViewMode('OI')}
              className={`px-2.5 py-1 rounded font-medium ${viewMode === 'OI' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            >
              OI & Volume
            </button>
          </div>

          {/* Refresh Button */}
          <button
            id="btn-refresh-option-chain"
            onClick={() => fetchOptionChain(false)}
            disabled={isLoading}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition disabled:opacity-50"
            title="Refresh Option Chain"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Error / Fail-Closed Notification */}
      {errorMsg && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-amber-300 text-xs">
          <ShieldAlert className="w-4 h-4 flex-shrink-0 text-amber-400" />
          <span>{errorMsg}</span>
        </div>
      )}
      {feedNote && (
        <div className="p-3 bg-sky-500/10 border border-sky-500/30 rounded-xl text-sky-300 text-xs">
          {feedNote}
        </div>
      )}
      {entitlement === 'NONE' && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs">
          Options Market Data: <b>Unentitled</b>. Your Alpaca key lacks OPRA options data — the chain will be empty and option signals will stay silent. Enable an options market-data subscription.
        </div>
      )}
      {entitlement === 'UNKNOWN' && (
        <div className="p-3 bg-slate-500/10 border border-slate-500/30 rounded-xl text-slate-300 text-xs">
          Options Market Data: <b>entitlement unknown</b>. Could not confirm OPRA access — chain data may be INDICATIVE or empty.
        </div>
      )}

      {/* Metrics Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Spot Price</span>
          <span className="text-base font-bold text-white font-mono">${spot.toLocaleString('en-US')}</span>
        </div>
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">ATM Strike</span>
          <span className="text-base font-bold text-amber-400 font-mono">${chainData ? fmtChainNum(chainData.atmStrike) : '—'}</span>
        </div>
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Put-Call Ratio (PCR)</span>
          <span className={`text-base font-bold font-mono ${pcr >= 1.1 ? 'text-emerald-400' : pcr > 0 && pcr <= 0.9 ? 'text-rose-400' : 'text-slate-400'}`}>
            {isLive && pcr > 0 ? pcr.toFixed(2) : 'UNAVAILABLE'}
          </span>
        </div>
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Max Pain Strike</span>
          <span className="text-base font-bold text-purple-400 font-mono">
            {isLive && (chainData?.totalCeOi || 0) > 0 ? `$${chainData ? fmtChainNum(chainData.maxPainStrike) : '—'}` : 'UNAVAILABLE'}
          </span>
        </div>
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Total Call OI</span>
          <span className="text-base font-bold text-rose-300 font-mono">
            {isLive && (chainData?.totalCeOi || 0) > 0 ? (chainData?.totalCeOi || 0).toLocaleString('en-US') : 'UNAVAILABLE'}
          </span>
        </div>
        <div className="p-3 bg-slate-900/60 border border-slate-800/80 rounded-lg">
          <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Total Put OI</span>
          <span className="text-base font-bold text-emerald-300 font-mono">
            {isLive && (chainData?.totalPeOi || 0) > 0 ? (chainData?.totalPeOi || 0).toLocaleString('en-US') : 'UNAVAILABLE'}
          </span>
        </div>
      </div>

      {/* Main Option Chain Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 shadow-2xl">
        <table className="w-full text-xs text-left border-collapse font-mono">
          <thead>
            {/* Master Header */}
            <tr className="bg-slate-900 border-b border-slate-800 text-slate-300 text-center font-sans">
              <th colSpan={viewMode === 'GREEKS' ? 4 : viewMode === 'OI' ? 4 : 5} className="py-2 px-3 bg-rose-950/20 text-rose-400 font-bold border-r border-slate-800">
                CALL OPTIONS
              </th>
              <th className="py-2 px-4 bg-slate-900 text-amber-400 font-extrabold border-r border-slate-800">
                STRIKE
              </th>
              <th colSpan={viewMode === 'GREEKS' ? 4 : viewMode === 'OI' ? 4 : 5} className="py-2 px-3 bg-emerald-950/20 text-emerald-400 font-bold">
                PUT OPTIONS
              </th>
            </tr>
            {/* Column Sub-headers */}
            <tr className="bg-slate-900/80 text-slate-400 border-b border-slate-800 text-[11px]">
              {/* CE Columns */}
              {viewMode !== 'GREEKS' && <th className="py-2 px-2 text-right">OI</th>}
              {viewMode !== 'GREEKS' && <th className="py-2 px-2 text-right">Vol</th>}
              {viewMode === 'GREEKS' && <th className="py-2 px-2 text-right">Delta (Δ)</th>}
              {viewMode === 'GREEKS' && <th className="py-2 px-2 text-right">Theta (Θ)</th>}
              <th className="py-2 px-2 text-right">IV%</th>
              <th className="py-2 px-2 text-right font-bold text-rose-300 border-r border-slate-800">LTP ($)</th>

              {/* Center Strike Column */}
              <th className="py-2 px-4 text-center font-bold text-amber-300 bg-slate-900 border-r border-slate-800">
                STRIKE
              </th>

              {/* PE Columns */}
              <th className="py-2 px-2 text-left font-bold text-emerald-300">LTP ($)</th>
              <th className="py-2 px-2 text-left">IV%</th>
              {viewMode === 'GREEKS' && <th className="py-2 px-2 text-left">Delta (Δ)</th>}
              {viewMode === 'GREEKS' && <th className="py-2 px-2 text-left">Theta (Θ)</th>}
              {viewMode !== 'GREEKS' && <th className="py-2 px-2 text-left">Vol</th>}
              {viewMode !== 'GREEKS' && <th className="py-2 px-2 text-left">OI</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {chainData?.strikes.map((row) => {
              const isAtm = row.isAtm;
              const isCeItm = row.strike < spot;
              const isPeItm = row.strike > spot;
              const ceLive = !!row.ce.isLiveVerified;
              const peLive = !!row.pe.isLiveVerified;

              return (
                <tr 
                  key={row.strike}
                  className={`transition-colors hover:bg-slate-800/40 ${
                    isAtm ? 'bg-amber-500/10 font-semibold' : ''
                  }`}
                >
                  {/* CE Side */}
                  {viewMode !== 'GREEKS' && (
                    <td className={`py-2 px-2 text-right ${isCeItm ? 'bg-rose-950/10' : ''}`}>
                      {ceLive ? (
                        <>
                          <span className="text-slate-300">{row.ce.openInterest.toLocaleString('en-US')}</span>
                          <span className={`block text-[10px] ${row.ce.changeOi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {row.ce.changeOi >= 0 ? `+${row.ce.changeOi}` : row.ce.changeOi}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-600 text-[10px]">UNAVAIL</span>
                      )}
                    </td>
                  )}
                  {viewMode !== 'GREEKS' && (
                    <td className={`py-2 px-2 text-right text-slate-400 ${isCeItm ? 'bg-rose-950/10' : ''}`}>
                      {ceLive ? row.ce.volume.toLocaleString('en-US') : '—'}
                    </td>
                  )}
                  {viewMode === 'GREEKS' && (
                    <td className={`py-2 px-2 text-right text-slate-300 ${isCeItm ? 'bg-rose-950/10' : ''}`}>
                      {ceLive ? `+${row.ce.delta.toFixed(2)}` : '—'}
                    </td>
                  )}
                  {viewMode === 'GREEKS' && (
                    <td className={`py-2 px-2 text-right text-rose-400/80 ${isCeItm ? 'bg-rose-950/10' : ''}`}>
                      {ceLive ? `$${row.ce.theta.toFixed(1)}` : '—'}
                    </td>
                  )}
                  <td className={`py-2 px-2 text-right text-slate-400 ${isCeItm ? 'bg-rose-950/10' : ''}`}>
                    {ceLive ? `${row.ce.ivPct}%` : '—'}
                  </td>
                  <td 
                    onClick={() => ceLive && onSelectStrike && onSelectStrike(row.ce.tradingsymbol || row.ce.symbol, row.strike, 'CALL', row.ce.ltp)}
                    className={`py-2 px-2 text-right font-bold border-r border-slate-800 ${
                      ceLive 
                        ? 'text-rose-300 cursor-pointer hover:bg-rose-500/20' 
                        : 'text-slate-600 cursor-not-allowed'
                    } ${isCeItm ? 'bg-rose-950/20' : ''}`}
                    title={ceLive ? `Select ${row.ce.tradingsymbol || row.ce.symbol}` : 'Live quote unavailable from broker'}
                  >
                    {ceLive ? `$${row.ce.ltp.toFixed(2)}` : <span className="text-[10px] text-slate-600">UNAVAIL</span>}
                  </td>

                  {/* Strike Column */}
                  <td className={`py-2 px-4 text-center font-bold border-r border-slate-800 ${
                    isAtm ? 'text-amber-400 bg-amber-500/20' : 'text-slate-100 bg-slate-900/90'
                  }`}>
                    <div className="flex items-center justify-center gap-1">
                      {isAtm && <span className="px-1 py-0.2 text-[9px] bg-amber-500 text-slate-950 rounded font-black">ATM</span>}
                      <span>{row.strike.toLocaleString('en-US')}</span>
                    </div>
                  </td>

                  {/* PE Side */}
                  <td 
                    onClick={() => peLive && onSelectStrike && onSelectStrike(row.pe.tradingsymbol || row.pe.symbol, row.strike, 'PUT', row.pe.ltp)}
                    className={`py-2 px-2 text-left font-bold border-r border-slate-800 ${
                      peLive 
                        ? 'text-emerald-300 cursor-pointer hover:bg-emerald-500/20' 
                        : 'text-slate-600 cursor-not-allowed'
                    } ${isPeItm ? 'bg-emerald-950/20' : ''}`}
                    title={peLive ? `Select ${row.pe.tradingsymbol || row.pe.symbol}` : 'Live quote unavailable from broker'}
                  >
                    {peLive ? `$${row.pe.ltp.toFixed(2)}` : <span className="text-[10px] text-slate-600">UNAVAIL</span>}
                  </td>
                  <td className={`py-2 px-2 text-left text-slate-400 ${isPeItm ? 'bg-emerald-950/10' : ''}`}>
                    {peLive ? `${row.pe.ivPct}%` : '—'}
                  </td>
                  {viewMode === 'GREEKS' && (
                    <td className={`py-2 px-2 text-left text-slate-300 ${isPeItm ? 'bg-emerald-950/10' : ''}`}>
                      {peLive ? row.pe.delta.toFixed(2) : '—'}
                    </td>
                  )}
                  {viewMode === 'GREEKS' && (
                    <td className={`py-2 px-2 text-left text-rose-400/80 ${isPeItm ? 'bg-emerald-950/10' : ''}`}>
                      {peLive ? `$${row.pe.theta.toFixed(1)}` : '—'}
                    </td>
                  )}
                  {viewMode !== 'GREEKS' && (
                    <td className={`py-2 px-2 text-left text-slate-400 ${isPeItm ? 'bg-emerald-950/10' : ''}`}>
                      {peLive ? row.pe.volume.toLocaleString('en-US') : '—'}
                    </td>
                  )}
                  {viewMode !== 'GREEKS' && (
                    <td className={`py-2 px-2 text-left ${isPeItm ? 'bg-emerald-950/10' : ''}`}>
                      {peLive ? (
                        <>
                          <span className="text-slate-300">{row.pe.openInterest.toLocaleString('en-US')}</span>
                          <span className={`block text-[10px] ${row.pe.changeOi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {row.pe.changeOi >= 0 ? `+${row.pe.changeOi}` : row.pe.changeOi}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-600 text-[10px]">UNAVAIL</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
