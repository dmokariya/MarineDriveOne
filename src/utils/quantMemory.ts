import { ActivePosition, LiveTradeSignal, OrderOrigin, EvidenceVerificationStatus, ExecutionStrategyTag, LegRoleTag } from '../types';
import { getStoredEmpiricalOutcomes, recordEmpiricalOutcome, syncEmpiricalOutcomesFromServer, type EmpiricalTradeOutcome } from './probabilityCalibrator';
import { calculateTransactionCosts } from './riskGate';
import { evaluateMarketCalendar, getTodayISTDateString } from './marketCalendar';
import { istMinutesOfDay, etDateKey } from './istClock';
import { saveTradeJournalRecordToFirestore } from '../services/firestoreDurableStore';
import { getTerminalAuthHeaders } from './authSession';
import { isVerifiedShadowPosition } from './shadowEvidence';
import { isOptionSymbol, optionStyleOfSymbol } from './occOptionParser';
import { shadowLifecycleTracker } from './shadowLifecycleTracker';
import { getReplayAndCounterfactualLearningFeedback, ReplayLearningFeedback } from './opportunityReplay';
import { deriveEvidenceDimensions } from './evidenceDimensions';
import { calculateCompletedTradeCapitalProductivity } from './capitalProductivityMetrics';
import { buildCapitalAllocationResearchReport, CapitalAllocationResearchReport } from './capitalAllocationResearch';
import { inferStrategyMandate, type StrategyMandateMetadata } from '../config/strategyMandates';
import { buildExceptionalOutcomeProvenance, type EventRegimeState, type OpportunityClassification } from './exceptionalOpportunity';
import { buildOutcomeProvenanceStamps } from './outcomeProvenance';
import { isShadowBookPosition } from './positionBook';
import type { ExitRetentionWatermark } from './exitRetentionStudy';
import { getOrCreateEvidenceConfigFreeze } from './evidenceConfigFreeze';
import { classifyTradeResult } from './tradeResult';

export interface QuantTradeRecord {
  id: string;
  tradingMode?: 'SHADOW' | 'LIVE';
  symbol: string;
  category: string;
  strategyVersion: string;
  strategyMandate?: StrategyMandateMetadata;
  strategyMandateVersion?: string | 'UNKNOWN' | 'LEGACY';
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnL: number;
  transactionCosts: number;
  slippageIncurred: number;
  realizedPnL: number; // Net PnL
  realizedPnLPct: number;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  exitReason: string; // e.g., 'TSL_AUTO_EXIT', 'TIME_STOP_EXIT', 'MANUAL_SQUAREOFF', 'TARGET_HIT'
  openedAtTime: string;
  closedAtTime: string;
  closedAtMs?: number;
  dateStr?: string; // YYYY-MM-DD
  isUndatedLegacy?: boolean; // When true, categorized into legacy/unverified dataset
  holdingTimeMins: number;
  winProbabilityPctAtEntry: number;
  predictionCapturedAtMs?: number;
  predictionVersion?: string;
  lessonLearned: string;
  origin?: OrderOrigin; // 'MANUAL' | 'AUTO'
  /** Evidence provenance: EXTERNAL broker positions are not learning evidence. */
  ownership?: 'MD' | 'EXTERNAL';
  signalId?: string;
  decisionId?: string;
  brokerOrderId?: string;
  brokerExitId?: string;
  fillPrice?: number;
  quoteSource?: string; // e.g. 'ALPACA_LIVE', 'MOCK_FEED'
  instrumentToken?: number | string;
  verificationStatus: EvidenceVerificationStatus; // 'UNVERIFIED' | 'BROKER_CONFIRMED' | 'ESTIMATED'
  executionStrategyTag?: ExecutionStrategyTag;
  legRoleTag?: LegRoleTag;
  comboGroupId?: string;
  entryOrderId?: string;
  entryTimeContext?: {
    marketRegime?: string;
    rvol?: number;
    vwap?: number;
    rsi?: number;
    atr?: number;
    spreadPct?: number;
    goldenGateScore?: number;
    keyMarketLevels?: {
      status: 'VERIFIED' | 'UNVERIFIED';
      reason: string;
      orb15mHigh: number;
      orb15mLow: number;
      pdh: number;
      pdl: number;
      pdc: number;
      pivotPoint: number;
      cprTop: number;
      cprBottom: number;
    };
  };
  capitalProductivityMetrics?: ReturnType<typeof calculateCompletedTradeCapitalProductivity>;
  opportunityClassification?: OpportunityClassification;
  opportunityClassificationReasons?: string[];
  eventState?: EventRegimeState;
  exceptionalManagementActivated?: boolean;
  exceptionalRunnerPolicy?: {
    partialProfitPermitted: boolean;
    runnerPermitted: boolean;
    protectiveStopRequired: true;
    protectiveStopPresent: boolean;
    maxExtensionMins: number;
    fallbackMode: 'NORMAL_DEFENSIVE';
  };
  portfolioRiskGovernor?: {
    decision: 'ALLOW' | 'REDUCE' | 'BLOCK';
    portfolioHeatPctAfter: number;
    candidateRiskUSD: number;
    reasonCodes: string[];
    learningOverrideAllowed: false;
  };
  // GGMD-028: immutable decision-time snapshot frozen at entry (never mutated downstream).
  decisionTimeSnapshot?: import('./decisionTimeSnapshot').DecisionTimeSnapshot;
  // Exit Retention Study (research-only, captured at close).
  profitGivebackLearning?: {
    peakProfitPct: number | null;
    givebackPct: number | null;
  };
  profitThresholdWatermarks?: ExitRetentionWatermark[];
  timeToMFESeconds?: number | null;
  // GG-EVID-02: frozen evidence-configuration generation active when this record
  // was closed (observational only; never read by trading/risk/learning logic).
  evidenceConfigVersion?: string;
}

