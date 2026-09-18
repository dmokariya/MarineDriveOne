// Regression: the Alpaca connection modal must NOT force the operator back to
// PAPER when the header's 30s config poll delivers a fresh `config` object. The
// operator's explicit environment + endpoint choice must survive the poll.

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true
});

const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true
});

const React = await import('react');
const { render, cleanup, fireEvent, act } = await import('@testing-library/react');
const { AlpacaConnectionModal } = await import('../src/components/AlpacaConnectionModal.js');

let passed = 0;

const baseProps = {
  isOpen: true,
  onClose: () => {},
  account: null,
  heartbeatDisplay: null,
  sessionDisplay: { label: 'CLOSED', detail: 'US market closed', tone: 'idle', isRegularOpen: false }
};

function openSetup(container: HTMLElement): void {
  const btn = Array.from(container.querySelectorAll('button'))
    .find((b) => (b.textContent || '').includes('Configure Keys'));
  assert.ok(btn, 'Configure Keys tab button should exist');
  fireEvent.click(btn as HTMLElement);
}

function hostInput(container: HTMLElement): HTMLInputElement {
  const el = Array.from(container.querySelectorAll('input'))
    .find((i) => (i.value || '').startsWith('https://'));
  assert.ok(el, 'REST API Host input should render');
  return el as HTMLInputElement;
}

// 1. A new config object still reporting PAPER must not override the LIVE choice.
{
  const paperConfig = {
    configured: true,
    env: 'PAPER',
    paper: true,
    baseUrl: 'https://paper-api.alpaca.markets',
    dataFeed: 'IEX',
    feedTier: 'IEX_FREE',
    optionEntitlement: 'UNKNOWN',
    credentialSource: 'FILE',
    maskedKey: 'PK1***DEF'
  };

  const { container, rerender } = render(
    React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
  );
  openSetup(container);

  const liveRadio = container.querySelector('input[value="LIVE"]') as HTMLInputElement;
  assert.ok(liveRadio, 'LIVE radio should exist');
  fireEvent.click(liveRadio);
  assert.equal(liveRadio.checked, true, 'operator selected LIVE');
  assert.equal(hostInput(container).value, 'https://api.alpaca.markets', 'LIVE selection sets the live host');

  // Simulate the 30s poll: a brand-new config object, still PAPER.
  rerender(React.createElement(AlpacaConnectionModal, { ...baseProps, config: { ...paperConfig } }));

  const liveRadioAfter = container.querySelector('input[value="LIVE"]') as HTMLInputElement;
  assert.equal(liveRadioAfter.checked, true, 'LIVE choice must survive a config poll');
  assert.equal(
    hostInput(container).value,
    'https://api.alpaca.markets',
    'endpoint must not snap back to paper after a poll'
  );
  cleanup();
  passed++;
}

// 2. A manual edit to the endpoint must also survive a config poll.
{
  const paperConfig = { configured: true, env: 'PAPER', paper: true, baseUrl: 'https://paper-api.alpaca.markets' };
  const { container, rerender } = render(
    React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
  );
  openSetup(container);

  const host = hostInput(container);
  fireEvent.change(host, { target: { value: 'https://api.alpaca.markets' } });
  assert.equal(host.value, 'https://api.alpaca.markets');

  rerender(React.createElement(AlpacaConnectionModal, { ...baseProps, config: { ...paperConfig } }));
  assert.equal(hostInput(container).value, 'https://api.alpaca.markets', 'manual endpoint edit must survive a poll');
  cleanup();
  passed++;
}

