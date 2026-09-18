// TEST-001: React/component test infrastructure.
//
// Until now the suite had 135 files and ZERO React/component/hook tests, so every
// UI finding in the performance/feedback audit (Phase A–C) lived in code no test
// could reach. This establishes the harness: jsdom + @testing-library/react, with
// a real component render and a real hook render. It is deliberately the smallest
// proof that the infrastructure works — not a substitute for per-component tests.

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
// Node 22 exposes a read-only global `navigator`; defineProperty overrides it.
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true
});

// Dynamic imports so the DOM globals above exist before React DOM initializes.
const React = await import('react');
const { render, cleanup, renderHook, act } = await import('@testing-library/react');
const { ContractSparkline } = await import('../src/components/ContractSparkline.js');

let passed = 0;

// 1. A component renders into jsdom at all.
{
  const { container } = render(React.createElement(ContractSparkline, { symbol: 'SPY', currentLtp: 0 }));
  assert.match(container.textContent || '', /no tick data/, 'placeholder should render when no price data exists');
  cleanup();
  passed++;
}

// 2. A component renders real SVG output from candle data.
{
  const candles = Array.from({ length: 5 }, (_, i) => ({
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i
  }));
  const { container } = render(
    React.createElement(ContractSparkline, { symbol: 'QQQ', candles, currentLtp: 104 })
  );
  assert.ok(container.querySelector('svg'), 'a sparkline SVG should render when candles are supplied');
  cleanup();
  passed++;
}

// 3. The pseudo-history fallback is deterministic (regression for the removed
//    Math.random(), which redrew a different shape on every render).
{
  const first = render(React.createElement(ContractSparkline, { symbol: 'DIA', currentLtp: 100 }));
  const firstPath = first.container.querySelector('path')?.getAttribute('d');
  cleanup();
  const second = render(React.createElement(ContractSparkline, { symbol: 'DIA', currentLtp: 100 }));
  const secondPath = second.container.querySelector('path')?.getAttribute('d');
  cleanup();
  assert.ok(firstPath, 'fallback should draw a path');
  assert.equal(firstPath, secondPath, 'fallback geometry must be stable across renders');
  passed++;
}

// 4. Hooks can be rendered and updated.
{
  const { result } = renderHook(() => React.useState(0));
  assert.equal(result.current[0], 0);
  act(() => result.current[1](7));
  assert.equal(result.current[0], 7, 'hook state update should be observable through renderHook');
  cleanup();
  passed++;
}

console.log(`React component infrastructure: ${passed} tests passed, 0 failed, 0 skipped.`);
