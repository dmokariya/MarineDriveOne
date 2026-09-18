import assert from 'node:assert/strict';
import fs from 'node:fs';

const terminalHeader = fs.readFileSync('src/components/TerminalHeader.tsx', 'utf8');
const liveArmModal = fs.readFileSync('src/components/LiveArmConfirmModal.tsx', 'utf8');
const alpacaRoutes = fs.readFileSync('server/routes/alpacaRoutes.ts', 'utf8');
const liveArmStore = fs.readFileSync('server/liveArmStore.ts', 'utf8');

// LIVE must be reachable from any viewport (no important operation requires a
// desktop), and must NOT be silently forced back to SHADOW by screen size.
assert.doesNotMatch(
  terminalHeader,
  /isCompactViewport && tradingMode === 'LIVE'/,
  'Live mode must not be policy-blocked by viewport size.'
);
assert.doesNotMatch(
  terminalHeader,
  /disabled=\{isCompactViewport/,
  'The LIVE control must not be disabled merely because the screen is small.'
);

// The deliberate two-step arming is the confirmation gate that replaced it.
assert.match(
  liveArmModal,
  /ARM LIVE/,
  'Live arming must start with an explicit ARM LIVE step.'
);
assert.match(
  liveArmModal,
  /CONFIRM LIVE/,
  'Live arming must require a second explicit CONFIRM LIVE step.'
);

// The server is the authority: real orders require an active arm.
assert.match(
  alpacaRoutes,
  /isLiveArmed\(\)/,
  'Order/cancel routes must check the server-side live arm before mutating broker state.'
);
assert.match(
  alpacaRoutes,
  /LIVE_NOT_ARMED/,
  'An unarmed live order must be refused with an explicit LIVE_NOT_ARMED code.'
);

// The arm must never survive a restart: it is in-memory only.
assert.doesNotMatch(
  liveArmStore,
  /from 'fs'|require\('fs'\)|writeFileSync|readFileSync/,
  'The live arm must never be persisted; a restart must always land SHADOW-safe.'
);

console.log('UI safety: 6 tests passed, 0 failed, 0 skipped.');
