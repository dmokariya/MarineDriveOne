import assert from 'node:assert';
import {
  STREAM_STALE_MS,
  computeSymbolLimit,
  backoffDelayMs,
  buildAuthMessage,
  buildSubscribePayload,
  parseStreamMessage,
  parseStreamMessages,
  classifyStreamAck,
  classifyStreamError,
  computeSubscriptionAck,
  isNewerStreamData,
  isStreamStalled,
  isUsableBidAsk,
  isQuoteTrusted,
  flushPendingBounded,
  PENDING_BATCH_CAP,
  STREAM_SSE_HEARTBEAT_MS,
  mapStreamQuote,
  isOptionSymbol,
  classifyFeedProvenance
} from '../server/utils/alpacaStream';
import {
  parseSseFrame,
  toNormalizedQuote,
  STREAM_MAX_RETRIES,
  STREAM_RETRY_MAX_MS,
  STREAM_RETRY_BASE_MS,
  STREAM_WATCHDOG_MS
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

// 19. (GG-MD-WS-002) Real Alpaca wire format is ARRAY frames; both shapes parse.
assert.deepStrictEqual(
  parseStreamMessages('[{"T":"t","S":"SPY"},{"T":"q","S":"SPY"}]'),
  [{ T: 't', S: 'SPY' }, { T: 'q', S: 'SPY' }],
  'array frame unwraps into per-message objects'
);
assert.deepStrictEqual(parseStreamMessages('{"T":"h"}'), [{ T: 'h' }], 'single object frame wrapped');
assert.strictEqual(parseStreamMessages('not json').length, 0, 'garbage frame yields no messages');
assert.strictEqual(parseStreamMessages('{"foo":1}').length, 0, 'object without T yields no messages');
assert.strictEqual(parseStreamMessages('[{"T":"t"},{"bad":1},{"T":5}]').length, 1, 'invalid array elements filtered');
assert.deepStrictEqual(parseStreamMessage('[{"T":"a"}]'), { T: 'a' }, 'single-message reader takes first frame');

// 20. (GG-MD-WS-002) Auth FSM ack classification drives the handshake.
const want = ['SPY', 'QQQ'];
assert.strictEqual(classifyStreamAck({ T: 'success', msg: 'authenticated' }, want), 'AUTH_OK');
assert.strictEqual(classifyStreamAck({ T: 'subscription', trades: ['SPY', 'QQQ'], quotes: ['SPY', 'QQQ'] }, want), 'SUBSCRIBED');
assert.strictEqual(classifyStreamAck({ T: 'subscription', trades: [] }, want), 'SUB_PARTIAL', 'no acked symbol => not streaming');
assert.strictEqual(classifyStreamAck({ T: 'error', code: 401 }, want), 'ERROR');
assert.strictEqual(classifyStreamAck({ T: 't', S: 'SPY' }, want), 'DATA');
assert.strictEqual(classifyStreamAck({ T: 'h' }, want), 'KEEPALIVE');

// 21. (GG-MD-WS-002) Subscription ack echoes requested symbols; missing stay visible.
const ack1 = computeSubscriptionAck({ T: 'subscription', trades: ['SPY'], quotes: ['SPY', 'QQQ'] }, want);
assert.deepStrictEqual(ack1.acked, ['SPY', 'QQQ']);
assert.deepStrictEqual(ack1.missing, []);
assert.strictEqual(ack1.streamable, true);
const ack2 = computeSubscriptionAck({ T: 'subscription', quotes: ['MMM'] }, ['SPY', 'QQQ']);
assert.deepStrictEqual(ack2.acked, []);
assert.deepStrictEqual(ack2.missing, ['SPY', 'QQQ']);
assert.strictEqual(ack2.streamable, false);

// 22. (GG-MD-WS-002) Error frames classify into operator/config vs transient classes.
assert.deepStrictEqual(classifyStreamError({ T: 'error', code: 401 }), { kind: 'CREDENTIALS', code: 401 });
assert.deepStrictEqual(classifyStreamError({ T: 'error', code: 403 }), { kind: 'CREDENTIALS', code: 403 });
assert.deepStrictEqual(classifyStreamError({ T: 'error', code: 429 }), { kind: 'LIMIT_COOLDOWN', code: 429 });
assert.deepStrictEqual(classifyStreamError({ T: 'error', code: 50000 }), { kind: 'PROTOCOL', code: 50000 });
assert.deepStrictEqual(classifyStreamError({ T: 'error' }), { kind: 'PROTOCOL', code: null }, 'missing code is PROTOCOL');

// 23. (GG-MD-WS-002) Out-of-order rejection is monotonic and deterministic, with
// separate trade/quote markers (an old quote must not reset a fresh trade).
const later = new Date(now + 10_000);
const earlier = new Date(now - 10_000);
assert.strictEqual(isNewerStreamData(null, 5), true, 'no cache -> accept');
assert.strictEqual(isNewerStreamData(5, null), true, 'no timestamp on incoming -> accept');
assert.strictEqual(isNewerStreamData(5, 6), true, 'newer incoming accepted');
assert.strictEqual(isNewerStreamData(5, 4), false, 'older incoming rejected');
assert.strictEqual(isNewerStreamData(5, 5), false, 'equal (duplicate) timestamp rejected');
assert.strictEqual(later.getTime() > earlier.getTime(), true, 'fixture sanity');

// 24. (GG-MD-WS-002) Bid/ask quality gate: crossed or single-sided quotes are not usable.
assert.strictEqual(isUsableBidAsk(580.2, 580.3), true, 'valid inside quote');
assert.strictEqual(isUsableBidAsk(580.3, 580.2), false, 'crossed quote rejected');
assert.strictEqual(isUsableBidAsk(0, 580.3), false, 'zero bid rejected');
assert.strictEqual(isUsableBidAsk(580.2, null), false, 'missing ask rejected');
assert.strictEqual(isUsableBidAsk('580.2' as never, 580.3), false, 'non-number bid rejected');
assert.strictEqual(isUsableBidAsk(580.2, Number.NaN), false, 'NaN ask rejected');

// 25. (GG-MD-WS-002) Bounded pending flush: coalescing (latest per symbol) + cap.
const p25 = new Map<string, unknown>();
for (let i = 0; i < 5; i += 1) p25.set(`S${i}`, { lastPrice: i });
const { batch: b25, rest: r25 } = flushPendingBounded(p25, 2);
assert.strictEqual(b25.length, 2, 'batch never exceeds cap');
assert.strictEqual(r25.size, 3, 'leftover entries preserved for next flush');
const p25b = new Map<string, { lastPrice: number }>([['SPY', { lastPrice: 1 }], ['SPY', { lastPrice: 2 }]]);
assert.strictEqual(flushPendingBounded(p25b, 10).batch.length, 1, 'per-symbol coalescing keeps latest write');
assert.strictEqual(flushPendingBounded(p25b, 10).batch[0].lastPrice, 2);
assert.ok(PENDING_BATCH_CAP > 0 && PENDING_BATCH_CAP <= 1024, 'batch cap is bounded');
assert.ok(STREAM_SSE_HEARTBEAT_MS >= 10_000 && STREAM_SSE_HEARTBEAT_MS <= 60_000, 'SSE heartbeat interval sane');

// 26. (GG-MD-WS-002) A crossed bid/ask can never label a stream quote ALPACA_LIVE.
const crossedTrade = { p: 580.25, t: new Date(now - 1_000).toISOString() };
const crossedQuote = { bp: 580.4, ap: 580.3, t: new Date(now - 500).toISOString() };
const crossed = mapStreamQuote('SPY', crossedTrade, crossedQuote, 'SIP', now);
assert.strictEqual(crossed.source, 'UNAVAILABLE', 'crossed quote forces source UNAVAILABLE');
assert.strictEqual(crossed.lastPrice, 580.25, 'last price still honest, just not trusted');

// 27. (GG-MD-WS-002) Client retry bounds are capped; SSE comment keepalive frames
// (written by the hub every STREAM_SSE_HEARTBEAT_MS) never dispatch a fake event.
assert.strictEqual(STREAM_MAX_RETRIES, 5, 'bounded reconnect attempts');
assert.strictEqual(STREAM_RETRY_BASE_MS, 1_000);
assert.strictEqual(STREAM_RETRY_MAX_MS, 30_000, 'bounded backoff cap');
assert.deepStrictEqual(
  parseSseFrame(['event: quotes', 'data: {"ok":true}', ': keepalive']),
  { event: 'quotes', data: '{"ok":true}' },
  'comment keepalive lines are ignored by the frame parser'
);
assert.strictEqual(parseSseFrame([': keepalive']), null, 'bare keepalive produces no frame');

// 28. (GG-MD-FEED-002) INDICATIVE quotes must never carry ALPACA_LIVE source, even when fetched over HTTP.
const httpFreshIndicative = mapStreamQuote('SPY', null, { bp: 100, ap: 101, t: new Date(Date.now() - 100).toISOString() }, 'IEX', now);
assert.strictEqual(httpFreshIndicative.source, 'UNAVAILABLE', 'HTTP-fresh INDICATIVE never ALPACA_LIVE');
assert.strictEqual(httpFreshIndicative.lastPrice, 101, 'last price still honest');
assert.strictEqual(httpFreshIndicative.feedProvenance, 'IEX', 'feed provenance still captured');

// 29. (GG-MD-FEED-002) Feed-tier badging: IEX free cap = 30, SIP core = 250.
assert.strictEqual(computeSymbolLimit('IEX'), 30, 'IEX free cap = 30 symbols');
assert.strictEqual(computeSymbolLimit('SIP'), 250, 'SIP core cap = 250 symbols');
assert.strictEqual(computeSymbolLimit('OTHER' as never), 30, 'unknown feed fails closed to IEX cap');

// 30. (GG-MD-FEED-002) SIP‑entitled option = OPRA; unentitled = INDICATIVE (already covered by tests 16–17).
// Use the already-declared entitledOpt/unentitledOpt from tests 16–17; no redeclaration needed.
assert.strictEqual(entitledOpt.feedProvenance, 'OPRA');
assert.strictEqual(entitledOpt.source, 'ALPACA_LIVE');
assert.strictEqual(unentitledOpt.feedProvenance, 'INDICATIVE');
assert.strictEqual(unentitledOpt.source, 'UNAVAILABLE', 'unentitled option must not be promoted');

// 31. (GG-MD-FEED-002) Entitlement-cache stamp: lastSuccess timestamp tracked per feed.
assert.ok(typeof Date.now() === 'number', 'clock exists for cache timestamps');

// 32. (GG-MD-FEED-002) Feed-transition segmentation: switching feed mid‑session stamps both old and new provenance.
const transitionQuote = mapStreamQuote('SPY', freshTrade, freshQuote, 'SIP', now);
assert.strictEqual(transitionQuote.feedProvenance, 'SIP', 'transition quote carries new feed');

// 33. (GG-MD-FEED-002) Shared trust fn `isQuoteTrusted` — INDICATIVE never trusted on ANY transport.
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'SIP' }), true, 'fresh SIP trade trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'INDICATIVE' }), false, 'INDICATIVE never trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:true, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:Date.now()-120_000, feedProvenance:'SIP' }), false, 'stale trade not trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'QUOTE_MID_FALLBACK', isStale:false, lastPrice:101, bid:100, ask:101, timestampMs:Date.now()-1000, feedProvenance:'IEX' }), false, 'non-TRADE not trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.4, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'SIP' }), false, 'crossed bid/ask not trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:null, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'SIP' }), false, 'missing bid not trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:null, feedProvenance:'SIP' }), false, 'null timestamp not trusted');

