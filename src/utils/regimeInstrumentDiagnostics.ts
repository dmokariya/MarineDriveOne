// Research-only regime x instrument expectancy diagnostic.
// Answers "does it know how to spot trades?" by showing, per market regime and
// expression (call / put / equity long / equity short), how the trusted Shadow
// evidence actually performed. Never ranks, sizes, enters, or alters trading.
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { optionStyleOfSymbol } from './occOptionParser.js';

export type DiagnosticInstrument = 'CE' | 'PE' | 'EQUITY_LONG' | 'EQUITY_SHORT' | 'UNKNOWN';

export interface RegimeInstrumentBucket {
  regime: string;
  instrument: DiagnosticInstrument;
  n: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  grossPnlUSD: number;
  netPnlUSD: number;
  avgR: number;
  profitFactor: number | null;
}

export interface RegimeInstrumentDiagnostics {
  buckets: RegimeInstrumentBucket[];
  totalRows: number;
  trustedRows: number;
  excludedRows: number;
  trustedOnly: true;
  researchOnly: true;
  mayAlterTrading: false;
  caution: string;
}

function instrumentOf(o: EmpiricalTradeOutcome): DiagnosticInstrument {
  const type = String((o as { optionType?: string }).optionType || '').toUpperCase();
  if (type === 'CE' || type === 'PE') return type;
  const style = optionStyleOfSymbol(o.symbol);
  if (style === 'CALL') return 'CE';
  if (style === 'PUT') return 'PE';
  const side = String((o as { positionSide?: string }).positionSide || '').toUpperCase();
  if (side === 'LONG') return 'EQUITY_LONG';
  if (side === 'SHORT') return 'EQUITY_SHORT';
  return 'UNKNOWN';
}

export function buildRegimeInstrumentDiagnostics(
  rows: readonly EmpiricalTradeOutcome[],
  opts: { eligible?: (o: EmpiricalTradeOutcome) => boolean } = {}
): RegimeInstrumentDiagnostics {
  const eligible = opts.eligible ?? ((o: EmpiricalTradeOutcome) => isTrustedLearningOutcome(o));
  const groups = new Map<string, {
    regime: string;
    instrument: DiagnosticInstrument;
    n: number; wins: number; losses: number; breakevens: number;
    gross: number; net: number; rSum: number; posR: number; negR: number;
  }>();
  let trustedRows = 0;
  for (const o of rows || []) {
    if (!o || !eligible(o)) continue;
    const regime = String(o.marketRegime || 'UNKNOWN').toUpperCase();
    const instrument = instrumentOf(o);
    const key = `${regime}|${instrument}`;
    const g = groups.get(key) ?? {
      regime, instrument, n: 0, wins: 0, losses: 0, breakevens: 0,
      gross: 0, net: 0, rSum: 0, posR: 0, negR: 0
    };
    const r = Number(o.rMultiple) || 0;
    g.n += 1;
    g.gross += Number(o.grossPnlUSD) || 0;
    g.net += Number(o.netPnlUSD) || 0;
    g.rSum += r;
    if (r > 0) g.posR += r;
    else if (r < 0) g.negR += Math.abs(r);
    if (o.result === 'WIN') g.wins += 1;
    else if (o.result === 'LOSS') g.losses += 1;
    else g.breakevens += 1;
    groups.set(key, g);
    trustedRows += 1;
  }
  const buckets: RegimeInstrumentBucket[] = [...groups.values()].map((g) => ({
    regime: g.regime,
    instrument: g.instrument,
    n: g.n,
    wins: g.wins,
    losses: g.losses,
    breakevens: g.breakevens,
    winRatePct: g.n > 0 ? +((g.wins / g.n) * 100).toFixed(1) : 0,
    grossPnlUSD: +g.gross.toFixed(2),
    netPnlUSD: +g.net.toFixed(2),
    avgR: g.n > 0 ? +(g.rSum / g.n).toFixed(3) : 0,
    profitFactor: g.negR > 0 ? +(g.posR / g.negR).toFixed(2) : (g.posR > 0 ? null : 0)
  })).sort((a, b) => a.regime.localeCompare(b.regime) || a.instrument.localeCompare(b.instrument));

  return {
    buckets,
    totalRows: (rows || []).length,
    trustedRows,
    excludedRows: Math.max(0, (rows || []).length - trustedRows),
    trustedOnly: true,
    researchOnly: true,
    mayAlterTrading: false,
    caution: 'Trusted Shadow evidence only. A bucket is descriptive, not a recommendation; regime labels are assigned at entry and never backfilled.'
  };
}