export interface KeyMarketLevelsReport {
  totalWithLevels: number;
  verifiedLevelsCount: number;
  orbAboveHighWinRatePct: number;
  orbBelowLowWinRatePct: number;
  pdhBreakoutWinRatePct: number;
  pdlBreakdownWinRatePct: number;
  cprInsideWinRatePct: number;
}

export interface StrategyVersionReport {
  strategyVersion: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  grossPnLUSD: number;
  netPnLUSD: number;
  totalCostsUSD: number;
  totalSlippageUSD: number;
  avgReturnPct: number;
  profitFactor: number;
}

export interface QuantLearningSummary {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  totalGrossPnL: number;
  totalTransactionCosts: number;
  totalSlippageIncurred: number;
  totalRealizedPnL: number;
  tslExitCount: number;
  timeStopExitCount: number;
  callWinRatePct: number;
  putWinRatePct: number;
  equityWinRatePct: number;
  keyMarketLevelsReport?: KeyMarketLevelsReport;
  strategyVersionReports: Record<string, StrategyVersionReport>;
  learnedRules: string[];
  confidenceAdjustmentMap: Record<string, number>; // e.g. { PUT: -15, CAS: +5 }
  replayFeedback?: ReplayLearningFeedback;
  capitalAllocationResearchReport?: CapitalAllocationResearchReport;
}

const STORAGE_KEY = 'marinedrive_quant_trade_journal';
export const MAX_JOURNAL_RECORDS = 500;

/**
 * Generates ISO date string strictly in America/New_York (ET) timezone (YYYY-MM-DD).
 * (Kept the legacy `getISTDateStr` name for call-site compatibility; resolves to ET,
 * consistent with the `istClock` → `etClock` aliasing already used across the app.)
 */
export function getISTDateStr(dateOrMs: Date | number = new Date()): string {
  try {
    const d = typeof dateOrMs === 'number' ? new Date(dateOrMs) : dateOrMs;
    if (isNaN(d.getTime())) return 'UNKNOWN_DATE';
    // Reuse the cached canonical ET date key (toLocaleDateString rebuilt an ICU
    // formatter per call, pegging the CPU on per-row loops over large stores).
    return etDateKey(d.getTime());
  } catch {
    return 'UNKNOWN_DATE';
  }
}

export function isTodayTrade(record: QuantTradeRecord): boolean {
  if (!record) return false;
  if (record.dateStr === 'UNKNOWN_DATE' || record.dateStr === 'HISTORICAL_UNKNOWN') return false;

  const todayIST = getISTDateStr();
  if (record.dateStr && record.dateStr.length === 10 && record.dateStr !== 'UNKNOWN_DATE') {
    return record.dateStr === todayIST;
  }
  if (record.closedAtMs && record.closedAtMs > 0) {
    const tradeIST = getISTDateStr(record.closedAtMs);
    return tradeIST === todayIST;
  }
  // Missing timestamps mean UNKNOWN_DATE, never assume today
  return false;
}

// Get all logged trades with auto-sanitization to prevent shadow trades from leaking into Live Kite Ledger
export function getQuantTradeJournal(): QuantTradeRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return [];
    const parsed: QuantTradeRecord[] = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];

    let hasModifications = false;
    const sanitized = parsed.map((t) => {
      // Check if this record is a shadow or simulated trade
      const isShadowByIndicator =
        t.tradingMode === 'SHADOW' ||
        !t.tradingMode ||
        (t.id && (t.id.includes('shadow') || t.id.includes('simulated') || t.id.includes('test'))) ||
        (t.exitReason && (t.exitReason.includes('SHADOW') || t.exitReason.includes('SIMULATED')));

      const correctMode: 'SHADOW' | 'LIVE' = isShadowByIndicator ? 'SHADOW' : 'LIVE';

      if (t.tradingMode !== correctMode || !t.dateStr || !t.closedAtMs) {
        hasModifications = true;
        return {
          ...t,
          tradingMode: correctMode,
          dateStr: t.dateStr || (t.closedAtMs ? getISTDateStr(t.closedAtMs) : 'UNKNOWN_DATE'),
          closedAtMs: t.closedAtMs || 0
        };
      }
      return t;
    });

    if (hasModifications) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      } catch {}
    }

    return sanitized;
  } catch (e) {
    console.error('Error reading quant trade journal:', e);
    return [];
  }
}

export function getEtTimeBucket(date: Date = new Date()): 'OPENING_ORB' | 'MIDDAY_CONSOLIDATION' | 'AFTERNOON_TREND' {
  const timeInMinutes = istMinutesOfDay(date.getTime()); // ET (via etClock shim)
  
  if (timeInMinutes < 10 * 60 + 15) { // before 10:15 ET (opening range)
    return 'OPENING_ORB';
  } else if (timeInMinutes < 13 * 60 + 30) { // 10:15 - 13:30 ET
    return 'MIDDAY_CONSOLIDATION';
  } else {
    return 'AFTERNOON_TREND'; // 13:30+ ET
  }
}

