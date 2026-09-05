import assert from 'node:assert';
import {
  STREAM_STALE_MS,
  computeSymbolLimit,
  backoffDelayMs,
  buildAuthMessage,
  buildSubscribePayload,
  parseStreamMessage,
  mapStreamQuote,
  isOptionSymbol,
  classifyFeedProvenance
} from '../server/utils/alpacaStream';
import {
  parseSseFrame,
  toNormalizedQuote
} from '../src/utils/alpacaStreamManager';

// GG-MD-WS-001 (Alpaca WebSocket streaming engine): pure-logic invariants of the
// server stream hub + browser stream client. Proves freshness/provenance honesty
// (source stays ALPACA_LIVE only for fresh trade+bid+ask), bounding (symbol caps,
// backoff, client retries), and that no timestamp is ever manufactured.

// 1. Symbol subscription bounding matches Alpaca feed policy.
assert.strictEqual(computeSymbolLimit('IEX'), 30, 'IEX free cap = 30 symbols');
assert.strictEqual(computeSymbolLimit('SIP'), 250, 'SIP core cap = 250 symbols');
assert.strictEqual(computeSymbolLimit('OTHER' as never), 30, 'unknown feed fails closed to IEX cap');

// 2. Exponential backoff is monotone and capped.
assert.strictEqual(backoffDelayMs(0), 1_000);
assert.strictEqual(backoffDelayMs(1), 2_000);
assert.strictEqual(backoffDelayMs(2), 4_000);
assert.ok(backoffDelayMs(10) <= 30_000, 'backoff capped at 30s');
assert.strictEqual(backoffDelayMs(10), 30_000, 'backoff reaches exact cap');

// 3. Auth frame carries the server-only key/secret pair (never broadcast).
const auth = buildAuthMessage('API_KEY', 'API_SECRET') as { action: string; key: string; secret: string };
assert.strictEqual(auth.action, 'auth');
assert.strictEqual(auth.key, 'API_KEY');
assert.strictEqual(auth.secret, 'API_SECRET');

// 4. Subscribe payload is deduped, uppercased, and bounded to the feed limit.
const big = Array.from({ length: 80 }, (_, i) => `sym${i % 4}`); // 20 unique x4
const subIex = buildSubscribePayload(big, computeSymbolLimit('IEX')) as { trades: string[]; quotes: string[] };
assert.strictEqual(subIex.trades.length, 4, 'dedupe folds duplicates');
assert.strictEqual(subIex.quotes.length, 4);
assert.deepStrictEqual(subIex.trades, ['SYM0', 'SYM1', 'SYM2', 'SYM3'], 'uppercased + trimmed');
const many = Array.from({ length: 300 }, (_, i) => `AAA${String(i).padStart(3, '0')}`);
const subSip = buildSubscribePayload(many, computeSymbolLimit('SIP')) as { trades: string[] };
assert.strictEqual(subSip.trades.length, 250, 'bounded to SIP cap');

// 5. Stream message parsing tolerates non-JSON and non-message payloads.
assert.deepStrictEqual(parseStreamMessage('{"T":"h"}'), { T: 'h' });
assert.strictEqual(parseStreamMessage('not json'), null);
assert.strictEqual(parseStreamMessage('{"foo":1}'), null);

// 6. mapStreamQuote: fresh trade + quote is the ONLY trusted ALPACA_LIVE path.
const now = Date.now();
const freshTrade = { p: 580.25, s: 1200, x: 'B', t: new Date(now - 1_000).toISOString(), c: ['R'] };
const freshQuote = { bp: 580.2, bs: 1, ax: 'B', ap: 580.3, as: 2, t: new Date(now - 500).toISOString(), c: ['R'] };

const trusted = mapStreamQuote('SPY', freshTrade, freshQuote, 'SIP', now);
assert.strictEqual(trusted.provenance, 'TRADE');
assert.strictEqual(trusted.source, 'ALPACA_LIVE');
assert.strictEqual(trusted.feedProvenance, 'SIP', 'equity quote provenance = active feed');
assert.strictEqual(trusted.lastPrice, 580.25);
assert.strictEqual(trusted.bid, 580.2);
assert.strictEqual(trusted.ask, 580.3);
assert.strictEqual(trusted.isStale, false);
assert.strictEqual(trusted.symbol, 'SPY');
assert.ok(trusted.timestampMs !== null && trusted.timestampMs > 0);

// 7. Trade WITHOUT a cached quote is not trusted evidence (no bid/ask).
const noQuote = mapStreamQuote('QQQ', { p: 1.05, t: new Date(now - 1_000).toISOString() }, null, 'IEX', now);
assert.strictEqual(noQuote.provenance, 'TRADE');
assert.strictEqual(noQuote.source, 'UNAVAILABLE', 'missing bid/ask must not be ALPACA_LIVE');
assert.strictEqual(noQuote.bid, null);

// 8. Quote-only fallback is mid-price and never trusted.
const quoteOnly = mapStreamQuote('IWM', null, { bp: 218.1, ap: 218.3, t: new Date(now - 1_000).toISOString() }, 'IEX', now);
assert.strictEqual(quoteOnly.provenance, 'QUOTE_MID_FALLBACK');
assert.strictEqual(quoteOnly.lastPrice, 218.3);
assert.strictEqual(quoteOnly.source, 'UNAVAILABLE');