// 3. The credential save must authenticate with the canonical terminal headers
// (Authorization / x-terminal-token), not the retired `x-terminal-session` header.
// A mismatch makes the server 401 and the modal reports a generic failure even
// when the Alpaca keys are valid.
{
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');

  const paperConfig = { configured: true, env: 'PAPER', paper: true, baseUrl: 'https://paper-api.alpaca.markets' };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      json: async () => ({ ok: true, account: { status: 'ACTIVE' } })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const { container } = render(
      React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
    );
    openSetup(container);

    const keyInput = Array.from(container.querySelectorAll('input'))
      .find((i) => (i as HTMLInputElement).placeholder.startsWith('PK')) as HTMLInputElement;
    const secretInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    assert.ok(keyInput && secretInput, 'key and secret inputs should render');
    fireEvent.change(keyInput, { target: { value: 'PKTESTKEY' } });
    fireEvent.change(secretInput, { target: { value: 'testsecret' } });

    const form = container.querySelector('form');
    assert.ok(form, 'credential form should render');
    await act(async () => {
      fireEvent.submit(form as HTMLFormElement);
      await new Promise((r) => setTimeout(r, 0));
    });

    const credCall = calls.find((c) => c.url === '/api/alpaca/credentials');
    assert.ok(credCall, 'credentials endpoint should be called');
    const headers = (credCall!.init?.headers || {}) as Record<string, string>;
    assert.equal(headers['x-terminal-token'], 'test-token-123', 'canonical x-terminal-token must be sent');
    assert.equal(headers['Authorization'], 'Bearer test-token-123', 'Bearer token must be sent');
    assert.equal(headers['x-terminal-session'], undefined, 'retired x-terminal-session header must not be sent');
    cleanup();
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    dom.window.localStorage.removeItem('marinedrive_terminal_auth_token');
  }
}

// 4. A terminal-auth rejection (body uses message/errorType, not error) must
// surface the real reason instead of a generic "Diagnostics failed".
{
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');

  const paperConfig = { configured: true, env: 'PAPER', paper: true, baseUrl: 'https://paper-api.alpaca.markets' };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: false,
    status: 401,
    json: async () => ({
      success: false,
      errorType: 'UNAUTHORIZED_API_CALL',
      message: 'Valid terminal session required.'
    })
  })) as unknown as typeof fetch;

  try {
    const { container } = render(
      React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
    );
    const diagTab = Array.from(container.querySelectorAll('button'))
      .find((b) => (b.textContent || '').includes('Live Diagnostics')) as HTMLElement;
    assert.ok(diagTab, 'Live Diagnostics tab should exist');

    await act(async () => {
      fireEvent.click(diagTab);
      await new Promise((r) => setTimeout(r, 0));
    });

    const text = container.textContent || '';
    assert.ok(
      text.includes('terminal session is invalid or expired'),
      'a 401 must explain the session problem, not a generic failure'
    );
    assert.ok(!text.includes('errorType'), 'raw error codes must never be shown');
    cleanup();
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    dom.window.localStorage.removeItem('marinedrive_terminal_auth_token');
  }
}

// 5. A network failure must produce a plain-English, actionable message.
{
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');

  const paperConfig = { configured: true, env: 'PAPER', paper: true, baseUrl: 'https://paper-api.alpaca.markets' };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;

  try {
    const { container } = render(
      React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
    );
    const diagTab = Array.from(container.querySelectorAll('button'))
      .find((b) => (b.textContent || '').includes('Live Diagnostics')) as HTMLElement;
    assert.ok(diagTab, 'Live Diagnostics tab should exist');

    await act(async () => {
      fireEvent.click(diagTab);
      await new Promise((r) => setTimeout(r, 0));
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Cannot reach the MarineDrive API'), 'network failure must be explained plainly');
    assert.ok(!text.includes('Failed to fetch'), 'raw fetch error must not be shown');
    cleanup();
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    dom.window.localStorage.removeItem('marinedrive_terminal_auth_token');
  }
}

// 6. With server-provided (env) credentials, the modal must offer a "Test Saved
// Connection" button that verifies without re-typing keys, and show the durable
// env source clearly.
{
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');

  const envConfig = {
    configured: true,
    env: 'PAPER',
    paper: true,
    baseUrl: 'https://paper-api.alpaca.markets',
    credentialSource: 'ENV_ALPACA',
    maskedKey: 'AKQ***S5OA'
  };

  const calls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return { ok: true, status: 200, json: async () => ({ ok: true, account: { status: 'ACTIVE' } }) } as unknown as Response;
  }) as typeof fetch;

  try {
    const { container } = render(
      React.createElement(AlpacaConnectionModal, { ...baseProps, config: envConfig })
    );
    openSetup(container);

    assert.ok(
      (container.textContent || '').includes('survive restarts'),
      'env credentials must be labelled durable'
    );

    const testBtn = Array.from(container.querySelectorAll('button'))
      .find((b) => (b.textContent || '').includes('Test Saved Connection')) as HTMLElement;
    assert.ok(testBtn, 'Test Saved Connection button should exist for configured credentials');

    await act(async () => {
      fireEvent.click(testBtn);
      await new Promise((r) => setTimeout(r, 0));
    });

    assert.ok(calls.includes('/api/alpaca/account'), 'test must probe the account endpoint');
    assert.ok(
      (container.textContent || '').includes('Connected using server credentials'),
      'success feedback must name the server credential source'
    );
    cleanup();
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    dom.window.localStorage.removeItem('marinedrive_terminal_auth_token');
  }
}

