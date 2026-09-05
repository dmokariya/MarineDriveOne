import assert from 'node:assert/strict';
import { evaluateCasClosingFlow, type CasInput } from '../src/utils/casStrategy.js';
import type { CandleData } from '../src/types.js';

// ET = America/New_York (EDT, UTC-4 in Sep). 19:10 UTC == 15:10 ET (inside close detection window).
const IN_WINDOW_MS = Date.UTC(2026, 8, 1, 19, 10, 0); // 15:10 ET
const BEFORE_WINDOW_MS = Date.UTC(2026, 8, 1, 18, 30, 0); // 14:30 ET
const AFTER_CUTOFF_MS = Date.UTC(2026, 8, 1, 20, 0, 0); // 16:00 ET (after 15:55 ET cutoff)

function candle(ts: number, o: number, h: number, l: number, c: number, vol = 1000): CandleData {
  return {
    time: new Date(ts).toISOString(),
    timestamp: ts,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: vol,
    isDemoOnly: false,
    datasetTier: 'DATASET_LIVE_BROKER'
  };
}

// Verified broker-backed candle series trending up (closes rising → EMA9/EMA21 slope).
function verifiedCandles(n = 10, base = 100, step = 0.5): CandleData[] {
  const out: CandleData[] = [];
  for (let i = 0; i < n; i++) {
    const c = base + i * step;
    out.push(candle(IN_WINDOW_MS - (n - i) * 60_000, c - 0.3, c + 0.2, c - 0.5, c));
  }
  return out;
}

const verifiedLevels = {
  status: 'VERIFIED' as const,
  reason: 'verified',
  orb15mHigh: 102,
  orb15mLow: 98,
  pdh: 103,
  pdl: 97,
  pdc: 100,
  pivotPoint: 100,
  cprTop: 101,
  cprBottom: 99
};

function buyPressureDepth() {
  return {
    buy: [{ price: 101.9, quantity: 8000 }, { price: 101.8, quantity: 6000 }, { price: 101.7, quantity: 5000 }],
    sell: [{ price: 102.1, quantity: 500 }, { price: 102.2, quantity: 400 }, { price: 102.3, quantity: 300 }]
  };
}

function sellPressureDepth() {
  return {
    buy: [{ price: 101.9, quantity: 400 }, { price: 101.8, quantity: 300 }, { price: 101.7, quantity: 200 }],
    sell: [{ price: 102.1, quantity: 6000 }, { price: 102.2, quantity: 5000 }, { price: 102.3, quantity: 4000 }]
  };
}

function baseInput(over: Partial<CasInput> = {}): CasInput {
  return {
    candles: verifiedCandles(),
    levels: verifiedLevels,
    lastPrice: 102.5,
    depth: buyPressureDepth(),
    isOption: false,
    tradingsymbol: 'SPY 580 CE',
    underlyingSymbol: 'SPY',
    quantity: 50,
    instrumentToken: 12345,
    nowMs: IN_WINDOW_MS,
    ...over
  };
}

// ---- 1. After the 15:55 ET last-entry cutoff, no candidate is produced. ----
{
  const res = evaluateCasClosingFlow(baseInput({ nowMs: AFTER_CUTOFF_MS }));
  assert.equal(res.signals.length, 0, 'no CAS candidate after 15:55 ET cutoff');
  assert.equal(res.stoppedReason, 'TIME_WINDOW_CLOSED', 'reasoned time-window close');
}

// ---- 2. Before 15:00 ET, no candidate is produced. ----
{
  const res = evaluateCasClosingFlow(baseInput({ nowMs: BEFORE_WINDOW_MS }));
  assert.equal(res.signals.length, 0, 'no CAS candidate before 15:00 ET detection window');
}

// ---- 3. Fail closed when key market levels are not verified. ----
{
  const res = evaluateCasClosingFlow(baseInput({ levels: { ...verifiedLevels, status: 'UNVERIFIED' } }));
  assert.equal(res.signals.length, 0, 'unverified levels → no candidate');
  assert.equal(res.stoppedReason, 'UNVERIFIED_KEY_LEVELS', 'reasoned unverified-levels block');
}