// Save a new trade record to the journal with rigorous cost & slippage accounting
export function normalizeEmpiricalMarketRegime(regime?: string): 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY' | 'UNKNOWN' {
  switch (regime) {
    case 'BULLISH_TREND':
    case 'BULL_TREND_STRONG':
    case 'BULL_TREND_PULLBACK':
      return 'BULLISH_TREND';
    case 'BEARISH_TREND':
    case 'BEAR_TREND_STRONG':
    case 'BEAR_TREND_PULLBACK':
      return 'BEARISH_TREND';
    case 'HIGH_VOLATILITY':
    case 'HIGH_VOLATILITY_EXPANSION':
      return 'HIGH_VOLATILITY';
    case 'CHOPPY_SIDEWAYS':
    case 'RANGE_BOUND_LOW_VOL':
    case 'RANGE_BOUND_HIGH_VOL':
    case 'BREAKOUT_PENDING':
      return 'CHOPPY_SIDEWAYS';
    default:
      return 'UNKNOWN';
  }
}

export function recordClosedTradeToJournal(pos: ActivePosition, exitReason: string): QuantTradeRecord | null {
  // Shared-account guard: a LIVE position this app did not open (or whose
  // ownership could not be proven) must never become MarineDrive learning
  // evidence, even if it disappears from the broker. Fail closed on unknown.
  if (pos.mode === 'LIVE' && pos.ownership !== 'MD') return null;
  const currentJournal = getQuantTradeJournal();
  
  const isOption = isOptionSymbol(pos.symbol) || isOptionSymbol(pos.tradingsymbol);
  const isDerivativeExchange = pos.exchange === 'NFO' || pos.exchange === 'BFO';
  // Canonical quantity unit is SHARES everywhere (options normalized to 100 shares
  // per contract at entry and reconciliation); no contract multiplier is applied.
  const shares = Math.max(0, Number(pos.quantity) || 0);
  const costSegment: 'OPTION' | 'FUTURE' | 'EQUITY_INTRADAY' = isOption
    ? 'OPTION'
    : isDerivativeExchange
      ? 'FUTURE'
      : 'EQUITY_INTRADAY';
  const costExchange = isOption ? 'OPRA' : 'NASDAQ';
  const openedInMarketHours = Boolean(pos.openedAtMs) && evaluateMarketCalendar(new Date(pos.openedAtMs!)).isOpen;
  const closedInMarketHours = evaluateMarketCalendar(new Date()).isOpen;
  const isOffHoursEvidence = !openedInMarketHours || !closedInMarketHours;
  const priceDiff = pos.direction === 'BUY' ? pos.currentPrice - pos.entryPrice : pos.entryPrice - pos.currentPrice;
  const grossPnL = +(priceDiff * shares).toFixed(2);
  
  // US statutory costs (SEC §31, FINRA TAF, OCC fee, Alpaca $0 commission).
  const txCostResult = calculateTransactionCosts(
    pos.direction === 'BUY' ? pos.entryPrice : pos.currentPrice,
    pos.direction === 'BUY' ? pos.currentPrice : pos.entryPrice, shares, costSegment, costExchange);
  const transactionCosts = +txCostResult.totalCostUSD.toFixed(2);

  // Market impact slippage beyond quoted bid-ask spread
  // If exit price was determined from executable best bid/ask, the spread is already accounted in grossPnL.
  // We only assign additional market-impact slippage if explicitly estimated.
  const additionalMarketImpactPerUnit = !pos.entryDepth && pos.entryTimeContext?.estimatedSlippage
    ? Math.max(0, pos.entryTimeContext.estimatedSlippage - (pos.entryPrice * (pos.entryTimeContext.spreadPct ? pos.entryTimeContext.spreadPct / 200 : 0.0005)))
    : 0;
  const slippageIncurred = +(additionalMarketImpactPerUnit * shares).toFixed(2);

  // Net realized PnL after all taxes and incremental market impact
  const netRealizedPnL = +(grossPnL - transactionCosts - slippageIncurred).toFixed(2);
  const realizedPnLPct = pos.entryPrice > 0 ? +((netRealizedPnL / (pos.entryPrice * shares)) * 100).toFixed(2) : 0;
  const capitalProductivityMetrics = calculateCompletedTradeCapitalProductivity(
    pos,
    netRealizedPnL,
    transactionCosts + slippageIncurred
  );
  
  // Risk-relative outcome classification (WIN/LOSS/BREAKEVEN). R needs a REAL stop;
  // without one, fall back to notional-relative (using stop=0 would fabricate a huge
  // risk basis and a near-zero R). Was an absolute ±$10 band.
  const stopBasis = Number(pos.stopLossPrice || pos.initialStopLossPrice || 0);
  const entryRiskBasis = stopBasis > 0 ? Math.abs((pos.entryPrice || 0) - stopBasis) * shares : 0;
  const outcomeResult: 'WIN' | 'LOSS' | 'BREAKEVEN' = classifyTradeResult({
    rMultiple: entryRiskBasis > 0 ? netRealizedPnL / entryRiskBasis : undefined,
    netPnl: netRealizedPnL,
    notional: (pos.entryPrice || 0) * shares
  });
  const isWin = outcomeResult === 'WIN';

  const strategyVersion = pos.strategyVersion || 'SHADOW_EXPLORATION_V1';
  const strategyMandate = inferStrategyMandate(strategyVersion);
  const upperSymbol = pos.symbol.toUpperCase();
  const isIndexDerivative = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'BANKEX']
    .some(indexName => upperSymbol.includes(indexName));
  const categoryType = isOption && isIndexDerivative
    ? 'INDEX_FNO'
    : isOption ? 'STOCK_FNO' : 'EQUITY_INTRADAY';
  const evidenceDimensions = deriveEvidenceDimensions({
    symbol: pos.symbol,
    exchange: pos.exchange,
    direction: pos.direction,
    isOptionSell: pos.isOptionSell,
    expiryDate: (pos as ActivePosition & { expiryDate?: string }).expiryDate
  });

  // Compute R-Multiple using actual entry risk in INR
  const defaultSlPrice = pos.direction === 'BUY' ? pos.entryPrice * 0.95 : pos.entryPrice * 1.05;
  const entrySlPrice = pos.stopLossPrice || defaultSlPrice;
  const entryRiskPerUnit = Math.max(0.1, Math.abs(pos.entryPrice - entrySlPrice));
  const entryRiskUSD = entryRiskPerUnit * shares;
  const rMultiple = entryRiskUSD > 0 ? +(netRealizedPnL / entryRiskUSD).toFixed(2) : +(realizedPnLPct / 10).toFixed(2);
  const exceptionalProvenance = buildExceptionalOutcomeProvenance({
    classification: {
      classification: (pos.opportunityClassification || pos.entryTimeContext?.opportunityClassification || 'NORMAL') as OpportunityClassification,
      reasons: pos.opportunityClassificationReasons || pos.entryTimeContext?.opportunityClassificationReasons || [],
      eventState: (pos.eventState || pos.entryTimeContext?.eventState || 'NORMAL') as EventRegimeState,
      supportCount: (pos.opportunityClassificationReasons || pos.entryTimeContext?.opportunityClassificationReasons || []).length,
      executionRisk: (pos.eventState || pos.entryTimeContext?.eventState) === 'EVENT_ACTIVE' ? 'ELEVATED' : 'NORMAL',
      exceptionalManagementAllowed: pos.exceptionalManagementActivated === true || pos.entryTimeContext?.exceptionalManagementActivated === true,
      shouldHaltTrading: false
    },
    policy: pos.exceptionalRunnerPolicy || pos.entryTimeContext?.exceptionalRunnerPolicy
  });

  let lesson = '';
  if (exitReason.includes('TRAILING_STOP')) {
    lesson = isWin 
      ? `🟢 TSL Locked in +$${netRealizedPnL.toFixed(2)} net profit before trend reversal.`
      : `🔴 TSL Cut loss at ${realizedPnLPct.toFixed(2)}% before deeper market drawdown.`;
  } else if (exitReason.includes('TIME_STOP')) {
    lesson = `⏱️ Stagnant trade exited after ${pos.holdingTimeMins || 12} mins to prevent Option Theta decay.`;
  } else if (isWin) {
    lesson = `🟢 Successful directional trade on ${pos.symbol} via ${strategyVersion}. High Delta alignment paid off (+$${netRealizedPnL.toFixed(2)}).`;
  } else {
    lesson = `🔴 Loss incurred (${realizedPnLPct.toFixed(2)}%). Net P&L: $${netRealizedPnL.toFixed(2)} after $${transactionCosts.toFixed(2)} taxes.`;
  }

  // Strict discrimination between SHADOW and LIVE trades. Broker-held paper
  // positions (mode LIVE + isPaper true) are NOT simulations and must not be
  // journaled as Shadow evidence — see isShadowBookPosition.
  const isExplicitShadow = isShadowBookPosition(pos);

  const mode: 'SHADOW' | 'LIVE' = isExplicitShadow ? 'SHADOW' : (pos.mode === 'LIVE' ? 'LIVE' : 'SHADOW');
  const timeBucket = getEtTimeBucket();
  const nowMs = Date.now();
  const todayStr = getTodayISTDateString(new Date(nowMs));

  // Verification Check:
  // 1. LIVE trades with broker order ID, fill price, quote source, and timestamp -> BROKER_CONFIRMED
  // 2. SHADOW trades with real Zerodha quote source, valid entry/exit timestamps, and genuine prices -> VERIFIED_SHADOW
  const isBrokerVerified = Boolean(
    pos.brokerOrderId &&
    pos.brokerExitId &&
    pos.fillPrice &&
    pos.fillPrice > 0 &&
    pos.quoteSource &&
    pos.timestamp &&
    pos.mode === 'LIVE'
  );

  const isVerifiedShadow = isVerifiedShadowPosition(pos, nowMs);

  const verificationStatus: EvidenceVerificationStatus = isBrokerVerified 
    ? 'BROKER_CONFIRMED' 
    : isVerifiedShadow
    ? 'VERIFIED_SHADOW'
    : (pos.mode === 'LIVE' ? 'UNVERIFIED' : 'ESTIMATED');

  const isEvidenceVerified = !isOffHoursEvidence && (isBrokerVerified || isVerifiedShadow);

  const newRecord: QuantTradeRecord = {
    id: `journal-${mode.toLowerCase()}-${nowMs}-${Math.floor(Math.random() * 1000)}`,
    tradingMode: mode,
    symbol: pos.symbol,
    category: categoryType,
    strategyVersion,
    strategyMandate: strategyMandate.mandate,
    strategyMandateVersion: strategyMandate.mandateVersion,
    direction: pos.direction,
    entryPrice: pos.entryPrice,
    exitPrice: pos.currentPrice,
    quantity: pos.quantity,
    grossPnL,
    transactionCosts,
    slippageIncurred,
    realizedPnL: netRealizedPnL,
    realizedPnLPct,
    result: outcomeResult,
    exitReason,
    openedAtTime: pos.timestamp || new Date().toLocaleTimeString(),
    closedAtTime: new Date().toLocaleTimeString(),
    closedAtMs: nowMs,
    dateStr: todayStr,
    isUndatedLegacy: false,
    holdingTimeMins: pos.holdingTimeMins || 0,
    winProbabilityPctAtEntry: typeof pos.winProbabilityPct === 'number' && !isNaN(pos.winProbabilityPct) ? pos.winProbabilityPct : 0,
    lessonLearned: lesson,
    origin: pos.origin || 'MANUAL',
    ownership: pos.ownership,
    predictionCapturedAtMs: Number(pos.openedAtMs) || undefined,
    predictionVersion: pos.entryTimeContext?.predictionVersion,
    signalId: pos.signalId,
    decisionId: pos.decisionId,
    brokerOrderId: pos.brokerOrderId,
    brokerExitId: pos.brokerExitId,
    fillPrice: pos.fillPrice || pos.entryPrice,
    quoteSource: pos.quoteSource || (mode === 'LIVE' || isVerifiedShadow ? 'ALPACA_LIVE' : 'SHADOW_SIMULATED'),
    instrumentToken: pos.instrumentToken,
    verificationStatus,
    executionStrategyTag: pos.executionStrategyTag,
    legRoleTag: pos.legRoleTag,
    comboGroupId: pos.comboGroupId,
    entryOrderId: pos.orderId,
    entryTimeContext: pos.entryTimeContext,
    capitalProductivityMetrics,
    portfolioRiskGovernor: pos.portfolioRiskGovernor || pos.entryTimeContext?.portfolioRiskGovernor,
    // GGMD-028: carry the frozen decision-time snapshot unchanged into the record.
    decisionTimeSnapshot: pos.decisionTimeSnapshot,
    // Exit Retention Study: captured vs surrendered (research-only, never affects execution).
    profitGivebackLearning: {
      peakProfitPct: typeof pos.mfePct === 'number' && Number.isFinite(pos.mfePct) ? +pos.mfePct.toFixed(2) : null,
      givebackPct: typeof pos.mfePct === 'number' && Number.isFinite(pos.mfePct)
        ? +Math.max(0, pos.mfePct - realizedPnLPct).toFixed(2)
        : null
    },
    // GG-EVID-02: stamp the frozen evidence-config generation (observational only).
    evidenceConfigVersion: getOrCreateEvidenceConfigFreeze(nowMs).configVersion,
    ...exceptionalProvenance
  };

  const updatedJournal = [newRecord, ...currentJournal].slice(0, MAX_JOURNAL_RECORDS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedJournal));
  } catch (e) {
    console.error('Error saving quant trade journal to localStorage:', e);
    return null;
  }

  try {
    // Feed empirical outcome directly into probability calibrator & SQLite database (single point of truth)
    const outcomePayload = {
      id: newRecord.id,
      strategyVersion,
      strategyMandate: strategyMandate.mandate,
      strategyMandateVersion: strategyMandate.mandateVersion,
      ...buildOutcomeProvenanceStamps({
        predictionVersion: pos.entryTimeContext?.predictionVersion,
        explorationRole: pos.entryTimeContext?.explorationRole
      }),
      symbol: newRecord.symbol,
      category: categoryType as 'INDEX_FNO' | 'STOCK_FNO' | 'EQUITY_INTRADAY',
      ...evidenceDimensions,
      marketRegime: normalizeEmpiricalMarketRegime(pos.entryTimeContext?.marketRegime),
      keyMarketLevels: pos.entryTimeContext?.keyMarketLevels,
      timeBucket,
      entryPrice: newRecord.entryPrice,
      exitPrice: newRecord.exitPrice,
      quantity: newRecord.quantity,
      grossPnlUSD: grossPnL,
      netPnlUSD: netRealizedPnL,
      rMultiple,
      costsUSD: transactionCosts + slippageIncurred,
      result: outcomeResult,
      timestampMs: Date.now(),
      tradingMode: mode,
      // Paper-vs-real provenance: only a broker-held PAPER position (mode LIVE +
      // isPaper) is flagged, so simulated/paper/real fills stay distinguishable.
      isPaper: mode === 'LIVE' && pos.isPaper === true,
      isExecutionVerified: isEvidenceVerified ? 1 : 0,
      quoteSource: pos.quoteSource || (mode === 'LIVE' || isVerifiedShadow ? 'ALPACA_LIVE' : 'SHADOW_SIMULATED'),
      depthAvailable: (pos.quoteSource === 'ALPACA_LIVE' || isVerifiedShadow) ? 1 : 0,
      executionQuality: isOffHoursEvidence ? 'OFF_HOURS_EXCLUDED' : (isBrokerVerified ? 'VERIFIED_DEPTH' : (isVerifiedShadow ? 'VERIFIED_SHADOW' : 'UNVERIFIED_LTP')),
      brokerOrderId: pos.brokerOrderId,
      brokerExitId: pos.brokerExitId,
      origin: newRecord.origin,
      capitalProductivityMetrics,
      portfolioRiskGovernor: newRecord.portfolioRiskGovernor,
      decisionTimeSnapshot: newRecord.decisionTimeSnapshot,
      ...exceptionalProvenance,
      evidenceProof: mode === 'SHADOW' ? {
        entryDepth: pos.entryDepth,
        exitDepth: pos.exitDepth,
        direction: pos.direction,
        openedAtMs: Number(pos.openedAtMs),
        instrumentToken: pos.instrumentToken!,
        exitInstrumentToken: pos.exitInstrumentToken!,
        lotSizeAtEntry: Number(pos.lotSizeAtEntry),
        bidPriceAtEntry: Number(pos.bidPriceAtEntry),
        askPriceAtEntry: Number(pos.askPriceAtEntry),
        executableDepthAtEntry: Number(pos.executableDepthAtEntry),
        bidPriceAtExit: Number(pos.bidPriceAtExit),
        askPriceAtExit: Number(pos.askPriceAtExit),
        executableDepthAtExit: Number(pos.executableDepthAtExit),
        entryQuoteTimestampMs: Number(pos.entryQuoteTimestampMs),
        exitQuoteTimestampMs: Number(pos.exitQuoteTimestampMs)
      } : undefined
    };

    // Single source of truth for both cache and SQLite persistence
    recordEmpiricalOutcome(outcomePayload);
    if (mode === 'SHADOW') {
      shadowLifecycleTracker.registerShadowClosure(pos, outcomePayload);
    }

    // Do not create a microstructure execution record here: ActivePosition does not
    // retain measured queue depth, requested entry price, or broker latency. Logging
    // guessed values would make the execution-quality analytics misleading.

    // Persist to audit log file and Firestore in browser environment
    if (typeof window !== 'undefined') {
      fetch('/api/data-files/record-journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify(newRecord)
      }).then((res) => {
        if (!res.ok) {
          console.warn(`[QuantMemory] Failed to record journal to server (${res.status} ${res.statusText})`);
        }
      }).catch(err => console.warn('Failed to sync journal to server file:', err));

      // Also trigger server-side quant memory snapshot sync
      fetch('/api/quant-memory/sync-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() }
      }).then((res) => {
        if (!res.ok) {
          console.warn(`[QuantMemory] Failed to sync snapshot on server (${res.status} ${res.statusText})`);
        }
      }).catch(err => console.warn('Failed to auto-sync quant snapshot:', err));

      // Persist to Firestore for durable cloud backup
      saveTradeJournalRecordToFirestore(newRecord).catch(err => console.warn('[QuantMemory] Failed to persist journal to Firestore:', err));

      // C1/C2: feed the server risk circuit breakers with real broker P&L. Only
      // LIVE (real/paper Alpaca) outcomes may move the daily-loss and
      // consecutive-loss counters; SHADOW simulations must never trip them.
      if (mode === 'LIVE') {
        fetch('/api/server/record-trade-result', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
          body: JSON.stringify({ pnlUSD: netRealizedPnL })
        }).catch(err => console.warn('Failed to record trade result to risk store:', err));
      }
    }
  } catch (e) {
    console.error('Error saving quant trade journal:', e);
  }

  return newRecord;
}

