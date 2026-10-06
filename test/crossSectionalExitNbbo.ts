import assert from 'node:assert/strict';
import { mapAlpacaOptionSnapshot } from '../server/alpacaQuoteMapping.js';
import { prepareShadowPositionExit } from '../src/utils/shadowExecutionPreparation.js';
import { validateShadowEvidenceProof } from '../server/tradeEvidenceStore.js';
import type { ActivePosition } from '../src/types.js';
import type { DbEmpiricalOutcome } from '../server/tradeEvidenceStore.js';

// MD-XSECT-EXIT-01: a fresh, two-sided, size-backed OPRA NBBO may serve as EXIT
// evidence for an illiquid option whose last trade is stale. It must NOT relax
// entry trust (source stays UNAVAILABLE).

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

function optionSnapshot(over: { staleTradeMs?: number; quoteMsAgo?: number; entitlement?: boolean; bid?: number; ask?: number; bidSize?: number; askSize?: number } = {}) {
  const staleTradeMs = over.staleTradeMs ?? 30 * 60_000;
  const quoteMsAgo = over.quoteMsAgo ?? 500;
  const raw = {
    latestTrade: { p: 5.0, t: iso(staleTradeMs) },
    latestQuote: {
      bp: over.bid ?? 5.2,
      ap: over.ask ?? 5.25,
      bs: over.bidSize ?? 40,
      as: over.askSize ?? 45,
      t: iso(quoteMsAgo)
    },
    dailyBar: { c: 5.0, o: 4.9, h: 5.3, l: 4.8, v: 12 },
    prevDailyBar: { c: 4.9 }
  };
  return mapAlpacaOptionSnapshot('SPY260116C00580000', raw, 'IEX', over.entitlement ?? true, 500);
}

// 1. Stale trade + fresh two-sided NBBO (entitled) -> nbboTrusted, but source unchanged.
const mapped = optionSnapshot();
assert.equal(mapped.nbboTrusted, true, 'fresh two-sided OPRA NBBO is marked');
assert.equal(mapped.source, 'UNAVAILABLE', 'entry trust is NOT relaxed by the NBBO marker');
assert.ok(typeof mapped.nbboTimestampMs === 'number' && now - mapped.nbboTimestampMs < 10_000);

// 2. Not entitled -> no NBBO trust.
assert.equal(optionSnapshot({ entitlement: false }).nbboTrusted, false);

// 3. One-sided / crossed -> no NBBO trust.
assert.equal(optionSnapshot({ bid: 0 }).nbboTrusted, false);
assert.equal(optionSnapshot({ bid: 5.3, ask: 5.25 }).nbboTrusted, false);
assert.equal(optionSnapshot({ bidSize: 0 }).nbboTrusted, false);

// 4. Stale NBBO -> no NBBO trust.
assert.equal(optionSnapshot({ quoteMsAgo: 120_000 }).nbboTrusted, false);

function optionPos(over: Partial<ActivePosition> = {}): ActivePosition {
  return {
    id: 'pos_xsec_1',
    orderId: 'SHD_xsec_1',
    symbol: 'SPY260116C00580000',
    tradingsymbol: 'SPY260116C00580000',
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 100,
    lotSizeAtEntry: 100,
    instrumentToken: 'SPY260116C00580000',
    entryPrice: 5.0,
    currentPrice: 5.0,
    mode: 'SHADOW',
    quoteSource: 'ALPACA_LIVE',
    ...over
  } as ActivePosition;
}

function nbboQuote(over: Record<string, unknown> = {}) {
  return {
    source: 'UNAVAILABLE',
    isLtpAvailable: false,
    isStale: true,
    instrumentToken: 'SPY260116C00580000',
    lotSize: 100,
    lastPrice: 5.0,
    timestampMs: now - 30 * 60_000,
    nbboTrusted: true,
    nbboTimestampMs: now - 500,
    volume: 12,
    depth: {
      buy: [{ price: 5.2, quantity: 40 }],
      sell: [{ price: 5.25, quantity: 45 }]
    },
    ...over
  };
}

