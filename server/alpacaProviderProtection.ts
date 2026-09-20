// Alpaca-native equity protection. AutoTrader remains primary; OCO is the broker-held failover floor.
// Alpaca advanced OCO/bracket classes are not supported for options, so OCC options are explicitly SERVER_MANAGED.
import crypto from 'node:crypto';
import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { loadLivePositions } from './livePositionStore.js';
import { loadDurableJson, saveDurableJson, type DurableDocRef } from './durableServerState.js';
import { parseOCCSymbol } from '../src/utils/occOptionParser.js';

export type ProtectionState='PROTECTED'|'UNPROTECTED'|'UNKNOWN'|'SERVER_MANAGED_OPTION'|'FLAT';
export interface ProtectionRecord{symbol:string;state:ProtectionState;clientOrderId:string|null;providerOrderId:string|null;qty:number;stop:number|null;target:number|null;updatedAtMs:number;detail?:string}
const REF:DurableDocRef={collection:'marinedrive_server_state',docId:'alpaca_provider_protection',fileName:'alpaca_provider_protection.json'};
const cid=(symbol:string,qty:number,stop:number,target:number)=>'md-oco-'+crypto.createHash('sha256').update([symbol,qty,stop,target].join('|')).digest('hex').slice(0,24);
async function read(){return (await loadDurableJson<{records?:ProtectionRecord[]}>(REF))?.records??[]}
async function write(records:ProtectionRecord[]){await saveDurableJson(REF,{records,updatedAtMs:Date.now()})}
export async function getProtectionRecords(){return read()}
export async function reconcileAlpacaProviderProtection(nowMs=Date.now()):Promise<ProtectionRecord[]>{
 const adapter=getAlpacaServerAdapter(); if(!adapter.hasCredentials())return read();
 const metas=await loadLivePositions(); const broker=await adapter.getPositions(); const held=new Map<string,number>();
 for(const p of broker as any[]){const q=Math.abs(Number(p?.qty??0));if(q>0)held.set(String(p.symbol||'').toUpperCase(),q)}
 const previous=new Map((await read()).map(r=>[r.symbol,r])); const next:ProtectionRecord[]=[];
 for(const p of metas){
  const symbol=p.symbol.toUpperCase(),qty=Math.min(p.quantity,held.get(symbol)??0);
  if(qty<=0){next.push({symbol,state:'FLAT',clientOrderId:null,providerOrderId:null,qty:0,stop:p.stopLossPrice,target:p.targetPrice,updatedAtMs:nowMs});continue}
  if(parseOCCSymbol(symbol).isValid){next.push({symbol,state:'SERVER_MANAGED_OPTION',clientOrderId:null,providerOrderId:null,qty,stop:p.stopLossPrice,target:p.targetPrice,updatedAtMs:nowMs,detail:'Alpaca options do not support OCO/bracket order_class.'});continue}
  if(!(Number(p.stopLossPrice)>0)||!(Number(p.targetPrice)>0)){next.push({symbol,state:'UNPROTECTED',clientOrderId:null,providerOrderId:null,qty,stop:p.stopLossPrice,target:p.targetPrice,updatedAtMs:nowMs,detail:'Stop/target unavailable.'});continue}
  const stop=Number(p.stopLossPrice),target=Number(p.targetPrice),clientOrderId=cid(symbol,qty,stop,target);
  const old=previous.get(symbol);
  try{
   const existing=await adapter.getOrderByClientOrderId(clientOrderId).catch(()=>null);
   if(existing?.id){next.push({symbol,state:'PROTECTED',clientOrderId,providerOrderId:String(existing.id),qty,stop,target,updatedAtMs:nowMs});continue}
   if(old?.state==='UNKNOWN'&&old.clientOrderId===clientOrderId){next.push({...old,updatedAtMs:nowMs,detail:'Ambiguous placement remains unresolved; no blind retry.'});continue}
   const side=p.direction==='BUY'?'sell':'buy';
   const order=await adapter.placeOrder({symbol,qty,side,type:'limit',time_in_force:'gtc',limit_price:target,order_class:'oco',take_profit:{limit_price:target},stop_loss:{stop_price:stop},client_order_id:clientOrderId});
   const readback=await adapter.getOrderByClientOrderId(clientOrderId);
   next.push({symbol,state:readback?.id?'PROTECTED':'UNKNOWN',clientOrderId,providerOrderId:readback?.id?String(readback.id):String(order?.id||'')||null,qty,stop,target,updatedAtMs:nowMs,detail:readback?.id?undefined:'Placement acknowledged but readback not confirmed.'});
  }catch(e){
   const recovered=await adapter.getOrderByClientOrderId(clientOrderId).catch(()=>null);
   next.push({symbol,state:recovered?.id?'PROTECTED':'UNKNOWN',clientOrderId,providerOrderId:recovered?.id?String(recovered.id):null,qty,stop,target,updatedAtMs:nowMs,detail:recovered?.id?'Recovered after ambiguous placement.':'Placement outcome ambiguous; no blind retry.'});
  }
 }
 await write(next);return next;
}