/**
 * Hydrates trade journal from Firestore durable storage
 */
export function hydrateTradeJournalFromDurableSource(durableJournal: QuantTradeRecord[]): void {
  if (!Array.isArray(durableJournal) || durableJournal.length === 0) return;
  const existing = getQuantTradeJournal();
  const map = new Map<string, QuantTradeRecord>();
  existing.forEach(r => map.set(r.id, r));
  durableJournal.forEach(r => map.set(r.id, r));
  const merged = Array.from(map.values()).sort((a, b) => (b.closedAtMs || 0) - (a.closedAtMs || 0));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch (err) {
    console.warn('[QuantMemory] Failed to save merged journal to localStorage:', err);
  }
}

// Quant Self-Learning Engine: Analyzes journal and outputs learned rules, score adjustments & multi-strategy reports
export function analyzeQuantJournal(journalOverride?: QuantTradeRecord[], empiricalOutcomesOverride?: EmpiricalTradeOutcome[]): QuantLearningSummary {
  const journal = journalOverride ?? getQuantTradeJournal();

  if (journal.length === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRatePct: 0,
      totalGrossPnL: 0,
      totalTransactionCosts: 0,
      totalSlippageIncurred: 0,
      totalRealizedPnL: 0,
      tslExitCount: 0,
      timeStopExitCount: 0,
      callWinRatePct: 0,
      putWinRatePct: 0,
      equityWinRatePct: 0,
      strategyVersionReports: {},
      learnedRules: [
        '🧠 Quant Engine Initialized: Awaiting live trade outcomes to establish statistical confidence multipliers.',
        '📌 System continuously logs Trailing Stop Loss & Time-Stop exits to optimize future signal recommendations.'
      ],
      confidenceAdjustmentMap: { CALL: 0, PUT: -15, CAS: 5, EQUITY: 0 }
    };
  }

  const totalTrades = journal.length;
  const winningTrades = journal.filter((t) => t.result === 'WIN').length;
  const losingTrades = journal.filter((t) => t.result === 'LOSS').length;
  const winRatePct = +((winningTrades / totalTrades) * 100).toFixed(1);
  const totalGrossPnL = +journal.reduce((acc, t) => acc + (t.grossPnL ?? t.realizedPnL), 0).toFixed(2);
  const totalTransactionCosts = +journal.reduce((acc, t) => acc + (t.transactionCosts ?? 40), 0).toFixed(2);
  const totalSlippageIncurred = +journal.reduce((acc, t) => acc + (t.slippageIncurred ?? 0), 0).toFixed(2);
  const totalRealizedPnL = +journal.reduce((acc, t) => acc + (t.realizedPnL ?? 0), 0).toFixed(2);

  const tslExits = journal.filter((t) => (t.exitReason ?? '').includes('TRAILING_STOP')).length;
  const timeStopExits = journal.filter((t) => (t.exitReason ?? '').includes('TIME_STOP')).length;

  // Breakdown by option style (OCC-aware: the previous includes('CE'/'PE') tests
  // filed every US OCC option under "equity").
  const callTrades = journal.filter((t) => optionStyleOfSymbol(t.symbol) === 'CALL');
  const putTrades = journal.filter((t) => optionStyleOfSymbol(t.symbol) === 'PUT');
  const equityTrades = journal.filter((t) => optionStyleOfSymbol(t.symbol) === 'EQUITY');

  const callWinRatePct = callTrades.length > 0 
    ? +((callTrades.filter((t) => t.result === 'WIN').length / callTrades.length) * 100).toFixed(1)
    : 0;

  const putWinRatePct = putTrades.length > 0 
    ? +((putTrades.filter((t) => t.result === 'WIN').length / putTrades.length) * 100).toFixed(1)
    : 0;

  const equityWinRatePct = equityTrades.length > 0 
    ? +((equityTrades.filter((t) => t.result === 'WIN').length / equityTrades.length) * 100).toFixed(1)
    : 0;

  // Multi-Strategy Version Performance Segmentation
  const strategyVersionReports: Record<string, StrategyVersionReport> = {};
  const sumReturnPctAcc: Record<string, number> = {};
  const grossGainsAcc: Record<string, number> = {};
  const grossLossesAcc: Record<string, number> = {};
  for (const t of journal) {
    const v = t.strategyVersion || 'LEGACY_V1';
    if (!strategyVersionReports[v]) {
      strategyVersionReports[v] = {
        strategyVersion: v,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        winRatePct: 0,
        grossPnLUSD: 0,
        netPnLUSD: 0,
        totalCostsUSD: 0,
        totalSlippageUSD: 0,
        avgReturnPct: 0,
        profitFactor: 1.0
      };
      sumReturnPctAcc[v] = 0;
      grossGainsAcc[v] = 0;
      grossLossesAcc[v] = 0;
    }
    const r = strategyVersionReports[v];
    r.totalTrades += 1;
    if (t.result === 'WIN') r.winningTrades += 1;
    else if (t.result === 'LOSS') r.losingTrades += 1;
    r.grossPnLUSD += (t.grossPnL ?? t.realizedPnL);
    r.netPnLUSD += t.realizedPnL;
    r.totalCostsUSD += (t.transactionCosts ?? 40);
    r.totalSlippageUSD += (t.slippageIncurred ?? 0);
    sumReturnPctAcc[v] += (t.realizedPnLPct || 0);
    if (t.realizedPnL > 0) grossGainsAcc[v] += t.realizedPnL;
    else if (t.realizedPnL < 0) grossLossesAcc[v] += t.realizedPnL;
  }

  for (const v in strategyVersionReports) {
    const r = strategyVersionReports[v];
    const sumReturnPct = sumReturnPctAcc[v] || 0;
    const grossGains = grossGainsAcc[v] || 0;
    const grossLosses = Math.abs(grossLossesAcc[v] || 0);

    r.winRatePct = r.totalTrades > 0 ? +((r.winningTrades / r.totalTrades) * 100).toFixed(1) : 0;
    r.grossPnLUSD = +r.grossPnLUSD.toFixed(2);
    r.netPnLUSD = +r.netPnLUSD.toFixed(2);
    r.totalCostsUSD = +r.totalCostsUSD.toFixed(2);
    r.totalSlippageUSD = +r.totalSlippageUSD.toFixed(2);
    r.avgReturnPct = r.totalTrades > 0 ? +(sumReturnPct / r.totalTrades).toFixed(2) : 0;
    r.profitFactor = grossLosses > 0 ? +(grossGains / grossLosses).toFixed(2) : (grossGains > 0 ? 99.9 : 1.0);
  }

  // Key Market Levels (PDH, PDL, CPR, ORB 15m) Statistical Breakdown
  const tradesWithLevels = journal.filter(t => t.entryTimeContext?.keyMarketLevels?.status === 'VERIFIED');
  const orbAboveHighTrades = tradesWithLevels.filter(t => {
    const lvl = t.entryTimeContext?.keyMarketLevels;
    return lvl && lvl.orb15mHigh > 0 && t.entryPrice >= lvl.orb15mHigh;
  });
  const orbBelowLowTrades = tradesWithLevels.filter(t => {
    const lvl = t.entryTimeContext?.keyMarketLevels;
    return lvl && lvl.orb15mLow > 0 && t.entryPrice <= lvl.orb15mLow;
  });
  const pdhBreakoutTrades = tradesWithLevels.filter(t => {
    const lvl = t.entryTimeContext?.keyMarketLevels;
    return lvl && lvl.pdh > 0 && t.entryPrice >= lvl.pdh;
  });
  const pdlBreakdownTrades = tradesWithLevels.filter(t => {
    const lvl = t.entryTimeContext?.keyMarketLevels;
    return lvl && lvl.pdl > 0 && t.entryPrice <= lvl.pdl;
  });
  const cprInsideTrades = tradesWithLevels.filter(t => {
    const lvl = t.entryTimeContext?.keyMarketLevels;
    return lvl && lvl.cprTop > 0 && lvl.cprBottom > 0 && t.entryPrice >= lvl.cprBottom && t.entryPrice <= lvl.cprTop;
  });

  const keyMarketLevelsReport: KeyMarketLevelsReport = {
    totalWithLevels: tradesWithLevels.length,
    verifiedLevelsCount: tradesWithLevels.length,
    orbAboveHighWinRatePct: orbAboveHighTrades.length > 0
      ? +((orbAboveHighTrades.filter(t => t.result === 'WIN').length / orbAboveHighTrades.length) * 100).toFixed(1)
      : 0,
    orbBelowLowWinRatePct: orbBelowLowTrades.length > 0
      ? +((orbBelowLowTrades.filter(t => t.result === 'WIN').length / orbBelowLowTrades.length) * 100).toFixed(1)
      : 0,
    pdhBreakoutWinRatePct: pdhBreakoutTrades.length > 0
      ? +((pdhBreakoutTrades.filter(t => t.result === 'WIN').length / pdhBreakoutTrades.length) * 100).toFixed(1)
      : 0,
    pdlBreakdownWinRatePct: pdlBreakdownTrades.length > 0
      ? +((pdlBreakdownTrades.filter(t => t.result === 'WIN').length / pdlBreakdownTrades.length) * 100).toFixed(1)
      : 0,
    cprInsideWinRatePct: cprInsideTrades.length > 0
      ? +((cprInsideTrades.filter(t => t.result === 'WIN').length / cprInsideTrades.length) * 100).toFixed(1)
      : 0
  };

  // Automated Lessons Learned Synthesis with statistical sample tiering
  const learnedRules: string[] = [];
  const confidenceAdjustmentMap: Record<string, number> = { CALL: 0, PUT: 0, CAS: 0, EQUITY: 0 };

  if (putTrades.length >= 100 && putWinRatePct < 40) {
    learnedRules.push(`PE Option Underperformance (N=${putTrades.length} ≥ 100): recorded win rate ${putWinRatePct}%; statistically eligible for -15 score adjustment.`);
    confidenceAdjustmentMap.PUT = -15;
  } else if (putTrades.length >= 20 && putWinRatePct < 40) {
    learnedRules.push(`PE Option Preliminary Hypothesis (N=${putTrades.length}): recorded win rate ${putWinRatePct}%; preliminary observation only, no automated penalty without N ≥ 100.`);
  } else if (putTrades.length > 0) {
    learnedRules.push(`PE Options: ${putTrades.filter(t => t.result === 'WIN').length}/${putTrades.length} wins (${putWinRatePct}%). Insufficient evidence (N=${putTrades.length} < 20). Observation only.`);
  }

  if (callTrades.length >= 100 && callWinRatePct >= 65) {
    learnedRules.push(`CE Option Edge (N=${callTrades.length} ≥ 100): observed win consistency of ${callWinRatePct}%; statistically eligible for +5 score adjustment.`);
    confidenceAdjustmentMap.CALL = 5;
  } else if (callTrades.length >= 20) {
    learnedRules.push(`CE Option Preliminary Hypothesis (N=${callTrades.length}): observed win rate ${callWinRatePct}%; preliminary observation only, no automated adjustment without N ≥ 100.`);
  } else if (callTrades.length > 0) {
    learnedRules.push(`CE Options: ${callTrades.filter(t => t.result === 'WIN').length}/${callTrades.length} wins (${callWinRatePct}%). Insufficient evidence (N=${callTrades.length} < 20). Observation only.`);
  }

  if (tradesWithLevels.length >= 20) {
    if (orbAboveHighTrades.length >= 20) {
      learnedRules.push(`🎯 VERIFIED LEVELS: 15m ORB High Breakout trades (N=${orbAboveHighTrades.length}) showed ${keyMarketLevelsReport.orbAboveHighWinRatePct}% win rate.`);
    }
    if (pdhBreakoutTrades.length >= 20) {
      learnedRules.push(`📈 VERIFIED LEVELS: Previous Day High (PDH) breakouts (N=${pdhBreakoutTrades.length}) recorded ${keyMarketLevelsReport.pdhBreakoutWinRatePct}% win rate.`);
    }
  } else if (tradesWithLevels.length > 0) {
    learnedRules.push(`Market Levels: ${tradesWithLevels.length} verified level trades recorded. Insufficient sample (N < 20) for statistical breakout rules.`);
  }

  if (timeStopExits > 0) {
    learnedRules.push(`⏱️ EMPIRICAL RULE #2: Exited ${timeStopExits} stagnant trades at max holding duration to safeguard against option Theta decay.`);
  }

  if (tslExits > 0) {
    learnedRules.push(`Recorded ${tslExits} trailing-stop exits; this count does not prove profit protection or improvement over holding.`);
  }

  const replayFeedback = getReplayAndCounterfactualLearningFeedback();
  const capitalAllocationResearchReport = buildCapitalAllocationResearchReport(
    empiricalOutcomesOverride ?? getStoredEmpiricalOutcomes()
  );
  if (replayFeedback.exitTuningRule) {
    learnedRules.push(replayFeedback.exitTuningRule);
  }
  if (replayFeedback.rejectionFilterTuningRule) {
    learnedRules.push(replayFeedback.rejectionFilterTuningRule);
  }

  learnedRules.push(`📊 OVERALL STATS: ${winningTrades} Wins / ${losingTrades} Losses across ${totalTrades} trades. Gross P&L: $${totalGrossPnL.toFixed(2)}, Net P&L: $${totalRealizedPnL.toFixed(2)} (Taxes/Costs: $${totalTransactionCosts.toFixed(2)}, Slippage: $${totalSlippageIncurred.toFixed(2)}).`);

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    winRatePct,
    totalGrossPnL,
    totalTransactionCosts,
    totalSlippageIncurred,
    totalRealizedPnL,
    tslExitCount: tslExits,
    timeStopExitCount: timeStopExits,
    callWinRatePct,
    putWinRatePct,
    equityWinRatePct,
    keyMarketLevelsReport,
    strategyVersionReports,
    learnedRules,
    confidenceAdjustmentMap,
    replayFeedback,
    capitalAllocationResearchReport
  };
}

export function clearQuantTradeJournal(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {
    console.error('Error clearing journal:', e);
  }
}