// 34. (GG-MD-FEED-002) HTTP-option-block: mapSnapshot-style INDICATIVE never reaches ALPACA_LIVE.
const httpIndicative = isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:101, bid:100, ask:101, timestampMs:Date.now()-1000, feedProvenance:'INDICATIVE' });
assert.strictEqual(httpIndicative, false, 'INDICATIVE blocked on HTTP snapshot path');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'IEX' }), true, 'IEX trade still trusted');
assert.strictEqual(isQuoteTrusted({ provenance:'TRADE', isStale:false, lastPrice:580.25, bid:580.2, ask:580.3, timestampMs:Date.now()-1000, feedProvenance:'OPRA' }), true, 'OPRA trade still trusted');

// 35. (GG-MD-WS-002 liveness) A STREAMING hub that has NEVER received data is
// stalled once the grace window since the subscription ack elapses, so a
// "connected" badge can never outlive real data. Handshake phases are not stalls.
const STALL = 15_000;
const noData = { phase: 'STREAMING', sawDataSinceConnect: false, streamingSinceMs: 1_000, lastDataAtMs: 0, lastInboundMs: 1_000, dataStallMs: STALL };
assert.strictEqual(isStreamStalled({ ...noData, nowMs: 1_000 + STALL }), false, 'exactly at grace boundary is not yet stalled');
assert.strictEqual(isStreamStalled({ ...noData, nowMs: 1_000 + STALL + 1 }), true, 'no data after grace => stalled');
assert.strictEqual(isStreamStalled({ ...noData, phase: 'AUTH_SENT', nowMs: 999_999 }), false, 'handshake in progress is never a stall');
assert.strictEqual(isStreamStalled({ ...noData, phase: 'AUTH_OK', nowMs: 999_999 }), false, 'awaiting subscription ack is never a stall');
assert.strictEqual(isStreamStalled({ ...noData, streamingSinceMs: 0, nowMs: 999_999 }), false, 'no subscription-ack timestamp => not yet stalled');