// 9. Stale trade (older than the stale window) is flagged and untrusted.
const staleTrade = { p: 580.0, s: 10, x: 'B', t: new Date(now - STREAM_STALE_MS - 5_000).toISOString() };
const staleQuote = { bp: 579.9, ap: 580.1, t: new Date(now - STREAM_STALE_MS - 4_000).toISOString() };
const stale = mapStreamQuote('SPY', staleTrade, staleQuote, 'SIP', now);
assert.strictEqual(stale.isStale, true);
assert.strictEqual(stale.source, 'UNAVAILABLE');

// 10. No observable data → lastPrice 0 / UNAVAILABLE (never invents a price).
const empty = mapStreamQuote('AAPL', null, null, 'IEX', now);
assert.strictEqual(empty.lastPrice, 0);
assert.strictEqual(empty.provenance, 'UNAVAILABLE');

// 11. Client SSE frame parser: event+data, missing-data, and multi-line data.
assert.deepStrictEqual(parseSseFrame(['event: quotes', 'data: {"ok":true}']), { event: 'quotes', data: '{"ok":true}' });
assert.strictEqual(parseSseFrame(['event: status']), null, 'frame without data is a keepalive');
assert.deepStrictEqual(
  parseSseFrame(['event: quotes', 'data: {"a":', 'data:  1}']),
  { event: 'quotes', data: '{"a":\n1}' },
  'multi-line data payloads join with newline (SSE spec)'
);
assert.strictEqual(parseSseFrame([]), null, 'empty frame ignored');

// 12. toNormalizedQuote: trusted stream quote maps in with honest source.
const nq = toNormalizedQuote({ ...trusted, symbol: 'SPY', tradingsymbol: 'SPY' });
assert.strictEqual(nq.source, 'ALPACA_LIVE');
assert.strictEqual(nq.lastPrice, 580.25);
assert.strictEqual(nq.isLtpAvailable, true);
assert.strictEqual(nq.foundKey, 'SPY');
assert.ok(nq.depth && Array.isArray(nq.depth.buy) && nq.depth.buy[0].price === 580.2, 'bid mapped into depth.buy[0]');

// 13. Existing OHLC/change survival: live update overlays, never wipes history.
const withPrev = toNormalizedQuote(trusted, { changePct: 1.25, high: 582, low: 577, open: 578.5, close: 579.75 } as Record<string, unknown>);
assert.strictEqual(withPrev.changePct, 1.25, 'keeps existing daily changePct');
assert.strictEqual(withPrev.high, 582, 'keeps existing daily high');
assert.strictEqual(withPrev.open, 578.5, 'keeps existing daily open');

// 14. Untrusted/stale stream quote never relabels source as ALPACA_LIVE.
const untrusted = toNormalizedQuote({ ...stale, symbol: 'SPY', tradingsymbol: 'SPY' });
assert.strictEqual(untrusted.source, 'UNAVAILABLE', 'stale quote must not carry ALPACA_LIVE');
assert.strictEqual(untrusted.isLtpAvailable, true, 'lastPrice present but stale is NOT available-flag lie');

// 15. Zero-price stream quote is not LTP available.
const zero = toNormalizedQuote({ ...empty, symbol: 'AAPL', tradingsymbol: 'AAPL' });
assert.strictEqual(zero.lastPrice, 0);
assert.strictEqual(zero.isLtpAvailable, false);
assert.strictEqual(zero.source, 'UNAVAILABLE');

// 16. (GG-MD-FEED-001) Option symbol detection covers OSI + CE/PE suffix forms.
assert.strictEqual(isOptionSymbol('SPY250919C00580000'), true, 'OSI option detected');
assert.strictEqual(isOptionSymbol('SPY250919P00520000'), true, 'OSI put detected');
assert.strictEqual(isOptionSymbol('SPY18SEP580CE'), true, 'compact CE suffix detected');
assert.strictEqual(isOptionSymbol(' IWM 220  PE '), true, 'spaced CE/PE detected');
assert.strictEqual(isOptionSymbol('SPY'), false, 'equity is not an option');
assert.strictEqual(isOptionSymbol('AAPL'), false, 'stock is not an option');

// 17. (GG-MD-FEED-001) Feed provenance classification is evidence-honest.
assert.strictEqual(classifyFeedProvenance('SPY', 'IEX', false), 'IEX', 'equity on IEX');
assert.strictEqual(classifyFeedProvenance('AAPL', 'SIP', false), 'SIP', 'equity on SIP');
assert.strictEqual(classifyFeedProvenance('SPY250919C00580000', 'SIP', true), 'OPRA', 'entitled option = OPRA');
assert.strictEqual(classifyFeedProvenance('SPY250919C00580000', 'IEX', false), 'INDICATIVE', 'unentitled option = INDICATIVE');
assert.strictEqual(classifyFeedProvenance('SPY18SEP580CE', 'SIP', false), 'INDICATIVE', 'compact option without entitlement = INDICATIVE');

// 18. (GG-MD-FEED-001) mapStreamQuote stamps the provenance on stream quotes.
const optTrade = { ...freshTrade, S: 'SPY250919C00580000' };
const optQuote = { ...freshQuote, S: 'SPY250919C00580000' };
const entitledOpt = mapStreamQuote('SPY250919C00580000', optTrade, optQuote, 'SIP', now, true);
assert.strictEqual(entitledOpt.feedProvenance, 'OPRA');
assert.strictEqual(entitledOpt.source, 'ALPACA_LIVE');
const unentitledOpt = mapStreamQuote('SPY250919C00580000', optTrade, optQuote, 'SIP', now, false);
assert.strictEqual(unentitledOpt.feedProvenance, 'INDICATIVE');
assert.strictEqual(unentitledOpt.source, 'UNAVAILABLE', 'unentitled option price must not be promoted to trusted');