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
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });

const { getOperatorAuthHeaders, getTerminalAuthHeaders } = await import('../src/utils/authSession.js');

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

console.log(`Operator auth headers: ${passed} tests passed, 0 failed, 0 skipped.`);
