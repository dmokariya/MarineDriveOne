// src/utils/strategyTypes.ts
// Shared strategy-registry types. Kept in a leaf module so strategy group files
// can import the rule/signal shapes without creating an import cycle back to
// `strategyRegistry.ts` (which merges those groups).

import type { CandleData } from '../types';

export type StrategyVersion = string;

export interface StrategySignalResult {
  isQualified: boolean;
  direction: 'BUY' | 'SELL';
  modelScore: number; // 0 to 100
  stopLossPrice: number;
  targetPrice: number;
  rationale: string;
  invalidationReason?: string;
}

export interface DefinedStrategyRule {
  version: StrategyVersion;
  name: string;
  description: string;
  intendedTimeframe: '5m' | '15m';
  riskRewardTarget: number;
  maxHoldingDurationMins: number;
  entryConditionsDescription: string[];
  stopLossRule: string;
  profitTargetRule: string;
  invalidationRule: string;
  timeStopRule: string;
  evaluateSignal: (
    candles: CandleData[],
    currentLtp: number,
    rvol: number,
    isOption: boolean
  ) => StrategySignalResult;
}
