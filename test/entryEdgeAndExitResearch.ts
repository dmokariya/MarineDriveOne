import assert from 'node:assert/strict';
import { buildEntryEdgeObservation } from '../src/utils/entryEdgeResearch.js';
import { compareExitPolicies } from '../src/utils/entryExitReplay.js';
const t0=1_700_000_000_000;
const replay:any={id:'r1',signalId:'s1',strategyVersion:'TEST',symbol:'SPY',direction:'BUY',entryPrice:100,timestampMs:t0,observedTicks:[{timestampMs:t0,price:100,pnlPct:0},{timestampMs:t0+5*60000,price:102,pnlPct:2},{timestampMs:t0+15*60000,price:99,pnlPct:-1},{timestampMs:t0+30*60000,price:103,pnlPct:3}]};
const e=buildEntryEdgeObservation(replay)!;assert.equal(e.mfePct,3);assert.equal(e.maePct,-1);assert.equal(e.forward[0].directionalReturnPct,2);assert.equal(e.forward[3].status,'UNAVAILABLE');
const cmp=compareExitPolicies({tradeId:'x',direction:'BUY',entryPrice:100,initialRisk:2,entryTimestampMs:t0,atr:1,samples:[{timestampMs:t0+5*60000,price:102},{timestampMs:t0+15*60000,price:104},{timestampMs:t0+30*60000,price:103}],quantity:1,estimatedRoundTripCost:.1});
assert.equal(cmp.researchOnly,true);assert.equal(cmp.mayAlterTrading,false);assert.ok(cmp.results.FIXED_2R);assert.ok(cmp.results.ATR_1_5);assert.ok(cmp.results.TIME_15M);assert.ok(cmp.bestPolicy);
console.log('entry/exit research expansion tests passed');
