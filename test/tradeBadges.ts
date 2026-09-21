import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deriveActivePositionBadges, deriveClosedTradeBadges } from '../src/components/positions/TradeBadges';
import type { ActivePosition } from '../src/types';
import type { QuantTradeRecord } from '../src/utils/quantMemory';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  void name;
}

const NOW = 1_000_000_000;

const verifiedShadowPos = {
  mode: 'SHADOW',
  quoteSource: 'ALPACA_LIVE',
  instrumentToken: 'tok-1',
  exitInstrumentToken: 'tok-1',
  lotSizeAtEntry: 1,
  quantity: 10,
  bidPriceAtEntry: 99.5,
  askPriceAtEntry: 100,
  executableDepthAtEntry: 50,
  entryQuoteTimestampMs: NOW - 3_000,
  openedAtMs: NOW - 2_000,
  entryPrice: 100,
  currentPrice: 101,
  origin: 'AUTO',
  entryTimeContext: { marketRegime: 'BULLISH_TREND' }
} as unknown as ActivePosition;

check('open verified shadow AUTO with known regime is learning-eligible', () => {
  const badges = deriveActivePositionBadges(verifiedShadowPos, NOW);
  assert.equal(badges.verifiedShadow, true);
  assert.equal(badges.learningEligible, true);
  assert.equal(badges.marketRegime, 'BULLISH_TREND');
});

check('open position without live quote source is not verified shadow', () => {
  const badges = deriveActivePositionBadges(
    { ...verifiedShadowPos, quoteSource: 'SHADOW_SIMULATED' } as unknown as ActivePosition,
    NOW
  );
  assert.equal(badges.verifiedShadow, false);
  assert.equal(badges.learningEligible, false);
});

check('UNKNOWN regime is hidden and never learning-eligible', () => {
  const badges = deriveActivePositionBadges(
    { ...verifiedShadowPos, entryTimeContext: { marketRegime: 'UNKNOWN' } } as unknown as ActivePosition,
    NOW
  );
  assert.equal(badges.verifiedShadow, true);
  assert.equal(badges.marketRegime, undefined);
  assert.equal(badges.learningEligible, false);
});

check('verified MANUAL shadow is still learning-eligible', () => {
  const badges = deriveActivePositionBadges(
    { ...verifiedShadowPos, origin: 'MANUAL' } as unknown as ActivePosition,
    NOW
  );
  assert.equal(badges.learningEligible, true);
});

const verifiedClosedTrade = {
  tradingMode: 'SHADOW',
  verificationStatus: 'VERIFIED_SHADOW',
  origin: 'AUTO',
  entryTimeContext: { marketRegime: 'BEARISH_TREND' }
} as unknown as QuantTradeRecord;

check('closed VERIFIED_SHADOW AUTO trade is learning-eligible', () => {
  const badges = deriveClosedTradeBadges(verifiedClosedTrade);
  assert.equal(badges.verifiedShadow, true);
  assert.equal(badges.learningEligible, true);
  assert.equal(badges.marketRegime, 'BEARISH_TREND');
});

check('closed ESTIMATED shadow trade is not labelled verified', () => {
  const badges = deriveClosedTradeBadges(
    { ...verifiedClosedTrade, verificationStatus: 'ESTIMATED' } as unknown as QuantTradeRecord
  );
  assert.equal(badges.verifiedShadow, false);
  assert.equal(badges.learningEligible, false);
});

const badgeSrc = fs.readFileSync('src/components/positions/TradeBadges.tsx', 'utf8');
const positionsTable = fs.readFileSync('src/components/positions/PositionsTable.tsx', 'utf8');
const closedTable = fs.readFileSync('src/components/positions/ClosedTradesTable.tsx', 'utf8');

check('TradeBadges renders the learning-eligibility badge', () => {
  assert.match(badgeSrc, /Learning: Eligible/);
});

check('PositionsTable upgrades verified shadow to its own badge and renders TradeBadges', () => {
  assert.match(positionsTable, /Verified Shadow/);
  assert.match(positionsTable, /<TradeBadges model=\{badges\} \/>/);
});

check('ClosedTradesTable renders TradeBadges', () => {
  assert.match(closedTable, /<TradeBadges model=\{badges\}/);
});

console.log(`Trade badges: ${passed} tests passed, 0 failed, 0 skipped.`);
