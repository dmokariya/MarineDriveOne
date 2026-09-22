import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readReconciliationResponse, reconciliationAllowsLive, failedReconciliation } from '../src/utils/reconciliationHealth.js';
import { performanceEvidence } from '../src/utils/performanceEvidence.js';
import { auditLearning, evaluatePredictionHoldout } from '../src/utils/learningAudit.js';
import { canonicalMarketSymbol, freshMarketQuote, buildLiveRibbonItems } from '../src/utils/liveMarketPresentation.js';
import { depthFill } from '../src/utils/depthFill.js';
import { evaluateExecutionQuoteEligibility } from '../src/utils/executionEligibility.js';
import { hasCompleteShadowEvidenceProof } from '../src/utils/shadowEvidence.js';
import { validateShadowEvidenceProof } from '../server/tradeEvidenceStore.js';

test('reconciliation rejects HTML, HTTP errors and malformed successful payloads', async () => {
  for (const response of [new Response('<html>shell</html>',{headers:{'content-type':'text/html'}}),
    new Response('{}',{status:401}), Response.json({success:true}), Response.json({success:false,positions:[],orders:[]})]) {
    await assert.rejects(()=>readReconciliationResponse(response));
  }
  assert.deepEqual(await readReconciliationResponse(Response.json({success:true,positions:[],orders:[]})),{success:true,positions:[],orders:[]});
});
test('Live reconciliation requires fresh successful state; failure clears eligibility', () => {
  const good={...failedReconciliation(),isReconciliationClean:true,tradingAllowed:true,lastReconciledMs:1000};
  assert.equal(reconciliationAllowsLive(good,2000),true);
  for (const report of [null,failedReconciliation(),{...good,lastReconciledMs:3000},{...good,lastReconciledMs:1}]) {
    assert.equal(reconciliationAllowsLive(report,50000),false);
  }
});
test('performance metrics are calculated, empty samples stay unavailable', () => {
  assert.equal(performanceEvidence([]).payoff,null);
  const result=performanceEvidence([100,-50,0,-25].map((p,i)=>({id:String(i),realizedPnL:p,closedAtMs:i+1})) as any);
  assert.equal(result.drawdownUSD,75); assert.equal(result.payoff,100/37.5); assert.equal(result.profitFactor,100/75);
  assert.equal(performanceEvidence([{id:'a',realizedPnL:4}] as any).drawdownUSD,null);
});
test('canonical aliases collapse and stale/demo quotes cannot feed live ribbon', () => {
  assert.equal(canonicalMarketSymbol('NFO:NSE:NIFTY 50'),'NIFTY');
  assert.equal(canonicalMarketSymbol('NSE:NIFTY BANK'),'BANKNIFTY');
  assert.equal(freshMarketQuote({lastPrice:100,source:'DEMO',timestampMs:1000},1000),false);
  assert.equal(freshMarketQuote({lastPrice:100,source:'ALPACA_LIVE',timestampMs:1},20000),false);
});
test('ribbon uses official metadata, deduplicates tokens, and rejects expired contracts', () => {
  // 2026-08-31T10:00:00+05:30 = 2026-08-31T04:30:00Z = 2026-08-31 00:30 ET (EDT).
  // The 2026-09-01 expiry has not passed 16:00 ET yet, so it stays on the ribbon.
  const now=Date.parse('2026-08-31T10:00:00+05:30');
  const q={source:'ALPACA_LIVE',timestampMs:now,lastPrice:100,instrumentToken:123,
    tradingsymbol:'OFFICIAL_SYMBOL',underlying:'NIFTY',strike:24000,instrumentType:'CE',expiry:'2026-09-01'};
  const rows=buildLiveRibbonItems('NIFTY',24000,{a:q,b:q},[],now);
  assert.equal(rows.length,1); assert.equal(rows[0].sym,'OFFICIAL_SYMBOL');
  // A 2026-08-28 expiry is a prior ET calendar day -> already expired -> filtered out.
  assert.equal(buildLiveRibbonItems('NIFTY',24000,{a:{...q,expiry:'2026-08-28'}},[],now).length,0);
  assert.equal(buildLiveRibbonItems('NIFTY',0,{a:q},[],now).length,0);
});
test('depth sweeps price BUY and SELL quantities rather than inventing top-level liquidity', () => {
  assert.equal(depthFill([{price:100,quantity:2},{price:102,quantity:2}],4,'BUY'),101);
  assert.equal(depthFill([{price:100,quantity:2},{price:98,quantity:2}],4,'SELL'),99);
  assert.equal(depthFill([{price:100,quantity:2}],4,'BUY'),null);
  const q={source:'ALPACA_LIVE',instrumentToken:1,lotSize:1,timestampMs:1000,lastPrice:100,volume:100,
    depth:{buy:[{price:99.5,quantity:2,orders:1},{price:99,quantity:2,orders:1}],sell:[{price:100.5,quantity:2,orders:1},{price:101,quantity:2,orders:1}]}};
  assert.equal(evaluateExecutionQuoteEligibility({quote:q,direction:'BUY',quantity:4,requireOpenInterest:false,nowMs:1000,tradingMode:'LIVE'}).fillPrice,100.75);
});
const now=Date.now();
function outcome(id:string,at:number) { return {id, origin:'AUTO',tradingMode:'SHADOW',marketRegime:'BULLISH_TREND',
  result:'WIN',timestampMs:at,isExecutionVerified:1,executionQuality:'VERIFIED_SHADOW',quoteSource:'ALPACA_LIVE',
  quantity:1,entryPrice:100,exitPrice:101,evidenceProof:{direction:'BUY',openedAtMs:at-100,
    instrumentToken:1,exitInstrumentToken:1,lotSizeAtEntry:1,bidPriceAtEntry:99,askPriceAtEntry:100,
    bidPriceAtExit:101,askPriceAtExit:102,executableDepthAtEntry:5,executableDepthAtExit:5,
    entryQuoteTimestampMs:at-100,exitQuoteTimestampMs:at}} as any; }
