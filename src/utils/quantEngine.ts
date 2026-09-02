import { CandleData, LiveTradeSignal, BacktestReport, AssetCategory } from '../types';

import {
  BSParams,
  normPdf,
  normCdf,
  calculateBlackScholes,
  solveImpliedVolatility
} from './quant/blackScholes';
import {
  ParsedContractSymbol,
  parseContractSymbol
} from './quant/symbolParser';
import {
  calculateEMA,
  calculateRSI,
  calculateUnderlyingTechnicals,
  deriveMarketRegime
} from './quant/technicalIndicators';
import {
  DEFAULT_EQUITY_PRICES,
  evaluateContractQuantMetrics
} from './quant/contractEvaluator';
import {
  scanGoldenFunnelUniverse,
  generateFreshRecalibratedSignal,
  getOrCreateSignalForSymbol,
  generateLiveSignals
} from './quant/signalScanner';
import {
  getFreezeLimitForSymbol,
  autoSliceOrderQuantity,
  calculateSlippageProtectedPrice
} from './quant/orderSlicing';
import {
  generateDemoCandles,
  runQuantBacktest
} from './quant/backtesting';
import {
  evaluatePcrConfluence,
  evaluateVixRegime,
  evaluateIvContext
} from './quant/confluenceEngine';
import {
  calculateTrailingStopLoss,
  calculateCapitalRiskSizing
} from './quant/positionRiskEngine';
import {
  getOptimizedAtmStrikeSubscriptions,
  KiteTickerHeartbeatGuard
} from './kiteTickerManager';
import {
  emitLearningOutcomeEvent,
  subscribeToLearningOutcomes
} from './learningEventBus';

export {
  normPdf,
  normCdf,
  calculateBlackScholes,
  solveImpliedVolatility,
  parseContractSymbol,
  calculateEMA,
  calculateRSI,
  calculateUnderlyingTechnicals,
  deriveMarketRegime,
  DEFAULT_EQUITY_PRICES,
  evaluateContractQuantMetrics,
  scanGoldenFunnelUniverse,
  generateFreshRecalibratedSignal,
  getOrCreateSignalForSymbol,
  generateLiveSignals,
  getFreezeLimitForSymbol,
  autoSliceOrderQuantity,
  calculateSlippageProtectedPrice,
  generateDemoCandles,
  runQuantBacktest,
  evaluatePcrConfluence,
  evaluateVixRegime,
  evaluateIvContext,
  calculateTrailingStopLoss,
  calculateCapitalRiskSizing,
  getOptimizedAtmStrikeSubscriptions,
  KiteTickerHeartbeatGuard,
  emitLearningOutcomeEvent,
  subscribeToLearningOutcomes
};
export type {
  BSParams,
  ParsedContractSymbol
};

// Tradable assets list for backwards compatibility with legacy chart/backtest views
export const TRADABLE_ASSETS: { symbol: string; category: AssetCategory; lotSize: number }[] = [
  { symbol: 'NIFTY 24650 CE', category: 'NIFTY_FNO', lotSize: 65 },
  { symbol: 'NIFTY 24600 CE', category: 'NIFTY_FNO', lotSize: 65 },
  { symbol: 'NIFTY 24500 CE', category: 'NIFTY_FNO', lotSize: 65 },
  { symbol: 'NIFTY 24500 PE', category: 'NIFTY_FNO', lotSize: 65 },
  { symbol: 'BANKNIFTY 52000 CE', category: 'BANKNIFTY_FNO', lotSize: 15 },
  { symbol: 'RELIANCE', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'TATAMOTORS', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'BAJFINANCE', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'TCS', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'HDFCBANK', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'ICICIBANK', category: 'EQUITY_INTRADAY', lotSize: 1 },
  { symbol: 'INFY', category: 'EQUITY_INTRADAY', lotSize: 1 }
];

