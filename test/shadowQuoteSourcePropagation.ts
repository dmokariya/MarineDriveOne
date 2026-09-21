import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepareShadowPositionEntry } from '../src/utils/shadowExecutionPreparation';

const NOW = 2_000_000;
const liveQuote = {
  lastPrice: 100.5,
  source: 'ALPACA_LIVE',
  instrumentToken: 12345,
  lotSize: 25,
  timestampMs: NOW - 500,
  volume: 10_000,
  oi: 50_000,
  depth: {
    buy: [{ price: 100, quantity: 100, orders: 4 }],
    sell: [{ price: 101, quantity: 100, orders: 5 }]
  }
};

const signal = {
  direction: 'BUY',
  optionStyle: 'EQUITY',
  stopLossPrice: 99,
  targetPrice: 104,
  zerodhaPayload: { quantity: 25, tradingsymbol: 'SPY', exchange: 'NYSE' }
} as any;

let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed += 1;
  void name;
}

check('approved live quote records the real ALPACA_LIVE source', () => {
  const prep = prepareShadowPositionEntry(signal, liveQuote, NOW);
  assert.equal(prep.approved, true);
  assert.equal(prep.quoteSource, 'ALPACA_LIVE');
});

check('a non-live quote source fails closed to SHADOW_SIMULATED', () => {
  const prep = prepareShadowPositionEntry(signal, { ...liveQuote, source: 'UNAVAILABLE' }, NOW);
  assert.equal(prep.quoteSource, 'SHADOW_SIMULATED');
});

check('a missing quote source fails closed to SHADOW_SIMULATED', () => {
  const prep = prepareShadowPositionEntry(signal, { ...liveQuote, source: undefined }, NOW);
  assert.equal(prep.quoteSource, 'SHADOW_SIMULATED');
});

const positionManager = fs.readFileSync('src/hooks/usePositionManager.ts', 'utf8');
const serverExecutor = fs.readFileSync('server/autoTraderExecutor.ts', 'utf8');

check('browser shadow path no longer hardcodes quoteSource', () => {
  assert.doesNotMatch(positionManager, /quoteSource: 'ALPACA_LIVE'/);
  assert.match(positionManager, /quoteSource: prep\.quoteSource/);
});

check('server shadow path derives quoteSource from the prep and the position', () => {
  assert.doesNotMatch(serverExecutor, /quoteSource: 'ALPACA_LIVE'/);
  assert.match(serverExecutor, /quoteSource: prep\.quoteSource/);
  assert.match(serverExecutor, /quoteSource: position\.quoteSource \|\| 'SHADOW_SIMULATED'/);
});

console.log(`Shadow quote-source propagation: ${passed} tests passed, 0 failed, 0 skipped.`);
