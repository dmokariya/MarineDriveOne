import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_EXPORT_VERSION,
  buildSessionExport,
  serializeToCsv,
  csvEscapeCell,
  istDateKey,
  type SessionExportRow,
  type SessionVerifiedOutcome
} from '../src/utils/sessionExport';

function outcome(id: string, overrides: Partial<SessionVerifiedOutcome> = {}): SessionVerifiedOutcome {
  return {
    id,
    symbol: 'NIFTY 24800 CE',
    strategyVersion: 'ORB_BREAKOUT_V1',
    marketRegime: 'BULLISH_TREND',
    result: 'WIN',
    netPnlINR: 250,
    costsINR: 40,
    timestampMs: 1725800000000,
    tradingMode: 'SHADOW',
    origin: 'AUTO',
    isExecutionVerified: 1,
    ...overrides
  };
}

function sig(id: string, overrides: Record<string, unknown> = {}): SessionExportRow {
  return {
    kind: 'SIGNAL',
    symbol: 'NIFTY 24800 CE',
    strategyVersion: 'ORB_BREAKOUT_V1',
    winProbabilityPct: 72,
    ...(overrides as Record<string, unknown>)
  } as SessionExportRow;
}

function trade(id: string, overrides: Record<string, unknown> = {}): SessionExportRow {
  return {
    kind: 'EXECUTED_TRADE',
    symbol: 'NIFTY 24800 CE',
    entryPrice: 120,
    exitPrice: 150,
    quantity: 65,
    ...(overrides as Record<string, unknown>)
  } as SessionExportRow;
}

test('istDateKey returns a YYYY-MM-DD IST date key', () => {
  const key = istDateKey(0);
  assert.match(key, /^\d{4}-\d{2}-\d{2}$/);
  const shifted = istDateKey(0);
  assert.equal(shifted, key);
});

test('csvEscapeCell quotes cells containing delimiter, quotes or newlines', () => {
  assert.equal(csvEscapeCell('plain', ','), 'plain');
  assert.equal(csvEscapeCell('a,b', ','), '"a,b"');
  assert.equal(csvEscapeCell('say "hi"', ','), '"say ""hi"""');
  assert.equal(csvEscapeCell('line\nbreak', ','), '"line\nbreak"');
  assert.equal(csvEscapeCell(null, ','), '');
  assert.equal(csvEscapeCell(undefined, ','), '');
  assert.equal(csvEscapeCell(123, ','), '123');
  assert.equal(csvEscapeCell({ a: 1 }, ','), '"{""a"":1}"');
  assert.equal(csvEscapeCell('a;b', ';'), '"a;b"');
});

test('serializeToCsv emits header plus one line per row in deterministic column order', () => {
  const rows = [sig('s1'), trade('t1')];
  const { csv, columns } = serializeToCsv(rows, ',');
  assert.ok(columns.length > 0);
  const lines = csv.split('\n');
  assert.equal(lines.length, 3); // header + 2 rows
  assert.equal(lines[0], columns.join(','));
  assert.equal(lines[1], columns.map((c) => `${rows[0][c] ?? ''}`).join(','));
});

test('buildSessionExport returns the honest research contract', () => {
  const report = buildSessionExport({ dateKey: '2026-09-01', rows: [sig('s1')], verifiedOutcomes: [outcome('o1')] });
  assert.equal(report.researchOnly, true);
  assert.equal(report.monitoringIndependent, true);
  assert.equal(report.mayAlterTrading, false);
  assert.equal(report.version, SESSION_EXPORT_VERSION);
});

test('buildSessionExport computes an honest summary over verified outcomes only', () => {
  const wins = [
    outcome('w1', { result: 'WIN', netPnlINR: 250, costsINR: 40 }),
    outcome('w2', { result: 'WIN', netPnlINR: 150, costsINR: 30 })
  ];
  const loss = outcome('l1', { result: 'LOSS', netPnlINR: -120, costsINR: 25 });
  const report = buildSessionExport({
    dateKey: '2026-09-01',
    rows: [sig('s1'), trade('t1'), ...wins.map((o) => ({ kind: 'VERIFIED_OUTCOME', ...o }) as SessionExportRow), { kind: 'VERIFIED_OUTCOME', ...loss } as SessionExportRow],
    verifiedOutcomes: [...wins, loss]
  });
  assert.equal(report.summary.verifiedOnly, true);
  assert.equal(report.summary.sessionDate, '2026-09-01');
  assert.equal(report.summary.wins, 2);
  assert.equal(report.summary.losses, 1);
  assert.equal(report.summary.breakevens, 0);
  assert.equal(report.summary.signalCount, 1);
  assert.equal(report.summary.executedTradeCount, 1);
  assert.equal(report.summary.verifiedOutcomeCount, 3);
  // winRate = wins/(wins+losses) = 66.7%
  assert.equal(report.summary.winRatePct, 66.7);
  assert.equal(report.summary.totalNetPnlINR, 280);
  assert.equal(report.summary.totalCostsINR, 95);
});

test('buildSessionExport counts BREAKEVEN separately and never inflates win rate', () => {
  const report = buildSessionExport({
    dateKey: '2026-09-01',
    rows: [{ kind: 'VERIFIED_OUTCOME', ...outcome('b1', { result: 'BREAKEVEN', netPnlINR: 0 }) } as SessionExportRow],
    verifiedOutcomes: [outcome('b1', { result: 'BREAKEVEN', netPnlINR: 0 })]
  });
  assert.equal(report.summary.wins, 0);
  assert.equal(report.summary.losses, 0);
  assert.equal(report.summary.breakevens, 1);
  assert.equal(report.summary.winRatePct, 0);
});

test('buildSessionExport produces a valid CSV and a parseable JSON payload', () => {
  const report = buildSessionExport({
    dateKey: '2026-09-01',
    rows: [sig('s1'), trade('t1', { entryPrice: '1,200' })],
    verifiedOutcomes: [outcome('o1', { result: 'LOSS', netPnlINR: -50, costsINR: 20 })]
  });
  assert.ok(report.csv.includes('kind'));
  assert.ok(report.csv.includes('"1,200"')); // delimiter inside a string is quoted
  const parsed = JSON.parse(report.json);
  assert.equal(parsed.sessionDate, '2026-09-01');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.verifiedSummarySource.length, 1);
});

test('buildSessionExport handles empty input without throwing and preserves neutrality', () => {
  const report = buildSessionExport({ dateKey: '2026-09-01' });
  assert.equal(report.summary.rowCount, 0);
  assert.equal(report.summary.wins, 0);
  assert.equal(report.summary.winRatePct, 0);
  assert.equal(report.csv, '');
  const parsed = JSON.parse(report.json);
  assert.equal(parsed.rows.length, 0);
  assert.equal(report.mayAlterTrading, false);
});

test('buildSessionExport never relabels unverified rows as verified PnL', () => {
  // A row tagged SIGNAL or EXECUTED_TRADE is NOT a verified outcome and must not
  // contribute to the win/loss summary even if it carries PnL-looking fields.
  const rows: SessionExportRow[] = [
    trade('t1', { symbol: 'NIFTY 24800 PE', netPnlINR: 9999, result: 'WIN' })
  ];
  const report = buildSessionExport({
    dateKey: '2026-09-01',
    rows,
    verifiedOutcomes: []
  });
  assert.equal(report.summary.wins, 0);
  assert.equal(report.summary.verifiedOutcomeCount, 0);
  assert.equal(report.summary.totalNetPnlINR, 0);
});