// 5. Exit-only opt-in: without the flag the stale-trade/quote is blocked (legacy behaviour preserved).
const legacyBlocked = prepareShadowPositionExit(optionPos(), nbboQuote(), undefined, now);
assert.equal(legacyBlocked.approved, false, 'no NBBO exit unless explicitly opted in');

// 6. Opted-in NBBO exit is approved at the executable side, stamped NBBO.
const nbboExit = prepareShadowPositionExit(optionPos(), nbboQuote(), undefined, now, { allowNbboExit: true });
assert.equal(nbboExit.approved, true);
assert.equal(nbboExit.hasVerifiedExitEvidence, true);
assert.equal(nbboExit.executableExitPrice, 5.2, 'a long exits at the bid');
assert.equal(nbboExit.executableDepthAtExit, 4000, 'NBBO depth scaled to shares (40 contracts x 100)');
assert.equal(nbboExit.exitQuoteProvenance, 'NBBO');

// 7. Short exits at the ask.
const shortExit = prepareShadowPositionExit(optionPos({ direction: 'SELL' }), nbboQuote(), undefined, now, { allowNbboExit: true });
assert.equal(shortExit.approved, true);
assert.equal(shortExit.executableExitPrice, 5.25, 'a short exits at the ask');

// 8. Not opted in / not trusted -> blocked; insufficient NBBO depth -> blocked.
assert.equal(prepareShadowPositionExit(optionPos(), nbboQuote({ nbboTrusted: false }), undefined, now, { allowNbboExit: true }).approved, false);
assert.equal(prepareShadowPositionExit(optionPos(), nbboQuote({ depth: { buy: [{ price: 5.2, quantity: 0 }], sell: [{ price: 5.25, quantity: 45 }] } }), undefined, now, { allowNbboExit: true }).approved, false);
assert.equal(prepareShadowPositionExit(optionPos(), nbboQuote({ nbboTimestampMs: now - 120_000 }), undefined, now, { allowNbboExit: true }).approved, false, 'stale NBBO cannot close');

// 9. The NBBO-derived exit evidence verifies as a trusted outcome.
const openedAtMs = now - 60_000;
const outcome: DbEmpiricalOutcome = {
  id: 'xsec-nbbo-1',
  tradingMode: 'SHADOW',
  isExecutionVerified: true,
  quoteSource: 'ALPACA_LIVE',
  depthAvailable: true,
  executionQuality: 'VERIFIED_SHADOW',
  strategyVersion: 'ORB_BREAKOUT_V1',
  symbol: 'SPY260116C00580000',
  category: 'STOCK_FNO',
  marketRegime: 'BULLISH_TREND',
  timeBucket: 'MIDDAY_CONSOLIDATION',
  entryPrice: 5.05,
  exitPrice: 5.2,
  quantity: 100,
  grossPnlUSD: 15,
  netPnlUSD: 14,
  rMultiple: 1,
  costsUSD: 1,
  result: 'WIN',
  timestampMs: now,
  evidenceProof: {
    direction: 'BUY',
    openedAtMs,
    instrumentToken: 'SPY260116C00580000',
    exitInstrumentToken: 'SPY260116C00580000',
    lotSizeAtEntry: 100,
    bidPriceAtEntry: 5.0,
    askPriceAtEntry: 5.05,
    executableDepthAtEntry: 5000,
    bidPriceAtExit: 5.2,
    askPriceAtExit: 5.25,
    executableDepthAtExit: 4000,
    entryQuoteTimestampMs: openedAtMs - 1000,
    exitQuoteTimestampMs: now - 500,
    entryDepth: [{ price: 5.05, quantity: 50 }],
    exitDepth: [{ price: 5.2, quantity: 40 }]
  }
};
assert.equal(validateShadowEvidenceProof(outcome), true, 'NBBO-derived exit evidence satisfies the trusted proof gate');

console.log('crossSectionalExitNbbo tests passed');
