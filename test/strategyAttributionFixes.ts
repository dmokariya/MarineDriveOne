import test from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';
import { calculateCCI } from '../src/utils/technicalIndicators.js';
import type { CandleData } from '../src/types.js';

function mk(ts: number, open: number, high: number, low: number, close: number, volume = 1000): CandleData {
  return { time: new Date(ts).toISOString(), timestamp: ts, open, high, low, close, volume };
}

/** Alternating bars: yields CCI ≈ -66.7 with prev ≈ +66.7 (both neutral, no extreme cross). */
function alternatingNeutral(n = 30): CandleData[] {
  const out: CandleData[] = [];
  let p = 100;
  const t0 = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    p += i % 2 === 0 ? 0.28 : -0.28;
    out.push(mk(t0 + i * 60_000, p, p + 0.1, p - 0.1, p, 1000));
  }
  return out;
}

/** Steep decline then a sharp reversal bar: CCI crosses from < -100 back inside the band. */
function extremeCross(n = 30): CandleData[] {
  const out: CandleData[] = [];
  let p = 100;
  const t0 = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    p -= 1.0;
    out.push(mk(t0 + i * 60_000, p + 0.5, p + 0.6, p - 0.6, p, 1000));
  }
  const last = out[out.length - 1];
  const up = last.close * 1.05;
  out.push(mk(t0 + n * 60_000, last.close, up, last.close, up, 5000));
  return out;
}

test('CCI_EXTREME_V1 fires only on a genuine +/-100 cross, never in the neutral zone', () => {
  const cross = extremeCross();
  const crossCci = calculateCCI(cross);
  const crossPrev = calculateCCI(cross.slice(0, -1));
  const crossSig = STRATEGY_REGISTRY.CCI_EXTREME_V1.evaluateSignal(cross, cross[cross.length - 1].close, 1.5, true);
  assert.ok(crossPrev !== undefined && crossCci !== undefined && crossPrev < -100 && crossCci >= -100, 'fixture is a real oversold cross');
  assert.equal(crossSig.isQualified, true);
  assert.equal(crossSig.direction, 'BUY');

  // Regression guard for the old bug: CCI sitting in (-100, 0) with a prior bar
  // also inside the neutral band must NOT qualify (the previous code fired here,
  // contradicting the documented +/-100 extreme rule).
  const neutral = alternatingNeutral();
  const neutralCci = calculateCCI(neutral);
  const neutralPrev = calculateCCI(neutral.slice(0, -1));
  assert.ok(
    neutralPrev !== undefined && neutralCci !== undefined &&
    neutralPrev > -100 && neutralPrev < 100 && neutralCci > -100 && neutralCci < 0,
    'fixture is neutral-zone CCI on both bars'
  );
  const neutralSig = STRATEGY_REGISTRY.CCI_EXTREME_V1.evaluateSignal(neutral, neutral[neutral.length - 1].close, 1.5, true);
  assert.equal(neutralSig.isQualified, false, 'neutral-zone CCI must not qualify');
});

console.log('Strategy attribution fixes: CCI extreme-cross verified.');
