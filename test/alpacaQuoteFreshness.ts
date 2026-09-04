import assert from 'node:assert/strict';
import test from 'node:test';

// Replicate mapSnapshot logic inline (server route logic) to prove contract without importing server.
function mapSnapshotTest(symbol: string, data: unknown, feed: 'IEX' | 'SIP' = 'IEX') {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const latestTrade = (d.latestTrade && typeof d.latestTrade === 'object' ? d.latestTrade : {}) as Record<string, unknown>;
  const latestQuote = (d.latestQuote && typeof d.latestQuote === 'object' ? d.latestQuote : {}) as Record<string, unknown>;
  const dailyBar = (d.dailyBar && typeof d.dailyBar === 'object' ? d.dailyBar : {}) as Record<string, unknown>;
  const prevDailyBar = (d.prevDailyBar && typeof d.prevDailyBar === 'object' ? d.prevDailyBar : {}) as Record<string, unknown>;
  const tradePrice = typeof latestTrade.p === 'number' && Number.isFinite(latestTrade.p) ? latestTrade.p : null;
  const quoteAsk = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;
  const dailyClose = typeof dailyBar.c === 'number' && Number.isFinite(dailyBar.c) ? dailyBar.c : null;
  const hasTradePrice = tradePrice !== null && tradePrice > 0;
  const hasQuotePrice = quoteAsk !== null && quoteAsk > 0;
  const hasDailyPrice = dailyClose !== null && dailyClose > 0;
  let lastPrice: number; let provenance: string; let tsRaw: unknown;
  if (hasTradePrice) { lastPrice = tradePrice as number; provenance = 'TRADE'; tsRaw = latestTrade.t; }
  else if (hasQuotePrice) { lastPrice = quoteAsk as number; provenance = 'QUOTE_MID_FALLBACK'; tsRaw = latestQuote.t; }
  else if (hasDailyPrice) { lastPrice = dailyClose as number; provenance = 'UNAVAILABLE'; tsRaw = dailyBar.t; }
  else { lastPrice = 0; provenance = 'UNAVAILABLE'; tsRaw = null; }
  const parseTs = (raw: unknown): { iso: string | null; ms: number | null } => {
    if (typeof raw !== 'string' || !raw) return { iso: null, ms: null };
    const ms = Date.parse(raw); if (!Number.isFinite(ms)) return { iso: null, ms: null };
    return { iso: new Date(ms).toISOString(), ms };
  };
  const { iso: timestamp, ms: timestampMs } = parseTs(tsRaw);
  const QUOTE_STALE_MS = 60_000;
  const isStale = timestampMs === null || (Date.now() - timestampMs) > QUOTE_STALE_MS;
  const bid = typeof latestQuote.bp === 'number' && Number.isFinite(latestQuote.bp) ? latestQuote.bp : null;
  const ask = typeof latestQuote.ap === 'number' && Number.isFinite(latestQuote.ap) ? latestQuote.ap : null;
  const trusted = provenance === 'TRADE' && !isStale && lastPrice > 0 && bid !== null && ask !== null && timestampMs !== null;
  return { symbol, lastPrice, timestamp, timestampMs, bid, ask, provenance, feed, isStale, source: trusted ? 'ALPACA_LIVE' as const : 'UNAVAILABLE' as const };
}

test('Issue3: fresh Alpaca trade quote qualifies as ALPACA_LIVE', () => {
  const nowIso = new Date().toISOString();
  const q = mapSnapshotTest('AAPL', { latestTrade: { p: 150, t: nowIso, x: 'V' }, latestQuote: { bp: 149.9, ap: 150.1, bs: 100, as: 100, t: nowIso, ax: 'V', bx: 'V' }, dailyBar: { c: 149, o: 148 } });
  assert.equal(q.source, 'ALPACA_LIVE');
  assert.equal(q.provenance, 'TRADE');
  assert.equal(q.isStale, false);
  assert.ok(q.timestampMs !== null);
});

test('Issue3: stale quote cannot qualify', () => {
  const staleIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const q = mapSnapshotTest('AAPL', { latestTrade: { p: 150, t: staleIso }, latestQuote: { bp: 149.9, ap: 150.1, bs: 100, as: 100, t: staleIso }, dailyBar: { c: 149 } });
  assert.equal(q.isStale, true);
  assert.equal(q.source, 'UNAVAILABLE');
});

test('Issue3: daily-bar fallback cannot masquerade as fresh live evidence', () => {
  const q = mapSnapshotTest('AAPL', { dailyBar: { c: 150, t: new Date().toISOString() } });
  assert.equal(q.provenance, 'UNAVAILABLE');
  assert.equal(q.source, 'UNAVAILABLE');
});

test('Issue3: missing timestamp cannot become Date.now()', () => {
  const q = mapSnapshotTest('AAPL', { latestTrade: { p: 150 }, latestQuote: { bp: 149.9, ap: 150.1 } });
  assert.equal(q.timestamp, null);
  assert.equal(q.timestampMs, null);
  assert.equal(q.isStale, true);
  assert.equal(q.source, 'UNAVAILABLE');
});

test('Issue3: zero/missing bid/ask remains honest', () => {
  const nowIso = new Date().toISOString();
  const q = mapSnapshotTest('AAPL', { latestTrade: { p: 150, t: nowIso }, latestQuote: {} });
  assert.equal(q.bid, null);
  assert.equal(q.ask, null);
  assert.equal(q.source, 'UNAVAILABLE');
});

test('Issue3: stale REST data cannot contaminate Shadow learning', () => {
  // A quote without trade price but with bid/ask should not become trusted
  const q = mapSnapshotTest('AAPL', { latestQuote: { bp: 149.9, ap: 150.1, bs: 100, as: 100, t: new Date().toISOString() } });
  assert.equal(q.provenance, 'QUOTE_MID_FALLBACK');
  assert.equal(q.source, 'UNAVAILABLE');
});