test('client and server validate multi-level entry/exit prices from retained proof', () => {
  const o=outcome('depth',now); o.quantity=4; o.entryPrice=101; o.exitPrice=102;
  o.evidenceProof.entryDepth=[{price:100,quantity:2},{price:102,quantity:2}];
  o.evidenceProof.exitDepth=[{price:103,quantity:2},{price:101,quantity:2}];
  assert.equal(hasCompleteShadowEvidenceProof(o),true); assert.equal(validateShadowEvidenceProof(o),true);
  assert.equal(hasCompleteShadowEvidenceProof({...o,entryPrice:100}),false);
  assert.equal(validateShadowEvidenceProof({...o,entryPrice:100}),false);
});
test('learning audit reconciles IDs without deleting or promoting missing evidence', () => {
  const result=auditLearning([{id:'a'},{id:'missing'}] as any,[outcome('a',now),outcome('extra',now)]);
  assert.deepEqual(result.missingEvidence,['missing']); assert.deepEqual(result.missingJournal,['extra']);
  assert.equal(result.auto,2); assert.equal(result.manual,0);
});
test('chronological report freezes baseline and purges trades opened before holdout boundary', () => {
  const outcomes=Array.from({length:120},(_,i)=>outcome(String(i),now+i*1000));
  const journal=outcomes.map(o=>({id:o.id,winProbabilityPctAtEntry:90,predictionCapturedAtMs:o.timestampMs-100,predictionVersion:'v1'}));
  const report=evaluatePredictionHoldout(journal as any,outcomes);
  assert.equal(report.training,84); assert.equal(report.holdout,35);
  assert.equal(report.baselineBrier,0); // all training wins; model must not claim improvement
  assert.match(report.status,/NO CLEAR/);
  assert.match(evaluatePredictionHoldout([{id:'legacy'}] as any,outcomes).status,/INSUFFICIENT/);
});
test('UI/source regressions: no static profitability, no demo ribbon, JSON API fallback, labelled research', () => {
  assert.doesNotMatch(readFileSync('src/components/TradingPerformanceSummary.tsx','utf8'),/Payoff Ratio: 2\.98|>2\.64<|>1\.8%</);
  assert.doesNotMatch(readFileSync('src/components/QuickSelectRibbon.tsx','utf8'),/Demo Spot|buildOptionTradingSymbol/);
  assert.match(readFileSync('server.ts','utf8'),/app.use\('\/api'/);
  assert.match(readFileSync('src/components/MicrostructureExecutionLab.tsx','utf8'),/HYPOTHETICAL/);
});
