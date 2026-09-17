import assert from 'node:assert/strict';
import fs from 'node:fs';

const terminalHeader = fs.readFileSync('src/components/TerminalHeader.tsx', 'utf8');

assert.match(
  terminalHeader,
  /window\.matchMedia\('\(max-width: 767px\)'\)/,
  'Terminal header must explicitly identify compact/mobile screens.'
);
assert.match(
  terminalHeader,
  /isCompactViewport && tradingMode === 'LIVE'[\s\S]*onChangeTradingMode\('SHADOW'\)/,
  'Compact/mobile screens must be forced out of live mode.'
);
assert.match(
  terminalHeader,
  /disabled=\{isCompactViewport(\s*\|\|[^}]*)?\}/,
  'The live-mode control must be disabled on compact/mobile screens.'
);

console.log('UI safety: 3 tests passed, 0 failed, 0 skipped.');
