// "Leave Safe" operator flow:
//   STOP_ONLY          — halt new exposure, never close positions
//   FLATTEN_THEN_STOP  — explicitly close the LIVE book, then halt
// The flatten helper must be separate from the emergency-stop contract, must hit
// the server-owned reduce-only flatten route, and must never hide a partial or
// failed flatten behind a "halted" message.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.localStorage = dom.window.localStorage;
g.sessionStorage = dom.window.sessionStorage;
g.CustomEvent = dom.window.CustomEvent;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });

const { runEmergencyFlattenFlow } = await import('../src/utils/emergencyStop.js');

let passed = 0;

type Call = { url: string; method?: string; headers?: Record<string, string>; body?: string };

// 1. Successful flatten: correct route, operator-auth headers, parsed counts.
{
  const calls: Call[] = [];
  (globalThis as any).fetch = async (url: string, init?: any) => {
    calls.push({ url: String(url), method: init?.method, headers: init?.headers, body: init?.body });
    return {
      ok: true,
      json: async () => ({
        success: true,
        submitted: 2,
        alreadyFlat: 1,
        failed: 0,
        results: [
          { symbol: 'SPY260918C00580000', status: 'SUBMITTED', submittedQuantity: 1 },
          { symbol: 'AAPL', status: 'SUBMITTED', submittedQuantity: 10 },
          { symbol: 'MSFT', status: 'ALREADY_FLAT', submittedQuantity: 0 }
        ]
      })
    } as any;
  };

  const result = await runEmergencyFlattenFlow('test leave-safe');
  assert.equal(calls.length, 1, 'one flatten request');
  assert.equal(calls[0].url, '/api/server/emergency-flatten', 'must use the server-owned flatten route');
  assert.equal(calls[0].method, 'POST', 'flatten is a POST');
  assert.equal(JSON.parse(calls[0].body || '{}').reason, 'test leave-safe', 'reason is forwarded');
  assert.equal(result.ok, true, 'a clean flatten is ok');
  assert.equal(result.submitted, 2);
  assert.equal(result.alreadyFlat, 1);
  assert.equal(result.failed, 0);
  passed++;
}

// 2. Partial flatten: a FAILED symbol must be surfaced, never reported as clean.
{
  (globalThis as any).fetch = async () => ({
    ok: true,
    json: async () => ({
      success: false,
      submitted: 1,
      alreadyFlat: 0,
      failed: 1,
      results: [
        { symbol: 'AAPL', status: 'SUBMITTED', submittedQuantity: 1 },
        { symbol: 'MSFT', status: 'FAILED', submittedQuantity: 0, reason: 'broker rejected' }
      ]
    })
  }) as any;

  const result = await runEmergencyFlattenFlow();
  assert.equal(result.ok, false, 'a partial flatten is not ok');
  assert.equal(result.failed, 1);
  assert.ok(result.errors.some((e) => e.includes('MSFT') && e.includes('broker rejected')), 'failed symbol is reported');
  passed++;
}

// 3. Transport failure: still resolved as a structured failure (the caller can
//    then halt trading and show the residual), never thrown as a silent success.
{
  (globalThis as any).fetch = async () => {
    throw new Error('network down');
  };
  const result = await runEmergencyFlattenFlow();
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('network down')));
  passed++;
}

// 4. Contract separation: the emergency STOP flow must not call the flatten route.
{
  const src = fs.readFileSync('src/utils/emergencyStop.ts', 'utf8');
  const stopStart = src.indexOf('export async function runEmergencyStopFlow');
  const flattenStart = src.indexOf('export interface EmergencyFlattenFlowResult');
  assert.ok(stopStart >= 0 && flattenStart > stopStart, 'both flows are present');
  const stopFlow = src.slice(stopStart, flattenStart);
  assert.doesNotMatch(stopFlow, /emergency-flatten/, 'an emergency stop never closes positions');
  passed++;
}

// 5. The modal presents exactly the two operator choices and keeps the honest copy.
{
  const modal = fs.readFileSync('src/components/EmergencyStopModal.tsx', 'utf8');
  assert.match(modal, /Stop trading, keep positions/, 'stop-only choice is present');
  assert.match(modal, /Flatten everything &amp; stop/, 'flatten choice is present');
  assert.match(modal, /Stop Trading/, 'modal states it stops trading');
  assert.match(modal, /Disconnect Broker/, 'modal states it disconnects the broker');
  assert.doesNotMatch(modal, /Exit All Open Trades/, 'modal must not claim it exits trades automatically');
  assert.match(modal, /browser-owned/, 'modal warns that time-stop/trailing-stop are browser-owned');

  const nav = fs.readFileSync('src/components/WorkspaceNavBar.tsx', 'utf8');
  assert.doesNotMatch(nav, /Exit All Positions/, 'the emergency button must not claim it exits positions');
  passed++;
}

console.log(`Leave-safe emergency flow: ${passed} tests passed, 0 failed, 0 skipped.`);
