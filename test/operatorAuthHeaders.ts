// Regression: operator-gated endpoints (kill switch) must send a fresh Google
// ID token via getOperatorAuthHeaders, on top of the terminal session. The
// previous mobile kill-switch path sent terminal headers only and 401'd in
// production (NODE_ENV !== test).

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.localStorage = dom.window.localStorage;
g.sessionStorage = dom.window.sessionStorage;
g.CustomEvent = dom.window.CustomEvent;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });

const { getOperatorAuthHeaders, getTerminalAuthHeaders, setTerminalAuthToken, clearTerminalAuthToken, getTerminalAuthOwner, getTerminalAuthToken } = await import('../src/utils/authSession.js');

let passed = 0;

// 1. Without a Firebase user, operator headers still include the terminal session
//    and never throw (server fails closed with a clear 401).
{
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');
  const headers = await getOperatorAuthHeaders();
  assert.equal(headers['x-terminal-token'], 'test-token-123', 'terminal token is included');
  assert.equal(headers['Authorization'], 'Bearer test-token-123');
  passed++;
}

// 2. getOperatorAuthHeaders is a superset of getTerminalAuthHeaders (same base keys).
{
  const terminal = getTerminalAuthHeaders();
  const operator = await getOperatorAuthHeaders();
  for (const key of Object.keys(terminal)) {
    assert.equal(operator[key], terminal[key], `operator headers preserve ${key}`);
  }
  passed++;
}

// 3. An owner switch or sign-out clears user-scoped trading caches so another
//    operator never sees the previous operator's cached positions/orders.
{
  const seedUserCaches = () => {
    dom.window.localStorage.setItem('marinedrive_positions', '[{"id":"a"}]');
    dom.window.localStorage.setItem('marinedrive_order_history', '[{"id":"o"}]');
    dom.window.localStorage.setItem('marinedrive_entry_intents', '{"k":1}');
  };
  seedUserCaches();
  setTerminalAuthToken('token-a', Date.now() + 3_600_000, 'a@marinedrive.trade');
  assert.equal(getTerminalAuthOwner(), 'a@marinedrive.trade', 'owner A recorded');
  assert.ok(dom.window.localStorage.getItem('marinedrive_positions'), 'A caches present before switch');

  setTerminalAuthToken('token-b', Date.now() + 3_600_000, 'b@marinedrive.trade');
  assert.equal(getTerminalAuthOwner(), 'b@marinedrive.trade', 'owner B recorded');
  assert.equal(dom.window.localStorage.getItem('marinedrive_positions'), null, 'owner switch clears A positions');
  assert.equal(dom.window.localStorage.getItem('marinedrive_order_history'), null, 'owner switch clears A orders');
  assert.equal(dom.window.localStorage.getItem('marinedrive_entry_intents'), null, 'owner switch clears A intents');

  seedUserCaches();
  clearTerminalAuthToken();
  assert.equal(getTerminalAuthToken(), null, 'sign-out clears the terminal token');
  assert.equal(getTerminalAuthOwner(), null, 'sign-out clears the owner');
  assert.equal(dom.window.localStorage.getItem('marinedrive_positions'), null, 'sign-out clears positions');
  assert.equal(dom.window.localStorage.getItem('marinedrive_order_history'), null, 'sign-out clears orders');
  passed++;
}

console.log(`Operator auth headers: ${passed} tests passed, 0 failed, 0 skipped.`);