// 7. "Save Keys" persists server-side without probing and keeps the typed keys
// in the form so Verify can use them immediately.
{
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  dom.window.localStorage.setItem('marinedrive_terminal_auth_token', 'test-token-123');

  const paperConfig = { configured: false, env: 'PAPER', paper: true, baseUrl: 'https://paper-api.alpaca.markets' };
  const bodies: any[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, saved: true, verified: false, message: 'Alpaca PAPER credentials saved. Click Verify & Connect to confirm.' })
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const { container } = render(
      React.createElement(AlpacaConnectionModal, { ...baseProps, config: paperConfig })
    );
    openSetup(container);

    const keyInput = Array.from(container.querySelectorAll('input'))
      .find((i) => (i as HTMLInputElement).placeholder.startsWith('PK')) as HTMLInputElement;
    const secretInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: 'PKTESTKEY' } });
    fireEvent.change(secretInput, { target: { value: 'testsecret' } });

    const saveBtn = Array.from(container.querySelectorAll('button'))
      .find((b) => (b.textContent || '').includes('Save Keys')) as HTMLElement;
    assert.ok(saveBtn, 'Save Keys button should exist');

    await act(async () => {
      fireEvent.click(saveBtn);
      await new Promise((r) => setTimeout(r, 0));
    });

    assert.equal(bodies.length, 1, 'save should hit the credentials endpoint once');
    assert.equal(bodies[0].saveOnly, true, 'save must not probe Alpaca (saveOnly)');
    assert.ok((container.textContent || '').includes('credentials saved'), 'save feedback must confirm storage');
    assert.equal(keyInput.value, 'PKTESTKEY', 'typed key must be retained after save');
    cleanup();
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    dom.window.localStorage.removeItem('marinedrive_terminal_auth_token');
  }
}

// 8. When credentials are managed by server secrets (env), the modal must be
// read/diagnostic-only: key inputs and Save/Verify disabled, Test enabled.
{
  const envConfig = {
    configured: true,
    env: 'LIVE',
    paper: false,
    baseUrl: 'https://api.alpaca.markets',
    credentialSource: 'ENV_ALPACA',
    maskedKey: 'AKQ***S5OA'
  };

  const { container } = render(
    React.createElement(AlpacaConnectionModal, { ...baseProps, config: envConfig })
  );
  openSetup(container);

  const keyInput = Array.from(container.querySelectorAll('input'))
    .find((i) => (i as HTMLInputElement).placeholder.includes('Managed')) as HTMLInputElement;
  const secretInput = container.querySelector('input[type="password"]') as HTMLInputElement;
  const saveBtn = Array.from(container.querySelectorAll('button'))
    .find((b) => (b.textContent || '').includes('Save Keys')) as HTMLButtonElement;
  const verifyBtn = Array.from(container.querySelectorAll('button'))
    .find((b) => (b.textContent || '').includes('Verify & Connect')) as HTMLButtonElement;
  const testBtn = Array.from(container.querySelectorAll('button'))
    .find((b) => (b.textContent || '').includes('Test Saved Connection')) as HTMLButtonElement;

  assert.ok(keyInput && secretInput && saveBtn && verifyBtn && testBtn, 'all controls should render');
  assert.equal(keyInput.disabled, true, 'key input must be read-only under server secrets');
  assert.equal(secretInput.disabled, true, 'secret input must be read-only under server secrets');
  assert.equal(saveBtn.disabled, true, 'Save Keys must be disabled under server secrets');
  assert.equal(verifyBtn.disabled, true, 'Verify must be disabled under server secrets');
  assert.equal(testBtn.disabled, false, 'Test Saved Connection must remain available');
  assert.ok(
    (container.textContent || '').includes('managed by server secrets'),
    'modal must state credentials are managed by server secrets'
  );
  cleanup();
  passed++;
}

console.log(`Alpaca connection modal: ${passed} tests passed, 0 failed, 0 skipped.`);
