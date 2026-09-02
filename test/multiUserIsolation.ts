import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initRiskStore,
  getRiskState,
  setServerKillSwitch,
  updateRiskParameters,
  recordTradeResult,
  resetRiskStateToDayOne
} from '../server/riskStore.js';
import {
  initTradeEvidenceStore,
  recordOutcomeToDb,
  getOutcomesFromDb,
  clearOutcomesDb
} from '../server/tradeEvidenceStore.js';

test('Multi-User Risk Store Isolation: independent kill-switches and daily P&L', () => {
  initRiskStore();

  const userA = 'user_alpha@example.com';
  const userB = 'user_beta@example.com';

  // 1. Initially both users start with default clean state
  const stateA0 = getRiskState(userA);
  const stateB0 = getRiskState(userB);

  assert.equal(stateA0.isServerKillSwitchActive, false);
  assert.equal(stateB0.isServerKillSwitchActive, false);
  assert.equal(stateA0.dailyRealizedPnlINR, 0);
  assert.equal(stateB0.dailyRealizedPnlINR, 0);

  // 2. User A toggles Kill Switch; User B must remain inactive
  setServerKillSwitch(true, 'User A Stop Loss Breach', userA);

  const stateA1 = getRiskState(userA);
  const stateB1 = getRiskState(userB);

  assert.equal(stateA1.isServerKillSwitchActive, true);
  assert.equal(stateA1.killSwitchReason, 'User A Stop Loss Breach');
  assert.equal(stateB1.isServerKillSwitchActive, false);
  assert.equal(stateB1.killSwitchReason, '');

  // 3. User B records a winning trade, User A records a loss
  recordTradeResult(2500, userB);
  recordTradeResult(-1200, userA);

  const stateA2 = getRiskState(userA);
  const stateB2 = getRiskState(userB);

  assert.equal(stateA2.dailyRealizedPnlINR, -1200);
  assert.equal(stateA2.consecutiveLossCount, 1);

  assert.equal(stateB2.dailyRealizedPnlINR, 2500);
  assert.equal(stateB2.consecutiveLossCount, 0);

  // 4. Updating risk params for User A does not overwrite User B
  updateRiskParameters({ accountEquity: 250000, riskPerTradePct: 1.0 }, userA);

  const stateA3 = getRiskState(userA);
  const stateB3 = getRiskState(userB);

  assert.equal(stateA3.accountEquity, 250000);
  assert.equal(stateA3.riskPerTradePct, 1.0);

  assert.equal(stateB3.accountEquity, 100000);
  assert.equal(stateB3.riskPerTradePct, 0.5);

  // 5. Global master kill switch engages halt across all users
  setServerKillSwitch(true, 'Global Exchange Outage', undefined, true);

  const stateA4 = getRiskState(userA);
  const stateB4 = getRiskState(userB);

  assert.equal(stateA4.isServerKillSwitchActive, true);
  assert.equal(stateB4.isServerKillSwitchActive, true);

  // Disengage global master kill switch
  setServerKillSwitch(false, '', undefined, true);

  const stateA5 = getRiskState(userA);
  const stateB5 = getRiskState(userB);

  assert.equal(stateA5.isServerKillSwitchActive, true); // User A's own kill switch was on
  assert.equal(stateB5.isServerKillSwitchActive, false); // User B's own kill switch was off
});

test('Multi-User Trade Evidence SQLite Isolation: partitioned trade queries', async () => {
  await initTradeEvidenceStore();
  clearOutcomesDb();

  const userA = 'trader_one@fund.in';
  const userB = 'trader_two@fund.in';

  // Insert outcome for User A
  const outcomeA = {
    id: 'TRADE_A_001',
    userId: userA,
    symbol: 'NIFTY26AUG24800CE',
    category: 'INDEX_FNO',
    tradingMode: 'SHADOW',
    strategyVersion: 'ORB_BREAKOUT_V1',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 120,
    exitPrice: 150,
    quantity: 65,
    grossPnlINR: 1950,
    netPnlINR: 1900,
    costsINR: 50,
    rMultiple: 2.5,
    result: 'WIN' as const,
    timestampMs: Date.now()
  };

  // Insert outcome for User B
  const outcomeB = {
    id: 'TRADE_B_001',
    userId: userB,
    symbol: 'BANKNIFTY26AUG51200PE',
    category: 'INDEX_FNO',
    tradingMode: 'SHADOW',
    strategyVersion: 'EMA_CROSS_V1',
    marketRegime: 'BEARISH_TREND',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 210,
    exitPrice: 190,
    quantity: 15,
    grossPnlINR: -300,
    netPnlINR: -340,
    costsINR: 40,
    rMultiple: -1.0,
    result: 'LOSS' as const,
    timestampMs: Date.now()
  };

  recordOutcomeToDb(outcomeA as any);
  recordOutcomeToDb(outcomeB as any);

  // Query User A trades
  const outcomesUserA = getOutcomesFromDb({ userId: userA });
  assert.equal(outcomesUserA.length, 1);
  assert.equal(outcomesUserA[0].id, 'TRADE_A_001');
  assert.equal(outcomesUserA[0].userId, userA);
  assert.equal(outcomesUserA[0].symbol, 'NIFTY26AUG24800CE');

  // Query User B trades
  const outcomesUserB = getOutcomesFromDb({ userId: userB });
  assert.equal(outcomesUserB.length, 1);
  assert.equal(outcomesUserB[0].id, 'TRADE_B_001');
  assert.equal(outcomesUserB[0].userId, userB);
  assert.equal(outcomesUserB[0].symbol, 'BANKNIFTY26AUG51200PE');

  // Query all users
  const outcomesAll = getOutcomesFromDb();
  assert.equal(outcomesAll.length, 2);
});
