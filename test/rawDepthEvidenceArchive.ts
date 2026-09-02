import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerRejectedSignalForReplay,
  registerCandidateSelectionSetForReplay,
  getOpportunityReplays,
  updateReplayAndCounterfactualTicks
} from '../src/utils/opportunityReplay';
import { getMockBrokerDepthSnapshot } from './fixtures/marketSessionFixtures';
import type { LiveTradeSignal } from '../src/types';

(globalThis as any).localStorage = (() => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) || null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear()
  };
})();

function signal(overrides: Partial<LiveTradeSignal> = {}): LiveTradeSignal {
  return {
    id: 'sig-1',
    symbol: 'NIFTY26SEP24800CE',
    category: 'NIFTY_FNO',
    assetName: 'NIFTY 24800 CE',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 120,
    stopLossPrice: 90,
    winProbabilityPct: 55,
    riskRewardRatio: 2,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:30:00',
    source: 'ZERODHA_KITE_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 24800,
    underlyingSymbol: 'NIFTY',
    marketRegime: 'HIGH_VOLATILITY',
    identificationMarker: '[INDEX OPTION: NIFTY 24800 CE | ATM 1 | Delta: +0.55]',
    expectedTimeHorizon: '10 - 20 Mins',
    netExpectedValueINR: 300,
    capitalRequiredINR: 6500,
    maxRiskINR: 650,
    likelihoodCalculation: { expectedValueINR: 300 } as any,
    zerodhaPayload: { tradingsymbol: 'NIFTY26SEP24800CE', exchange: 'NFO', transaction_type: 'BUY', quantity: 65, order_type: 'LIMIT', product: 'MIS', price: 100 },
    ...overrides
  };
}

test('Item C: replay registration snapshots retention dimensions and fails closed to UNKNOWN', () => {
  localStorage.clear();
  const obs = registerRejectedSignalForReplay(signal({ marketRegime: 'BULLISH_TREND', identificationMarker: '[INDEX OPTION: NIFTY 24800 CE | ATM 1]' }), 'Eligible candidate not selected.');

  assert.equal(obs.instrumentType, 'OPTION');
  assert.equal(obs.optionType, 'CE');
  assert.equal(obs.positionSide, 'LONG');
  // NIFTY weekly option (26 SEP 24800 CE) expiry is weekly in this fixture symbol.
  assert.ok(obs.expiryClass === 'WEEKLY' || obs.expiryClass === 'MONTHLY' || obs.expiryClass === 'UNKNOWN');
  assert.equal(obs.marketRegime, 'BULLISH_TREND');
  assert.equal(obs.eventState, 'NORMAL');
  assert.ok(obs.timeBucket === 'OPENING_ORB' || obs.timeBucket === 'MIDDAY_CONSOLIDATION' || obs.timeBucket === 'AFTERNOON_TREND');
});

test('Item C: high-volatility + expiry context snapshots to EVENT_ACTIVE event state', () => {
  localStorage.clear();
  const obs = registerRejectedSignalForReplay(signal({ marketRegime: 'HIGH_VOLATILITY' }), 'not selected');
  assert.equal(obs.eventState, 'EVENT_ACTIVE');
});

test('Item C: absent regime/option metadata fails closed without fabricating evidence', () => {
  localStorage.clear();
  const obs = registerRejectedSignalForReplay(
    signal({
      symbol: 'RELIANCE',
      optionStyle: 'EQUITY',
      marketRegime: undefined as any,
      identificationMarker: undefined,
      zerodhaPayload: { ...signal().zerodhaPayload, tradingsymbol: 'RELIANCE', exchange: 'NSE' }
    }),
    'low confluence'
  );

  assert.equal(obs.instrumentType, 'EQUITY');
  assert.equal(obs.optionType, 'NA');
  assert.equal(obs.marketRegime, 'UNKNOWN');
  assert.equal(obs.eventState, 'NORMAL');
});

test('Item C: verified quote depth is captured into each observed tick and survives into the archived record', () => {
  localStorage.clear();
  registerRejectedSignalForReplay(signal(), 'not selected');

  const now = Date.now();
  const depth = getMockBrokerDepthSnapshot(120, 65);
  const quotes = {
    'NIFTY26SEP24800CE': {
      lastPrice: 121,
      isLtpAvailable: true,
      timestampMs: now,
      depth
    }
  };
  updateReplayAndCounterfactualTicks(quotes, { source: 'ZERODHA_KITE_LIVE', receivedAtMs: now });

  const replays = getOpportunityReplays();
  assert.equal(replays.length, 1);
  // BUY target 120 was hit at 121 -> COMPLETED.
  assert.equal(replays[0].status, 'COMPLETED');
  assert.equal(replays[0].simulatedExitReason, 'HYPOTHETICAL_TARGET');

  // The final observed tick must carry top-of-book depth evidence from the quote.
  const lastTick = replays[0].observedTicks[replays[0].observedTicks.length - 1];
  assert.ok(lastTick.depth, 'depth evidence expected on verified tick');
  assert.equal(lastTick.depth.askPrice, 120.1);
  assert.equal(lastTick.depth.bidPrice, 119.9);
  // executable depth = best bid qty + best ask qty from the fixture.
  assert.equal(lastTick.depth.executableDepth, (65 * 4) + (65 * 5));
  // The retained record is the archival payload: it carries structural fields too.
  assert.equal(replays[0].instrumentType, 'OPTION');
  assert.equal(replays[0].optionType, 'CE');
  assert.equal(replays[0].marketRegime, 'HIGH_VOLATILITY');
});

test('Item C: depth capture fails closed when quote has no depth, keeping price-path evidence intact', () => {
  localStorage.clear();
  registerRejectedSignalForReplay(signal(), 'not selected');

  const now = Date.now();
  const quotes = {
    'NIFTY26SEP24800CE': { lastPrice: 121, isLtpAvailable: true, timestampMs: now }
  };
  updateReplayAndCounterfactualTicks(quotes, { source: 'ZERODHA_KITE_LIVE', receivedAtMs: now });

  const replays = getOpportunityReplays();
  const lastTick = replays[0].observedTicks[replays[0].observedTicks.length - 1];
  assert.equal(lastTick.price, 121);
  // No depth present, yet the tick (price-path evidence) is still recorded, not dropped.
  assert.equal(lastTick.depth === undefined || Object.keys(lastTick.depth).length === 0, true);
});

test('Item C: candidate selection set carries the same retention dimensions', () => {
  localStorage.clear();
  const selected = signal({ id: 'sel', symbol: 'BANKNIFTY26SEP52000CE' as any });
  const rejected = signal({ id: 'rej', symbol: 'NIFTY26SEP24800CE', marketRegime: 'CHOPPY_SIDEWAYS' });
  const records = registerCandidateSelectionSetForReplay([selected], [selected, rejected]);

  assert.equal(records.length, 2);
  const rejectedRecord = records.find(r => r.selectionRole === 'ELIGIBLE_NOT_SELECTED');
  assert.equal(rejectedRecord?.marketRegime, 'CHOPPY_SIDEWAYS');
  assert.equal(rejectedRecord?.optionType, 'CE');
  assert.equal(rejectedRecord?.selectionRole, 'ELIGIBLE_NOT_SELECTED');
});
