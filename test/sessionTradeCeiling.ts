import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveServerSessionTradeCeiling } from '../server/autoTraderExecutor.js';

// Bounded per-session SHADOW entry ceiling (independent of the operator target).

test('server session trade ceiling: default 350, env-configurable, clamped', () => {
  assert.equal(resolveServerSessionTradeCeiling({} as NodeJS.ProcessEnv), 350, 'default ceiling is 350');
  assert.equal(resolveServerSessionTradeCeiling({ MARINEDRIVE_MAX_SESSION_TRADES: '100' } as NodeJS.ProcessEnv), 100);
  assert.equal(resolveServerSessionTradeCeiling({ MARINEDRIVE_MAX_SESSION_TRADES: '0' } as NodeJS.ProcessEnv), 350, 'zero falls back');
  assert.equal(resolveServerSessionTradeCeiling({ MARINEDRIVE_MAX_SESSION_TRADES: 'abc' } as NodeJS.ProcessEnv), 350);
  assert.equal(resolveServerSessionTradeCeiling({ MARINEDRIVE_MAX_SESSION_TRADES: '99999' } as NodeJS.ProcessEnv), 10000, 'upper clamp');
});

console.log('✓ Server session trade ceiling verified.');
