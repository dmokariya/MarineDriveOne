import type { OpportunityReplayObservation } from './opportunityReplay.js';

export const ENTRY_EDGE_RESEARCH_VERSION = 'MD_ENTRY_EDGE_V1_2026_09_21';
export const FORWARD_HORIZONS_MS = [5,15,30,60,120,240,480,1440].map(m=>m*60_000);
export type ForwardHorizonPoint={horizonMins:number;status:'OBSERVED'|'UNAVAILABLE';timestampMs:number|null;price:number|null;directionalReturnPct:number|null};
export type EntryEdgeObservation={id:string;signalId:string;strategyVersion:string;symbol:string;direction:'BUY'|'SELL';entryPrice:number;entryTimestampMs:number;mfePct:number;maePct:number;forward:ForwardHorizonPoint[];researchOnly:true};
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>0;
export function buildEntryEdgeObservation(r:OpportunityReplayObservation):EntryEdgeObservation|null{
 if(!pos(r.entryPrice)||!Number.isFinite(r.timestampMs))return null;
 const ticks=(r.observedTicks||[]).filter(t=>Number.isFinite(t.timestampMs)&&pos(t.price)&&t.timestampMs>=r.timestampMs).sort((a,b)=>a.timestampMs-b.timestampMs);
 const sign=r.direction==='BUY'?1:-1;let mfe=0,mae=0;
 for(const t of ticks){const v=sign*((t.price-r.entryPrice)/r.entryPrice)*100;mfe=Math.max(mfe,v);mae=Math.min(mae,v);}
 const forward=FORWARD_HORIZONS_MS.map(ms=>{const t=ticks.find(x=>x.timestampMs>=r.timestampMs+ms);return t?{horizonMins:ms/60000,status:'OBSERVED' as const,timestampMs:t.timestampMs,price:t.price,directionalReturnPct:+(sign*((t.price-r.entryPrice)/r.entryPrice)*100).toFixed(4)}:{horizonMins:ms/60000,status:'UNAVAILABLE' as const,timestampMs:null,price:null,directionalReturnPct:null};});
 return{id:r.id,signalId:r.signalId,strategyVersion:r.strategyVersion,symbol:r.symbol,direction:r.direction,entryPrice:r.entryPrice,entryTimestampMs:r.timestampMs,mfePct:+mfe.toFixed(4),maePct:+mae.toFixed(4),forward,researchOnly:true};
}
export function buildEntryEdgeResearch(replays:OpportunityReplayObservation[]){
 const observations=replays.map(buildEntryEdgeObservation).filter((x):x is EntryEdgeObservation=>Boolean(x));const g=new Map<string,EntryEdgeObservation[]>();for(const o of observations)g.set(o.strategyVersion,[...(g.get(o.strategyVersion)||[]),o]);
 const byStrategy=[...g.entries()].map(([strategyVersion,rows])=>({strategyVersion,sampleSize:rows.length,avgMfePct:+(rows.reduce((s,r)=>s+r.mfePct,0)/rows.length).toFixed(4),avgMaePct:+(rows.reduce((s,r)=>s+r.maePct,0)/rows.length).toFixed(4),horizons:FORWARD_HORIZONS_MS.map(ms=>{const h=ms/60000;const vals=rows.map(r=>r.forward.find(f=>f.horizonMins===h)?.directionalReturnPct).filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));return{horizonMins:h,observed:vals.length,avgDirectionalReturnPct:vals.length?+(vals.reduce((a,b)=>a+b,0)/vals.length).toFixed(4):null,positiveRatePct:vals.length?+((vals.filter(v=>v>0).length/vals.length)*100).toFixed(2):null};})}));
 return{version:ENTRY_EDGE_RESEARCH_VERSION,researchOnly:true as const,mayChangeTrading:false as const,observations,byStrategy};
}