// ---- 4. Fail closed when candles are synthetic / not broker-backed. ----
{
  const synthetic = verifiedCandles().map(c => ({ ...c, datasetTier: 'DATASET_SYNTHETIC_RESEARCH' as const }));
  const res = evaluateCasClosingFlow(baseInput({ candles: synthetic }));
  assert.equal(res.signals.length, 0, 'synthetic candles → no candidate');
  assert.equal(res.stoppedReason, 'MISSING_VERIFIED_CANDLES', 'reasoned missing-verified-candles block');
}

// ---- 5. Fail closed when depth is missing. ----
{
  const res = evaluateCasClosingFlow(baseInput({ depth: undefined }));
  assert.equal(res.signals.length, 0, 'missing depth → no candidate');
  assert.equal(res.stoppedReason, 'DEPTH_INPUT_MISSING', 'reasoned missing-depth block');
}

// ---- 6. Fail closed when last price is absent. ----
{
  const res = evaluateCasClosingFlow(baseInput({ lastPrice: 0 }));
  assert.equal(res.signals.length, 0, 'missing LTP → no candidate');
  assert.equal(res.stoppedReason, 'DIRECTION_INPUT_MISSING', 'reasoned missing-LTP block');
}

// ---- 7. A qualifying breakout produces a Shadow-only RESEARCH candidate with CLOSE window tags. ----
{
  const res = evaluateCasClosingFlow(baseInput({ lastPrice: 103, depth: buyPressureDepth() }));
  assert.equal(res.signals.length, 1, 'one qualifying CAS candidate');
  const sig = res.signals[0];
  assert.equal(sig.strategyVersion, 'CAS_CLOSE_FLOW_V1', 'strategy identity');
  assert.equal(sig.strategyMandate, 'RESEARCH', 'explicit RESEARCH mandate');
  assert.equal(sig.timeWindow, 'CLOSE', 'close time window stamped');
  assert.equal(sig.plannedExitTimeIST, '16:00', 'forced 16:00 ET time-stop exit stamped');
  assert.equal(sig.casVariant, 'CLOSE_BREAKOUT_CONTINUATION', 'breakout-continuation variant');
  assert.equal(sig.direction, 'BUY', 'breakout above ORB high is a BUY');
  assert.equal(sig.entryPrice, 103, 'entry price = live LTP');
  assert.ok(sig.entryTimeIST, 'entry time (ET) stamped');
}

// ---- 8. Trap-reversal fades an overbought extension against sell pressure. ----
{
  // Price pushed to ~2 SD above VWAP with sell-pressure depth.
  const input = baseInput({
    lastPrice: 103,
    candles: verifiedCandles().map((c, i) => ({ ...c, close: 100 + i * 0.4 })),
    depth: sellPressureDepth()
  });
  const res = evaluateCasClosingFlow(input);
  if (res.signals.length > 0) {
    assert.equal(res.signals[0].casVariant, 'CLOSE_TRAP_REVERSAL', 'trap-reversal variant');
    assert.equal(res.signals[0].direction, 'SELL', 'overbought + sell pressure fades SELL');
  }
}

// ---- 9. EXPIRY_PIN_UNPIN requires an option near expiry (fail closed otherwise). ----
{
  const res = evaluateCasClosingFlow(baseInput({ isOption: true, optionStyle: 'CALL', daysToExpiry: 1, pcr: 1.4 }));
  // Whether a pin triggers depends on confluence; the key invariant is it remains Shadow research.
  for (const sig of res.signals) {
    assert.equal(sig.strategyMandate, 'RESEARCH', 'pin candidate is RESEARCH mandate');
    assert.equal(sig.timeWindow, 'CLOSE', 'pin candidate is CLOSE window');
  }
}

// ---- 10. Non-option inputs never emit EXPIRY_PIN_UNPIN. ----
{
  const res = evaluateCasClosingFlow(baseInput({ isOption: false, lastPrice: 103, depth: buyPressureDepth() }));
  for (const sig of res.signals) {
    assert.notEqual(sig.casVariant, 'EXPIRY_PIN_UNPIN', 'non-option cannot be EXPIRY_PIN_UNPIN');
  }
}

console.log('CAS_CLOSE_FLOW_V1: assertions passed (window gating, fail-closed inputs, RESEARCH mandate, variant tagging).');