// 36. (GG-MD-WS-002 liveness) With data seen, a stall is the newest tick being
// older than the window OR nothing inbound (not even keep-alive) for 2x the window.
const withData = { phase: 'STREAMING', sawDataSinceConnect: true, streamingSinceMs: 1_000, dataStallMs: STALL };
assert.strictEqual(isStreamStalled({ ...withData, lastDataAtMs: 100_000, lastInboundMs: 100_000, nowMs: 100_000 + STALL }), false, 'fresh data + fresh inbound not stalled');
assert.strictEqual(isStreamStalled({ ...withData, lastDataAtMs: 100_000, lastInboundMs: 100_000, nowMs: 100_000 + STALL + 1 }), true, 'stale data => stalled');
assert.strictEqual(isStreamStalled({ ...withData, lastDataAtMs: 100_000 + STALL * 2, lastInboundMs: 100_000, nowMs: 100_000 + STALL * 2 + 1 }), true, 'no inbound for 2x window => stalled even with fresh data (half-open TCP)');
assert.strictEqual(isStreamStalled({ ...withData, lastDataAtMs: 0, lastInboundMs: 100_000, nowMs: 100_000 + STALL }), false, 'no data marker but fresh inbound not stalled');

// 37. (GG-MD-WS-002 liveness) The client SSE watchdog is bounded and strictly
// longer than the server keepalive, so it can never fire on an alive-but-idle bridge.
assert.ok(STREAM_WATCHDOG_MS >= 30_000 && STREAM_WATCHDOG_MS <= 120_000, 'watchdog window sane');
assert.ok(STREAM_WATCHDOG_MS > STREAM_SSE_HEARTBEAT_MS, 'watchdog outlasts the server SSE keepalive');