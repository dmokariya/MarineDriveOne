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
const { render, cleanup, fireEvent } = await import('@testing-library/react');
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

console.log(`Alpaca connection modal: ${passed} tests passed, 0 failed, 0 skipped.`);
