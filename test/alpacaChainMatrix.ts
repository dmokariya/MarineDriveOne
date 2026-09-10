import assert from 'node:assert/strict';
import {
  selectChainExpiration,
  selectAtmStrikes,
  buildChainMatrix,
  fmtChainNum,
  type AlpacaChainContract,
  type AlpacaChainQuote
} from '../src/utils/alpacaChainMatrix.js';

// GGMD-27: chain matrix derives ONLY from real Alpaca contracts/snapshots.

const call = (over: Partial<AlpacaChainContract> = {}): AlpacaChainContract => ({
  id: 'SPY260116C00600000',
  tradingsymbol: 'SPY $600 Call Jan 16 2026',
  optionType: 'call',
  strikePrice: 600,
  expirationDate: '2026-01-16',
  tradable: true,
  openInterest: 100,
  ...over
});

const liveQuote = (over: Partial<AlpacaChainQuote> = {}): AlpacaChainQuote => ({
  symbol: 'SPY260116C00600000',
  lastPrice: 5.25,
  bid: 5.2,
  ask: 5.3,
  volume: 1200,
  source: 'ALPACA_LIVE',
  greeks: { delta: 0.52, theta: -0.04, iv: 0.22 },
  ...over
});

// 1. Expiration selection skips past/expired dates, picks nearest tradeable.
const past = call({ id: 'A', expirationDate: '2020-01-17' });
const near = call({ id: 'B', expirationDate: '2026-01-16' });
const far = call({ id: 'C', expirationDate: '2026-02-20', optionType: 'put' });
assert.equal(selectChainExpiration([past, near], [far], '2026-01-02'), '2026-01-16');
assert.equal(selectChainExpiration([past], [], '2026-01-02'), null, 'no future expiry -> null');
assert.equal(selectChainExpiration([near], [], '2027-01-01'), null, 'all expired -> null');
assert.equal(
  selectChainExpiration([{ ...near, tradable: false }], [], '2026-01-02'),
  null,
  'untradable contracts never selected'
);

// 2. ATM windowing centers and clamps.
assert.deepEqual(selectAtmStrikes([590, 595, 600, 605, 610], 600, 3), [595, 600, 605]);
assert.deepEqual(selectAtmStrikes([590, 595], 600, 7), [590, 595], 'clamped when fewer than requested');
assert.deepEqual(selectAtmStrikes([], 600, 7), [], 'empty universe -> empty');
assert.deepEqual(selectAtmStrikes([590, 595, 600], 1, 3), [590, 595, 600], 'far spot clamps to edge');

// 3. Matrix build: OI/PCR/max-pain from present data only.
const puts = [
  { ...call({ id: 'P1', optionType: 'put', strikePrice: 595, openInterest: 50 }) },
  { ...call({ id: 'P2', optionType: 'put', strikePrice: 600, openInterest: 150 }) }
];
const calls = [
  { ...call({ id: 'C1', strikePrice: 595, openInterest: 100 }) },
  { ...call({ id: 'C2', strikePrice: 600, openInterest: 100 }) }
];
const quotes = new Map<string, AlpacaChainQuote>([
  ['C1', liveQuote({ symbol: 'C1', lastPrice: 8.1, bid: 8.0, ask: 8.2 })],
  ['C2', liveQuote({ symbol: 'C2', lastPrice: 5.25, bid: 5.2, ask: 5.3 })],
  ['P1', liveQuote({ symbol: 'P1', lastPrice: 4.1, bid: 4.0, ask: 4.2 })],
  ['P2', liveQuote({ symbol: 'P2', lastPrice: 6.0, bid: 5.9, ask: 6.1 })]
]);
const m = buildChainMatrix('SPY', 600, '2026-01-16', calls, puts, quotes, 7);
assert.equal(m.strikes.length, 2);
assert.equal(m.atmStrike, 600);
assert.equal(m.totalCeOi, 200);
assert.equal(m.totalPeOi, 200);
assert.equal(m.pcrRatio, 1);
assert.equal(m.sentiment, 'MODERATE_BULLISH');
assert.equal(m.isLiveFeedActive, true);
assert.equal(m.strikes[1].ce.ltp, 5.25);
assert.equal(m.strikes[1].ce.ivPct, 22, 'decimal IV renders as percent');
assert.equal(m.strikes[1].ce.delta, 0.52);

// 4. Unentitled/stale quotes never verify; numbers stay honest zeros.
const indicative = new Map<string, AlpacaChainQuote>([
  ['C1', liveQuote({ symbol: 'C1', source: 'UNAVAILABLE' })]
]);
const m2 = buildChainMatrix('SPY', 600, '2026-01-16', [calls[0]], [], indicative, 7);
assert.equal(m2.strikes[0].ce.isLiveVerified, false);
assert.equal(m2.strikes[0].ce.ltp, 0, 'unverified leg keeps honest zero, never a stale price');
assert.equal(m2.isLiveFeedActive, false);
const crossed = new Map<string, AlpacaChainQuote>([
  ['C1', liveQuote({ symbol: 'C1', bid: 8.3, ask: 8.2 })]
]);
assert.equal(
  buildChainMatrix('SPY', 600, '2026-01-16', [calls[0]], [], crossed, 7).strikes[0].ce.isLiveVerified,
  false,
  'crossed bid/ask never verifies'
);

// 5. Empty chain yields an explicit empty matrix, never a crash.
const empty = buildChainMatrix('SPY', 600, '2026-01-16', [], [], new Map(), 7);
assert.deepEqual(empty.strikes, []);
assert.equal(empty.isLiveFeedActive, false);
assert.equal(empty.pcrRatio, 0);
assert.equal(empty.sentiment, 'NEUTRAL');

// 6. Formatter never throws on missing data.
assert.equal(fmtChainNum(600), '600');
assert.equal(fmtChainNum(5.25, 2), '5.25');
assert.equal(fmtChainNum(undefined), '—');
assert.equal(fmtChainNum(Number.NaN), '—');
assert.equal(fmtChainNum(null), '—');
