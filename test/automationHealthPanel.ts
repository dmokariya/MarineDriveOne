import assert from 'node:assert/strict';
import { classifyPositionLevels } from '../src/components/AutomationHealthPanel.js';
import type { ActivePosition } from '../src/types.js';

function pos(over: Partial<ActivePosition>): ActivePosition {
  return { status: 'OPEN', direction: 'BUY', entryPrice: 100, stopLossPrice: 95, targetPrice: 105, ...over } as ActivePosition;
}

// Correct geometry.
assert.equal(classifyPositionLevels(pos({})), 'VALID');
assert.equal(classifyPositionLevels(pos({ direction: 'SELL', stopLossPrice: 105, targetPrice: 95 })), 'VALID');

// Missing levels (e.g. a broker-held LIVE position) are NOT "invalid geometry".
assert.equal(classifyPositionLevels(pos({ stopLossPrice: 0, targetPrice: 0 })), 'MISSING_LEVELS');
assert.equal(classifyPositionLevels(pos({ stopLossPrice: undefined, targetPrice: undefined, initialStopLossPrice: undefined })), 'MISSING_LEVELS');

// Present but on the wrong side of entry = genuinely invalid geometry.
assert.equal(classifyPositionLevels(pos({ stopLossPrice: 105, targetPrice: 95 })), 'INVALID_GEOMETRY');
assert.equal(classifyPositionLevels(pos({ direction: 'SELL', stopLossPrice: 95, targetPrice: 105 })), 'INVALID_GEOMETRY');

// initialStopLossPrice takes precedence when present.
assert.equal(classifyPositionLevels(pos({ stopLossPrice: 95, initialStopLossPrice: 106, targetPrice: 105 })), 'INVALID_GEOMETRY');

console.log('automationHealthPanel tests passed');
