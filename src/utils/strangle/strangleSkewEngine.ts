// src/utils/strangle/strangleSkewEngine.ts
// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero importers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
// Dynamic skew management for rolling strangle-to-straddle station

export interface StrangleLeg {
  symbol: string;
  optionType: 'CALL' | 'PUT';
  strikePrice: number;
  delta: number;
  entryPrice: number;
  currentPrice: number;
  quantity: number;
  expiryDate: string;
}

export interface SkewMetrics {
  callDelta: number;
  putDelta: number;
  deltaImbalance: number; // callDelta - |putDelta|
  spotDistanceFromStrikes: number; // how far spot is from short strikes
  recommendedAction: 'HOLD' | 'ROLL_CALL_UP' | 'ROLL_PUT_DOWN' | 'ROLL_TO_STRADDLE' | 'CLOSE';
  rollTriggered: boolean;
}

const DELTA_IMBALANCE_THRESHOLD = 0.15;
const SPOT_DISTANCE_THRESHOLD_PCT = 2.0;
const ROLL_TO_STRADDLE_DELTA_THRESHOLD = 0.05;

export function calculateSkewMetrics(
  callLeg: StrangleLeg,
  putLeg: StrangleLeg,
  spotPrice: number
): SkewMetrics {
  const callDelta = callLeg.delta;
  const putDelta = Math.abs(putLeg.delta);
  const deltaImbalance = callDelta - putDelta;

  const callStrikeDist = Math.abs((callLeg.strikePrice - spotPrice) / spotPrice) * 100;
  const putStrikeDist = Math.abs((putLeg.strikePrice - spotPrice) / spotPrice) * 100;
  const spotDistanceFromStrikes = Math.min(callStrikeDist, putStrikeDist);

  let recommendedAction: SkewMetrics['recommendedAction'] = 'HOLD';
  let rollTriggered = false;

  // Check for roll to straddle (delta neutral target)
  if (Math.abs(deltaImbalance) <= ROLL_TO_STRADDLE_DELTA_THRESHOLD) {
    recommendedAction = 'ROLL_TO_STRADDLE';
    rollTriggered = true;
  }
  // Call delta too high - roll call up
  else if (deltaImbalance > DELTA_IMBALANCE_THRESHOLD) {
    recommendedAction = 'ROLL_CALL_UP';
    rollTriggered = true;
  }
  // Put delta too high - roll put down
  else if (deltaImbalance < -DELTA_IMBALANCE_THRESHOLD) {
    recommendedAction = 'ROLL_PUT_DOWN';
    rollTriggered = true;
  }
  // Spot moved far from short strikes - consider closing
  else if (spotDistanceFromStrikes > SPOT_DISTANCE_THRESHOLD_PCT) {
    recommendedAction = 'CLOSE';
    rollTriggered = true;
  }

  return {
    callDelta,
    putDelta,
    deltaImbalance,
    spotDistanceFromStrikes,
    recommendedAction,
    rollTriggered
  };
}

export function calculateRollStrikes(
  currentCallStrike: number,
  currentPutStrike: number,
  spotPrice: number,
  stepSize: number,
  action: SkewMetrics['recommendedAction']
): { newCallStrike: number; newPutStrike: number } {
  const atmStrike = Math.round(spotPrice / stepSize) * stepSize;

  switch (action) {
    case 'ROLL_CALL_UP':
      return {
        newCallStrike: currentCallStrike + stepSize,
        newPutStrike: currentPutStrike
      };
    case 'ROLL_PUT_DOWN':
      return {
        newCallStrike: currentCallStrike,
        newPutStrike: currentPutStrike - stepSize
      };
    case 'ROLL_TO_STRADDLE':
      return {
        newCallStrike: atmStrike,
        newPutStrike: atmStrike
      };
    default:
      return {
        newCallStrike: currentCallStrike,
        newPutStrike: currentPutStrike
      };
  }
}