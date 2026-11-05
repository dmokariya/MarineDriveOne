export type DataFeedStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE' | 'DISCONNECTED';
export type SignalProvenanceSource = 'ALPACA_LIVE' | 'SHADOW_SIMULATED' | 'INSUFFICIENT_DATA';

export type DatasetTier =
  | 'DATASET_LIVE_BROKER' // Tier 1: Real Broker-Executed Live Fills
  | 'DATASET_LIVE_TICK_SHADOW' // Tier 2: Real Live Tick Quotes, Simulated Execution
  | 'DATASET_SYNTHETIC_RESEARCH' // Tier 3: Synthetic / Backtest data
  | 'DATASET_REJECTED_AUDIT'; // Tier 4: Logged rejected signals for opportunity cost analysis

export type ExecutionMode = 'HFT_SIM' | 'ZERODHA_KITE' | 'BACKTEST' | 'PAPER_SHADOW';
export type TradingMode = 'SHADOW' | 'LIVE';

export interface OrderDepthItem {
  price: number;
  quantity: number;
  ordersCount: number;
  depthPct: number; // percentage width for depth bar background
}

export interface OrderBookDepth {
  symbol: string;
  lastTradedPrice: number;
  change24h: number;
  changePct: number;
  high: number;
  low: number;
  asks: OrderDepthItem[]; // SELL side (sorted high to low)
  bids: OrderDepthItem[]; // BUY side (sorted high to low)
  spreadBps: number;
  bidDepthTotal: number;
  askDepthTotal: number;
}

export type LogType = 'FILL_BUY' | 'FILL_SELL' | 'SIGNAL' | 'API_ACK' | 'REJECT' | 'HEARTBEAT' | 'SYSTEM' | 'THROTTLE';

export interface ExecutionLogItem {
  id: string;
  timestamp: string; // e.g., "14:22:01.0024"
  rawTimeMs: number;
  type: LogType;
  symbol?: string;
  price?: number;
  quantity?: number;
  message: string;
  latencyMs?: number;
}

export interface AlphaModelSignal {
  id: string;
  name: string;
  strengthPct: number; // 0-100
  recommendation: 'BUY' | 'SELL' | 'HOLD';
  confidence: number; // 0-100
  latencyMicrosec: number;
  barHeights: number[]; // 5 bars for frequency equalizer display
  active: boolean;
}

export type OrderOrigin = 'MANUAL' | 'AUTO';
// Display-only origin for order-history records. Broker-synced orders carry no
// trustworthy MANUAL/AUTO provenance, so 'UNKNOWN' is recorded instead of a
// guess. Learning outcomes keep the strict OrderOrigin union above.
export type OrderOriginDisplay = OrderOrigin | 'UNKNOWN';
export type EvidenceVerificationStatus = 'UNVERIFIED' | 'BROKER_CONFIRMED' | 'VERIFIED_SHADOW' | 'ESTIMATED';

export interface TradeOrder {
  id: string;
  symbol: string;
  tradingsymbol?: string;
  instrumentToken?: number | string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT' | 'SL_MARKET';
  price: number;
  triggerPrice?: number;
  quantity: number;
  lotSizeAtEntry?: number;
  status: 'PENDING' | 'FILLED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED' | 'EXITED';
  timestamp: string;
  timestampMs?: number;
  latencyMs: number;
  origin: OrderOriginDisplay;
  /** LIVE provenance: MD = this app's md- order; EXTERNAL = shared-account/other app. */
  ownership?: 'MD' | 'EXTERNAL';
  strategyVersion: string;
  signalId?: string;
  expiresAtMs?: number;
  decisionId?: string;
  entryOrderId?: string; // Linked entry order for exits
  brokerOrderId?: string;
  fillPrice?: number;
  quoteSource?: string;
  verificationStatus: EvidenceVerificationStatus;
  pnl?: number;
  currentLtp?: number;
  unrealizedPnL?: number;
  unrealizedPnLPct?: number;
  mode?: TradingMode; // 'SHADOW' | 'LIVE'
  isPaper?: boolean;
  isSliced?: boolean;
  sliceCount?: number;
  childOrderIds?: string[];
  slippageProtectedPrice?: number;
  freezeLimitApplied?: number;
  executionStrategyTag?: ExecutionStrategyTag;
  legRoleTag?: LegRoleTag;
  comboGroupId?: string;
  rejectionReason?: string;
}

export interface PerformanceStats {
  netPnL: number;
  todayPnLPct: number;
  totalOrders: number;
  filledOrders: number;
  winRate: number; // percentage
  avgLatencyMs: number; // e.g. 0.42ms in HFT sim vs 145ms in Zerodha
  avgSlippagePct?: number | null;
  sharpeRatio: number;
  maxDrawdownPct: number;
}

export interface KiteSessionHealth {
  isValid: boolean;
  checkedAt: string;
  latencyMs: number;
  userId?: string;
  userName?: string;
  userEmail?: string;
  broker?: string;
  expiresAtFormatted: string;
  status: 'ACTIVE' | 'EXPIRED' | 'NOT_CONFIGURED';
  message?: string;
}

export interface SlippageGuardConfig {
  enabled: boolean;
  bufferPct: number; // e.g. 0.5%
  autoLimitProtection: boolean;
}

export interface TickDataPoint {
  time: string;
  price: number;
  pnl: number;
  volume: number;
  signalScore: number;
}

export interface ZerodhaApiCredentials {
  apiKey: string;
  apiSecret: string;
  requestToken: string;
  accessToken: string;
  isConnected: boolean;
  userLoginId: string;
  brokerageAccount: string;
  simulatedPingMs: number;
}

export interface ZerodhaFundsData {
  enabled: boolean;
  net: number;
  availableCash: number;
  availableMargin: number;
  usedMargin: number;
  span?: number;
  exposure?: number;
  optionPremium?: number;
  collateral?: number;
  fetchedAt?: string;
}

export interface TradingStrategy {
  id: string;
  name: string;
  description: string;
  triggerCondition: string;
  timeframeMs: number;
  maxPositionSize: number;
  stopLossPct: number;
  takeProfitPct: number;
  status: 'ACTIVE' | 'PAUSED' | 'TESTING';
  winCount: number;
  lossCount: number;
  totalPnL: number;
}

export type AssetCategory = 'NIFTY_FNO' | 'BANKNIFTY_FNO' | 'FINNIFTY_FNO' | 'SENSEX_FNO' | 'SPY_FNO' | 'QQQ_FNO' | 'DIA_FNO' | 'IWM_FNO' | 'XLK_FNO' | 'XLF_FNO' | 'STOCK_FNO' | 'EQUITY_INTRADAY';

export interface RealizedEvidenceLog {
  id: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  mode?: TradingMode; // 'SHADOW' | 'LIVE'
  isPaper?: boolean;
  goldenGateScore: number;
  evidencePillarsCount: number;
  entryLtp: number;
  actualFillPrice: number;
  exitPrice: number;
  slippageUSD: number;
  slippagePct: number;
  transactionCostsUSD: number;
  realizedPnlUSD: number;
  realizedRMultiple: number;
  result: 'WIN' | 'LOSS' | 'BREAKEVEN';
  timeOfDay: TimeOfDayBucket;
  marketRegime: string;
  timestamp: string;
  source: 'ALPACA_LIVE' | 'PAPER_SHADOW';
}

export type USExchange = 'NASDAQ' | 'NYSE' | 'NYSE_ARCA' | 'CBOE' | 'IEX';
export type BrokerExchange = USExchange | 'NFO' | 'NSE' | 'BSE' | 'BFO';

export interface TradeableContract {
  symbol: string;
  tradingsymbol: string;
  instrumentToken?: number | string;
  exchange: BrokerExchange;
  category: AssetCategory;
  lotSize: number;
  lastPrice: number;
  strikePrice?: number;
  optionType?: 'CE' | 'PE';
  expiry?: string;
  moneyness?: 'ITM' | 'ATM' | 'OTM' | 'FAR_OTM';
  isAtmNearStrike?: boolean; // ATM ± 2 strikes (High Liquidity)
}

export interface CandleData {
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema9?: number;
  ema21?: number;
  rsi14?: number;
  vwap?: number;
  supertrend?: number;
  supertrendDirection?: 'BULL' | 'BEAR';
  signal?: 'BUY' | 'SELL' | null;
  isDemoOnly?: boolean;
  datasetTier?: DatasetTier;
}

export type MarketSessionState = 'PREOPEN' | 'OPEN' | 'CLOSING' | 'CLOSED';

export interface StrategyAttribution {
  regimeTrend: number; // max 20 pts
  momentum: number; // max 15 pts
  volume: number; // max 15 pts
  optionQuality: number; // max 15 pts
  liquidity: number; // max 15 pts
  structure: number; // max 10 pts
  riskReward: number; // max 10 pts
  totalScore: number; // max 100 pts (MarineDrive Confluence Score)
}

export type RejectionCode =
  | 'STALE_DATA'
  | 'EXCESSIVE_SPREAD'
  | 'INSUFFICIENT_MARKET_DEPTH'
  | 'LOW_OI_VOLUME_LIQUIDITY'
  | 'HARD_LIQUIDITY_GATE'
  | 'PRICE_SLIPPED'
  | 'DAILY_LOSS_LIMIT_BREACHED'
  | 'CONSECUTIVE_LOSSES_COOLDOWN'
  | 'MAX_PORTFOLIO_CORRELATION'
  | 'UNRESOLVED_INSTRUMENT'
  | 'MARKET_SESSION_CLOSED'
  | 'OPENING_VOLATILITY_FILTER'
  | 'EOD_ENTRY_CUTOFF'
  | 'HOLIDAY_CLOSED'
  | 'IV_INFLATION_SANITY'
  | 'MAX_PREMIUM_AT_RISK_EXCEEDED'
  | 'REENTRY_COOLDOWN_ACTIVE'
  | 'DUPLICATE_SIGNAL_IDEMPOTENT'
  | 'SERVER_KILL_SWITCH_ACTIVE'
  | 'INSUFFICIENT_RISK_BUDGET'
  | 'CHOPPY_REGIME_OPTION_BUY_BLOCKED';

export type TimeOfDayBucket =
  | 'PRE_OPEN'
  | 'OPENING_DISCOVERY' // 09:15 - 09:25 IST
  | 'MORNING_TREND' // 09:25 - 10:45 IST
  | 'MIDDAY_CHOP' // 10:45 - 13:30 IST
  | 'AFTERNOON_MOMENTUM' // 13:30 - 14:45 IST
  | 'CLOSING_EOD' // 14:45 - 16:00 ET
  | 'MARKET_CLOSED';

export type DteRegime =
  | 'GT_5_DTE' // > 5 Days to Expiry (Low theta decay)
  | '2_TO_5_DTE' // 2-5 Days to Expiry (Standard swing/intraday)
  | '1_DTE' // 1 Day to Expiry (Elevated theta decay)
  | 'EXPIRY_DAY' // Expiry Day (High gamma, violent decay)
  | 'EXPIRY_FINAL_90MIN'; // Final 90 mins of Expiry (Extreme zero-hero risk)

export interface IndianHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  exchange: 'NSE' | 'BSE' | 'ALL';
  isTradingHoliday: boolean;
}

export interface MarketCalendarStatus {
  isOpen: boolean;
  state: MarketSessionState;
  timeOfDayBucket: TimeOfDayBucket;
  isHoliday: boolean;
  holidayName?: string;
  isOpeningFilterActive: boolean; // 09:15 - 09:25
  isEodCutoffActive: boolean; // 14:45+ (no new entries)
  istTimeFormatted: string;
  currentDateIST: string;
  reason: string;
}

export interface PortfolioGreeks {
  netDelta: number; // e.g. +1.45 (Net directional bias)
  netGamma: number; // e.g. +0.012
  netThetaUSD: number; // e.g. -2450.00 $/day
  netVegaUSD: number; // e.g. +380.00 $/1% IV change
  directionalBias: 'BULLISH' | 'BEARISH' | 'DELTA_NEUTRAL';
  openPositionsCount: number;
  totalExposureUSD: number;
  totalPremiumAtRiskUSD: number;
  updatedAt: string;
}

export interface StrikeSelectionResult {
  underlyingSymbol: string;
  spotPrice: number;
  atmStrike: number;
  stepSize: number;
  selectedStrike: number;
  optionType: 'CE' | 'PE';
  moneyness: 'ITM' | 'ATM' | 'OTM';
  dte: number;
  dteRegime: DteRegime;
  expiryDateStr: string;
  suggestedTradingsymbol: string;
}

export interface SignalPerformanceRecord {
  id: string; // Unique signal ID / idempotency key
  timestamp: string; // ISO / IST string
  timestampMs: number;
  underlying: string; // e.g. "SPY"
  symbol: string; // e.g. "SPY18SEP580CE"
  strike: number;
  optionType: 'CE' | 'PE' | 'EQ';
  direction: 'BUY' | 'SELL';
  dte: number;
  dteRegime: DteRegime;
  timeOfDayBucket: TimeOfDayBucket;
  marketRegime: string;
  spotPriceAtSignal: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  riskRewardRatio: number;
  winProbabilityPct: number;
  goldenGateScore: number;
  attribution: StrategyAttribution;
  spreadPct: number;
  ivPct: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  volume: number;
  openInterest: number;
  depthAbsorptionRatio?: number;
  marketBreadth?: string;
  sectorConfirmation?: string;
  preTradeStatus: 'APPROVED' | 'REJECTED';
  rejectionCode?: RejectionCode;
  rejectionReason?: string;
  isPaperTrade: boolean;
  orderId?: string;
  status: 'PENDING' | 'ACTIVE' | 'TARGET_HIT' | 'SL_HIT' | 'TIME_EXIT' | 'CANCELLED';
  currentPrice?: number;
  mfe: number; // Maximum Favourable Excursion ($ price distance)
  mae: number; // Maximum Adverse Excursion ($ price distance)
  mfePct: number; // Peak profit %
  maePct: number; // Peak drawdown %
  finalPnlUSD?: number;
  finalReturnPct?: number;
  exitPrice?: number;
  exitTimestamp?: string;
  timeToExitMins?: number;
  timeToTargetOrSlMins?: number;
  notes?: string;
}

export interface PreTradeValidationResult {
  approved: boolean;
  rejectionCode?: RejectionCode;
  reason?: string;
  validatedPrice?: number;
  riskAdjustedQuantity?: number;
  riskBudgetUSD?: number;
  attribution?: StrategyAttribution;
  goldenGateScore?: number;
  timestampMs: number;
}

export interface OptionGreeks {
  delta: number; // e.g. 0.62 (or -0.55)
  deltaStatus: 'EXCELLENT' | 'GOOD' | 'WEAK';
  deltaWinBoostPct: number; // e.g. +23.5% boost to win probability
  gamma: number; // e.g. 0.0038
  gammaStatus: 'HIGH_ACCELERATION' | 'STABLE' | 'LOW';
  theta: number; // e.g. -14.2 $/day decay
  thetaStatus: 'SAFE_LOW_DECAY' | 'MODERATE' | 'HIGH_DECAY_RISK' | 'SEVERE_HIGH_DECAY';
  vega: number; // e.g. 8.5
  vegaStatus: 'FAVORABLE_VOLATILITY' | 'NEUTRAL';
  ivPct: number; // e.g. 15.4%
  overallRating: 'EXCELLENT' | 'FAVORABLE' | 'NEUTRAL' | 'RISKY' | 'AVOID';
  thetaDecayPctPerDay?: number; // e.g. -20.8% of premium lost per day
  moneyness?: 'DEEP_ITM' | 'ITM' | 'ATM' | 'OTM' | 'FAR_OTM' | 'EQUITY';
}

export interface LikelihoodCalculation {
  uncalibratedModelScore?: number; // Raw model confluence score (0-100)
  winProbabilityPct: number; // Calibrated or Model Probability Score
  sampleSize?: number; // N independent historical trades
  hasValidatedSample?: boolean; // True only if N >= 100
  evidenceStatus?: 'VALIDATED_SAMPLE' | 'PRELIMINARY_EVIDENCE' | 'INSUFFICIENT_EVIDENCE';
  wilsonConfidenceInterval?: {
    lowerPct: number;
    upperPct: number;
  };
  bayesianPosterior?: {
    posteriorMeanPct: number;
    credibleIntervalLowerPct: number;
    credibleIntervalUpperPct: number;
    isSufficientEvidence: boolean;
  };
  monteCarloBootstrap?: {
    iterations: number;
    medianWinRatePct: number;
    medianDrawdownPct: number;
    maxDrawdown95thPct: number;
    probabilityOfRuinPct: number;
    isSufficientEvidence: boolean;
  };
  monteCarloWinRatePct: number; // Resampled or fallback rate
  bayesianWinRatePct?: number; // Bayesian posterior mean
  quantMemoryWinRatePct?: number; // Quant Memory Trade History Learning Model
  combinedCalibratedWinRatePct?: number; // Ensemble Calibrated Win Rate
  expectedValueUSD: number; // expected payoff per trade/lot
  isUncalibratedProjection?: boolean; // True if EV is based on model projection rather than N>=30 trades
  deltaGreeksScore: string; // e.g. "+0.64 Bullish Delta"
  sharpeRatioEstimate: number; // e.g. 2.45
  rationale: string; // quantitative formula rationale
  technicalIndicatorsBreakdown?: {
    rsi: number;
    emaStatus: string;
    vwapStatus: string;
    supportLevel: number;
    resistanceLevel: number;
    l2BidAskRatio: number;
    vwap?: number;
  };
  timeHorizonBreakdown?: {
    mins: number;
    cumulativeWinProbPct: number;
    expectedPayoffUSD: number;
    note: string;
  }[];
  timeStopRule?: string; // e.g. "Exit if flat after 12 Mins"
  quantitativeBasis?: string[];
}

export interface PriceActionEvidence {
  breakoutLevel: number;
  breakoutDescription: string;
  invalidationLevel: number;
  invalidationDescription: string;
  rvol: number; // Relative Volume e.g. 2.4x
  volumeDescription: string;
  marketSupport: string;
  trend15m: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  setup5m: 'CLEAN_BREAKOUT' | 'PULLBACK_RETEST' | 'VWAP_EXPANSION' | 'CONSOLIDATION';
}

export type ExecutionStrategyTag = 'SINGLE_DIRECTIONAL' | 'DUAL_STRANGLE_COMBO' | 'OPTION_SELLING_WRITER';
export type LegRoleTag = 'SINGLE_CE_BUY' | 'SINGLE_PE_BUY' | 'SINGLE_CE_SELL' | 'SINGLE_PE_SELL' | 'STRANGLE_CALL_LEG' | 'STRANGLE_PUT_LEG' | 'STOCK_EQUITY';

export interface FunnelCandidate {
  symbol: string;
  displayName: string;
  category: AssetCategory;
  instrumentType: 'STOCK_OPTION' | 'INDEX_OPTION' | 'EQUITY_INTRADAY';
  spotPrice: number;
  selectedOptionStrike?: number;
  selectedOptionType?: 'CE' | 'PE';
  optionSymbol?: string;
  optionPrice?: number;
  delta?: number;
  moneyness?: string;
  lotSize: number;
  rvol: number;
  trend15m: 'UP' | 'DOWN' | 'FLAT';
  setup5m: string;
  priceAction: PriceActionEvidence;
  goldenGateScore: number;
  winProbabilityPct: number;
  expectedValueUSD: number;
  funnelStage: 1 | 2 | 3 | 4; // 1: Scanned (100), 2: Interesting (12), 3: Strong (3), 4: Best Alpha Pick (1)
  rank: number;
  statusTag: 'BEST_ALPHA_PICK' | 'STRONG_CANDIDATE' | 'INTERESTING_WATCH' | 'FILTERED_OUT';
  whyBestPlaceToRiskMoney: string;
}

export interface LiveTradeSignal {
  id: string;
  symbol: string;
  instrumentToken?: number | string;
  category: AssetCategory;
  assetName: string; // e.g. "SPY 580 CE" or "AAPL"
  instrumentTypeTag?: 'STOCK_OPTION' | 'INDEX_OPTION' | 'EQUITY_INTRADAY';
  executionStrategyTag?: ExecutionStrategyTag; // Decoupled: 'SINGLE_DIRECTIONAL' vs 'DUAL_STRANGLE_COMBO' vs 'OPTION_SELLING_WRITER'
  legRoleTag?: LegRoleTag; // Specific Leg Role: 'SINGLE_CE_BUY' | 'SINGLE_PE_BUY' | 'STRANGLE_CALL_LEG' | 'STRANGLE_PUT_LEG'
  comboGroupId?: string; // Group ID when paired in a dual-leg strangle
  identificationMarker?: string; // e.g. "[STOCK OPTION: RELIANCE 2950 CE | ITM 1 | Delta: +0.68]"
  capitalRequiredUSD?: number;
  maxRiskUSD?: number;
  priceAction?: PriceActionEvidence;
  funnelRank?: number;
  isBestTradeAlphaPick?: boolean;
  direction: 'BUY' | 'SELL';
  timeframe: '1m' | '5m';
  entryPrice: number;
  midPrice?: number;
  currentLtp?: number;
  targetPrice: number;
  stopLossPrice: number;
  winProbabilityPct: number; // e.g. 88%
  riskRewardRatio: number; // e.g. 2.4
  confidenceLevel: 'HIGH' | 'VERY_HIGH' | 'MEDIUM' | 'LOW';
  indicatorConfluence: string[]; // e.g. ["EMA 9/21 Crossover", "RSI > 60", "Price Above VWAP"]
  timestamp: string; // Display time e.g. "10:30:15 AM"
  generatedAtMs?: number; // Timestamp ms when signal generated
  expiresAtMs?: number; // Timestamp ms when trade must be discarded
  validDurationMins?: number; // Default 15 mins validity
  status?: 'ACTIVE' | 'DISCARDED' | 'EXECUTED';
  discardReason?: string; // Reason why trade was discarded
  expiryOrStrike?: string;
  /** Structured option expiry (YYYY-MM-DD) for broker-native (OCC) order mapping. */
  expiryDate?: string;
  /** Expiry class for broad Shadow exploration: WEEKLY / MONTHLY / UNKNOWN (options) or NA (equity). */
  expiryClass?: 'WEEKLY' | 'MONTHLY' | 'UNKNOWN' | 'NA';
  expectedTimeHorizon: string; // e.g. "12 - 25 Mins (Intraday Scalp)"
  laymanReason?: string; // One-liner simple explanation
  source: SignalProvenanceSource;
  dataTimestampMs: number;
  spotPriceUsed: number;
  underlyingSymbol: string;
  timeToExpiryYears?: number;
  actualIV?: number;
  riskFreeRate?: number;
  marketRegime?: 'BULLISH_TREND' | 'BEARISH_TREND' | 'CHOPPY_SIDEWAYS' | 'HIGH_VOLATILITY' | 'UNKNOWN';
  greeks?: OptionGreeks;
  isMustTakeTrade?: boolean; // 🔥 Institutional High-Probability Setup (≥80% Calibrated Win Rate & Positive EV)
  mustTakeReason?: string; // Explanation of CAS system loophole
  isBadTradeWarning?: boolean; // ⚠️ True if low probability / OTM theta trap
  /** LIVE-only net-edge-after-friction verdict: expected move does not clear spread + fees. */
  economicallyUnattractive?: boolean;
  badTradeReason?: string; // Detailed warning explanation
  isCounterTrend?: boolean; // True if opposing current market regime
  counterTrendWarning?: string; // Warning banner text
  optionStyle?: 'CALL' | 'PUT' | 'EQUITY';
  goldenGateScore?: number; // 0 - 100 Confluence Score
  strategyAttribution?: StrategyAttribution; // Transparent attribution breakdown
  netExpectedValueUSD?: number; // Realized net EV after all Indian taxes & brokerage
  transactionCostUSD?: number; // Estimated STT, GST, Exchange fees, SEBI, stamp duty & brokerage
  candleStatus?: 'VALID' | 'MISSING_DATA' | 'DERIVED';
  strategyVersion?: string;
  /** Explicit strategy-RESEARCH mandate so CAS can never be treated as a Live-capable strategy. */
  strategyMandate?: 'COMPOUNDER' | 'ASYMMETRIC' | 'EXCEPTIONAL' | 'RESEARCH';
  /** CAS_CLOSE_FLOW_V1 evidence fields (Shadow research only). */
  timeWindow?: 'CLOSE' | 'REGULAR';
  casVariant?: 'CLOSE_BREAKOUT_CONTINUATION' | 'CLOSE_TRAP_REVERSAL' | 'VWAP_CLOSE_MAGNET' | 'EXPIRY_PIN_UNPIN';
  entryTimeIST?: string;
  plannedExitTimeIST?: string;
  actualExitTimeIST?: string;
  closingFlowReasons?: string[];
  isStrategyQualified?: boolean;
  executableEntryPrice?: number;
  spreadPct?: number;
  executionRejectionReason?: string;
  executionVerdict?: 'EXECUTE_ORDER' | 'REJECT_WIDE_SPREAD' | 'REJECT_EXCESSIVE_SLIPPAGE' | 'REJECT_INSUFFICIENT_CANDLE_DATA';
  /** Opportunity-classification inputs (exceptionalOpportunity.ts) carried on the signal so
   *  evidence/position construction can read them without an `as any` cast. */
  volatilityRegime?: 'EXPANDING' | 'NORMAL' | 'SQUEEZE_COMPRESSION';
  persistenceScore?: number;
  breakoutStrengthPct?: number;
  relativeStrengthRatio?: number;
  breadthScore?: number;
  eventState?: 'NORMAL' | 'EVENT_WATCH' | 'EVENT_ACTIVE' | 'POST_EVENT';
  eventContext?: string;
  atr?: number;
  kellyFraction?: number;
  strikePrice?: number; // Option strike price for opening burst dampener & multi-leg tracking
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
  likelihoodCalculation: LikelihoodCalculation;
  zerodhaPayload: {
    tradingsymbol: string;
    exchange: BrokerExchange;
    transaction_type: 'BUY' | 'SELL';
    quantity: number;
    order_type: 'LIMIT' | 'MARKET';
    product: 'MIS' | 'NRML';
    price: number;
  };
}

export interface BacktestTrade {
  id: string;
  symbol: string;
  type: 'BUY' | 'SELL';
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  pnlUSD: number;
  pnlPct: number;
  result: 'WIN' | 'LOSS';
  reason: 'TARGET_HIT' | 'STOP_LOSS_HIT' | 'EOD_SQUAREOFF';
  realizedR?: number;
}

export interface BacktestReport {
  id: string;
  strategyName: string;
  symbol: string;
  timeframe: '1m' | '5m';
  periodDays: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  profitFactor: number;
  netProfitUSD: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  trades: BacktestTrade[];
}

export interface ActivePosition {
  id: string;
  orderId: string;
  symbol: string;
  tradingsymbol: string;
  exchange: BrokerExchange;
  direction: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  currentPrice: number;
  highestPriceReached?: number;
  lowestPriceReached?: number;
  trailingStopLossPrice?: number;
  trailingDistancePct?: number; // default 5%
  isBreakevenLocked?: boolean; // True when Stop Loss is ratcheted to Entry Price (+1R reached)
  breakevenLockedPrice?: number;
  targetPrice?: number;
  stopLossPrice?: number;
  initialStopLossPrice?: number; // Preserved initial SL for R-multiple calculations
  initialRiskUSD?: number; // Initial monetary risk budget
  unrealizedPnL: number;
  unrealizedPnLPct: number;
  pnlInR?: number;
  mfe?: number;
  mfePct?: number;
  mfeR?: number;
  mae?: number;
  maePct?: number;
  maeR?: number;
  distanceToSL?: number;
  distanceToTarget?: number;
  quoteTimestampMs?: number;
  quoteAgeSeconds?: number;
  isLtpAvailable?: boolean;
  isStale?: boolean;
  timestamp: string;
  openedAtMs?: number;
  status: 'OPEN' | 'CLOSED';
  mode?: TradingMode; // 'SHADOW' | 'LIVE'
  isPaper?: boolean;
  expectedTimeHorizon?: string;
  /**
   * LIVE provenance. 'MD' = this app's own order lineage opened the position;
   * 'EXTERNAL' = adopted from the shared broker account (another app or manual).
   * EXTERNAL positions are display-only: never exit-able from this desk.
   */
  ownership?: 'MD' | 'EXTERNAL';
  winProbabilityPct?: number;
  timeStopRule?: string;
  holdingTimeMins?: number;
  holdingTimeSecs?: number;
  durationFormatted?: string;
  maxAllowedMins?: number;
  autoTimeStopEnabled?: boolean;
  autoTrailingStopEnabled?: boolean;
  exitReason?: string;
  product?: string;
  strategyVersion?: string;
  entryTimeContext?: {
    targetPlan?: import('./utils/targetReachability').TargetPlan;
    predictionVersion?: string;
    explorationRole?: 'CORE' | 'EXPLORATION' | 'CHALLENGER' | 'LEGACY';
    marketRegime?: string;
    rvol?: number;
    vwap?: number;
    rsi?: number;
    atr?: number;
    spreadPct?: number;
    estimatedSlippage?: number;
    goldenGateScore?: number;
    confidenceLevel?: string;
    kellyOptimalFraction?: number;
    mtfStatus?: string;
    pcr?: number;
    oiBuildupType?: string;
    opportunityClassification?: 'NORMAL' | 'STRONG' | 'EXCEPTIONAL_CANDIDATE';
    opportunityClassificationReasons?: string[];
    eventState?: 'NORMAL' | 'EVENT_WATCH' | 'EVENT_ACTIVE' | 'POST_EVENT';
    exceptionalManagementActivated?: boolean;
    exceptionalRunnerPolicy?: {
      enabled: boolean;
      partialProfitPermitted: boolean;
      runnerPermitted: boolean;
      protectiveStopRequired: true;
      protectiveStopPresent: boolean;
      maxExtensionMins: number;
      fallbackMode: 'NORMAL_DEFENSIVE';
      reason: string;
    };
    portfolioRiskGovernor?: {
      decision: 'ALLOW' | 'REDUCE' | 'BLOCK';
      portfolioHeatPctAfter: number;
      candidateRiskUSD: number;
      reasonCodes: string[];
      learningOverrideAllowed: false;
    };
    /**
     * MD-XSECT-RESEARCH-01: immutable cross-sectional decision-time context
     * frozen at entry (rank/percentile/decile/cohort/components). Persisted with
     * the outcome; absent on legacy positions (stays UNRANKED).
     */
    crossSectional?: import('./utils/crossSectionalResearch').CrossSectionalPersistedContext;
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
  decisionTimeSnapshot?: import('./utils/decisionTimeSnapshot').DecisionTimeSnapshot;
  bidPriceAtEntry?: number;
  askPriceAtEntry?: number;
  executableDepthAtEntry?: number;
  entryDepth?: import('./utils/depthFill').FillLevel[];
  expiryDate?: string;
  exitDepth?: import('./utils/depthFill').FillLevel[];
  entryQuoteTimestampMs?: number;
  bidPriceAtExit?: number;
  askPriceAtExit?: number;
  executableDepthAtExit?: number;
  exitQuoteTimestampMs?: number;
  grossPnL?: number;
  realizedNetPnL?: number;
  transactionCosts?: number;
  slippageIncurred?: number;
  isOptionSell?: boolean;
  isDualLeg?: boolean;
  linkedHedgeId?: string;
  executionStrategyTag?: ExecutionStrategyTag; // Decoupled: 'SINGLE_DIRECTIONAL' vs 'DUAL_STRANGLE_COMBO' vs 'OPTION_SELLING_WRITER'
  legRoleTag?: LegRoleTag; // Specific role: 'SINGLE_CE_BUY' | 'SINGLE_PE_BUY' | 'STRANGLE_CALL_LEG' | 'STRANGLE_PUT_LEG'
  comboGroupId?: string; // Group ID when paired in a dual-leg strangle
  parentGroupId?: string; // Parent group ID for multi-leg namespace isolation (ignored by single-leg auto-trader)
  underlyingSymbol?: string; // Underlying symbol for options (e.g., SPY, QQQ, AAPL)
  /** Underlying price captured at entry (alpha/beta decomposition; observational). */
  underlyingEntryPrice?: number;
  /** Underlying price captured at exit (alpha/beta decomposition; observational). */
  underlyingExitPrice?: number;
  thetaGainPerDay?: number;
  marginRequiredUSD?: number;
  origin?: OrderOrigin;
  signalId?: string;
  decisionId?: string;
  brokerOrderId?: string;
  brokerExitId?: string;
  fillPrice?: number;
  quoteSource?: string;
  instrumentToken?: number | string;
  exitInstrumentToken?: number | string;
  lotSizeAtEntry?: number;
  verificationStatus?: EvidenceVerificationStatus;
  opportunityClassification?: 'NORMAL' | 'STRONG' | 'EXCEPTIONAL_CANDIDATE';
  opportunityClassificationReasons?: string[];
  eventState?: 'NORMAL' | 'EVENT_WATCH' | 'EVENT_ACTIVE' | 'POST_EVENT';
  exceptionalManagementActivated?: boolean;
  exceptionalRunnerPolicy?: {
    enabled: boolean;
    partialProfitPermitted: boolean;
    runnerPermitted: boolean;
    protectiveStopRequired: true;
    protectiveStopPresent: boolean;
    maxExtensionMins: number;
    fallbackMode: 'NORMAL_DEFENSIVE';
    reason: string;
  };
  portfolioRiskGovernor?: {
    decision: 'ALLOW' | 'REDUCE' | 'BLOCK';
    portfolioHeatPctAfter: number;
    candidateRiskUSD: number;
    reasonCodes: string[];
    learningOverrideAllowed: false;
  };
}

// -------------------------------------------------------------------------------------------------
// MARINEDRIVE PROFITABILITY & EDGE ENGINE TYPES
// -------------------------------------------------------------------------------------------------

export type MtfAlignmentStatus =
  | 'PERFECT_BULLISH' // every available timeframe (5m/15m/30m/1h/4h) bullish
  | 'PERFECT_BEARISH' // every available timeframe bearish
  | 'PARTIAL_BULLISH' // majority bullish, none bearish
  | 'PARTIAL_BEARISH' // majority bearish, none bullish
  | 'CONFLICTING_DIVERGENCE'; // Timeframes in direct conflict

export interface TimeframeTrendBar {
  timeframe: '5m' | '15m' | '30m' | '1h' | '4h';
  trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  ema9: number;
  ema21: number;
  ema50: number;
  supertrend: number;
  supertrendDirection: 'BULL' | 'BEAR';
  structure: 'HIGHER_HIGHS' | 'LOWER_LOWS' | 'CONSOLIDATION';
  score: number; // 0-100
}

export interface MultiTimeframeTrend {
  status: MtfAlignmentStatus;
  alignmentScore: number; // 0-100
  bars: {
    m5: TimeframeTrendBar;
    m15: TimeframeTrendBar;
    h1: TimeframeTrendBar;
    m30?: TimeframeTrendBar;
    h4?: TimeframeTrendBar;
  };
  summary: string;
}

export interface VwapProfile {
  vwapValue: number;
  priceLocation: 'ABOVE_VWAP' | 'BELOW_VWAP' | 'AT_VWAP_TEST';
  slope: 'RISING' | 'FALLING' | 'FLAT';
  slopeBpsPerBar: number;
  distancePct: number;
  upperBand1: number;
  lowerBand1: number;
  upperBand2: number;
  lowerBand2: number;
  vwapBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  summary: string;
}

export interface AdxProfile {
  adx: number;
  plusDI: number;
  minusDI: number;
  trendStrength: 'VERY_STRONG' | 'STRONG' | 'MODERATE' | 'WEAK_CHOPPY';
  directionalBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  isOptionBuyPermitted: boolean; // false if ADX < 20
  summary: string;
}

export interface RvolProfile {
  rvol: number; // e.g. 1.85 (185% of 20-period SMA volume)
  currentVolume: number;
  avgVolume20: number;
  volumeRegime: 'INSTITUTIONAL_SURGE' | 'ABOVE_AVERAGE' | 'NORMAL' | 'LOW_PARTICIPATION_TRAP';
  isInstitutionalParticipation: boolean;
  summary: string;
}

export interface MarketBreadthProfile {
  /** Count of observed advancing US indices (real data only; 0 when unmeasured). */
  advancers: number;
  /** Count of observed declining US indices (real data only; 0 when unmeasured). */
  decliners: number;
  advanceDeclineRatio: number;
  qqqBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  techBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  broadIndexBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  overallBreadthBias: 'STRONG_BULLISH' | 'MODERATE_BULLISH' | 'NEUTRAL' | 'MODERATE_BEARISH' | 'STRONG_BEARISH';
  breadthScore: number; // -100 to +100
  /** FALSE when no genuine breadth data was observed (fail-closed, never fabricated). */
  measured: boolean;
  summary: string;
}

export interface SupportResistanceStructure {
  verificationStatus: 'VERIFIED' | 'UNVERIFIED';
  verificationReason: string;
  nearestSupport: number;
  nearestResistance: number;
  orb15mHigh: number;
  orb15mLow: number;
  pdh: number;
  pdl: number;
  pdc: number;
  pivotPoint: number;
  cprTop: number;
  cprBottom: number;
  structureState: 'BREAKOUT_EXPANSION' | 'SUCCESSFUL_RETEST' | 'RANGE_BOUND' | 'FAKEOUT_REJECTION' | 'PULLBACK_SUPPORT';
  distanceToBreakoutPct: number;
  structuralQualityScore: number; // 0-100
  summary: string;
}

export interface AtrVolatilityProfile {
  atr14: number;
  atrPct: number;
  volatilityRegime: 'EXPANDING' | 'NORMAL' | 'SQUEEZE_COMPRESSION';
  isSqueezeAlert: boolean; // BB inside Keltner
  suggestedStopDistance: number; // 1.5x ATR
  suggestedTargetDistance: number; // 2.5x ATR
  summary: string;
}

export interface MomentumAccelerationProfile {
  macdLine: number;
  signalLine: number;
  macdHist: number;
  macdAcceleration: number; // 2nd derivative / delta of hist
  rsi14: number;
  rsiSlope: number;
  roc10: number;
  momentumRegime: 'ACCELERATING_BULLISH' | 'EXHAUSTING_BULLISH' | 'ACCELERATING_BEARISH' | 'EXHAUSTING_BEARISH' | 'MOMENTUM_NEUTRAL';
  summary: string;
}

export type OiBuildupType = 'LONG_BUILDUP' | 'SHORT_COVERING' | 'SHORT_BUILDUP' | 'LONG_UNWINDING' | 'NEUTRAL';

export interface StrikeOiDetail {
  strike: number;
  callOi: number | null;
  putOi: number | null;
  callOiChange: number | null;
  putOiChange: number | null;
  callLtp: number | null;
  putLtp: number | null;
  callBuildup: OiBuildupType;
  putBuildup: OiBuildupType;
}

export type OptionDataStatus = 'VERIFIED' | 'UNAVAILABLE';

export interface OptionChainConfirmation {
  pcr: number | null; // Put-Call Ratio (null when verified OI is unavailable)
  pcrRegime: 'STRONG_SUPPORT' | 'MILD_BULLISH' | 'NEUTRAL' | 'MILD_BEARISH' | 'STRONG_RESISTANCE';
  maxPainStrike: number | null;
  highCallOiStrike: number | null;
  highPutOiStrike: number | null;
  callOiChange: 'LONG_BUILDUP' | 'SHORT_COVERING' | 'CALL_WRITING' | 'LONG_UNWINDING' | 'UNAVAILABLE';
  putOiChange: 'PUT_WRITING' | 'PUT_BUYING' | 'SHORT_COVERING' | 'PUT_UNWINDING' | 'UNAVAILABLE';
  dominantBuildup: OiBuildupType;
  pcrSentimentScore: number; // -100 to +100
  ivPercentile: number | null;
  ivSanityPassed: boolean;
  oiStatus: OptionDataStatus;
  ivStatus: OptionDataStatus;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  activeStrikes?: StrikeOiDetail[];
  summary: string;
}

export interface EvidencePillarItem {
  name: string;
  passed: boolean;
  score: number; // weight contribution
  maxScore: number;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  note: string;
}

export interface EvidenceStackSummary {
  pillars: {
    multiTimeframe: EvidencePillarItem;
    vwapProfile: EvidencePillarItem;
    adxStrength: EvidencePillarItem;
    rvolVolume: EvidencePillarItem;
    srStructure: EvidencePillarItem;
    marketBreadth: EvidencePillarItem;
    optionChain: EvidencePillarItem;
    timeOfDay: EvidencePillarItem;
  };
  totalConfluenceScore: number; // 0-100
  passedPillarsCount: number; // e.g. 7/8
  totalPillarsCount: number; // 8
  conflictDetected: boolean;
  conflictReasons: string[];
  finalDecision: 'EXECUTE_BUY' | 'EXECUTE_SELL' | 'NO_TRADE_EVIDENCE_CONFLICT' | 'NO_TRADE_TIME_FILTER' | 'NO_TRADE_CHOPPY_REGIME';
  decisionRationale: string;
}

// -------------------------------------------------------------------------------------------------
// HISTORICAL SETUP MATCHER TYPES
// -------------------------------------------------------------------------------------------------

export interface HistoricalSetupVector {
  mtfScore: number; // -100 to +100
  vwapSlope: number;
  adx: number;
  rvol: number;
  breadthScore: number;
  pcr: number;
  timeOfDayBucket: TimeOfDayBucket;
  dte: number;
}

export interface HistoricalSetupRecord {
  id: string;
  timestamp: string;
  underlying: string;
  symbol: string;
  vector: HistoricalSetupVector;
  direction: 'BUY' | 'SELL';
  outcome: 'WIN' | 'LOSS';
  returnR: number; // Return in units of R (e.g. +2.3R, -1.0R)
  mfeR: number; // Peak excursion in R
  maeR: number; // Max adverse excursion in R
  realizedPnlPct: number;
  exitReason: string;
  holdingTimeMins: number;
}

export interface MatchedHistoricalSetup {
  record: HistoricalSetupRecord;
  similarityScorePct: number; // 0-100% Euclidean closeness
  featureDistances: Record<string, number>;
}

export interface HistoricalMatcherResult {
  sampleSize: number; // N
  isStatisticallySignificant: boolean; // N >= 10
  historicalWinRatePct?: number; // STRICT: ONLY DISPLAYED IF N >= 10
  avgWinnerR?: number;
  avgLoserR?: number;
  expectancyInR?: number; // E = (WinRate * AvgWin) - (LossRate * AvgLoss)
  profitFactor?: number;
  statisticalConfidencePct: number;
  probabilityStatusMessage: string;
  matchedSetups: MatchedHistoricalSetup[];
}

// -------------------------------------------------------------------------------------------------
// WALK-FORWARD & OUT-OF-SAMPLE VALIDATION TYPES
// -------------------------------------------------------------------------------------------------

export interface BacktestPeriodMetrics {
  label: string;
  dateRange: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  profitFactor: number;
  expectancyInR: number;
  grossProfitUSD: number;
  grossLossUSD: number;
  netProfitUSD: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  recoveryFactor: number; // Net Profit / Max Drawdown INR
  avgWinnerR: number;
  avgLoserR: number;
}

export interface WalkForwardValidationReport {
  id: string;
  strategyName: string;
  strategyVersion?: string;
  symbol: string;
  timeframe: '1m' | '5m';
  generatedAt: string;
  provenance: {
    datasetId: string;
    periodStart: string;
    periodEnd: string;
    strategyVersion: string;
    transactionCostsApplied: boolean;
    slippageModelApplied: boolean;
    calculatedAtMs: number;
    totalCandleBars: number;
    tradeCount: number;
    immutableHash: string;
  };
  inSample: BacktestPeriodMetrics; // 60% Training / In-Sample
  outOfSample: BacktestPeriodMetrics; // 20% Validation / Out-of-Sample
  walkForward: BacktestPeriodMetrics; // 20% Forward Simulation
  walkForwardEfficiencyPct: number; // WFE = (OOS Annualized / IS Annualized) * 100
  parameterStabilityScore: number; // 0-100
  outOfSampleDegradationPct: number; // e.g. 5.1% drop
  isOverfitWarning: boolean;
  isPromotionApproved: boolean; // STRICT: Approved ONLY if OOS Net EV > 0 and WFE >= 60%
  promotionVerdict: string;
  totalTransactionCostUSD: number;
  totalSlippageCostUSD: number;
  trades: BacktestTrade[];
}

// -------------------------------------------------------------------------------------------------
// REGIME-TO-STRATEGY ROUTING & EVIDENCE-BASED TRADING TYPES
// -------------------------------------------------------------------------------------------------

export type MarketRegimeArchetype =
  | 'TREND_EXPANSION'
  | 'MEAN_REVERTING_CHOP'
  | 'VOLATILITY_SQUEEZE'
  | 'FAILED_BREAKOUT_TRAP'
  | 'HIGH_VOLATILITY_EXPANSION';

export type RoutedStrategyType =
  | 'EMA_VWAP_PULLBACK_TREND'
  | 'BREAKOUT_RETEST_EXPANSION'
  | 'VWAP_MEAN_REVERSION'
  | 'TRAP_FADE_REVERSAL'
  | 'VOLATILITY_SQUEEZE_FIRE'
  | 'NO_TRADE_CAPITAL_PRESERVATION';

export interface RoutedStrategyDecision {
  regime: MarketRegimeArchetype;
  regimeConfidencePct: number;
  regimeRationale: string;
  recommendedStrategy: RoutedStrategyType;
  strategyName: string;
  strategyDescription: string;
  requiredConditions: {
    name: string;
    met: boolean;
    currentValue: string;
    threshold: string;
  }[];
  isAllConditionsMet: boolean;
  executionReadiness: 'READY_FOR_EXECUTION' | 'STANDBY_AWAITING_TRIGGER' | 'BLOCKED_BY_REGIME' | 'NO_TRADE_ZONE';
  riskMultiplier: number; // 0.0x to 1.2x
}

export interface VolatilityPositionSizing {
  accountCapitalUSD: number;
  riskBudgetPct: number; // e.g. 0.5% or 1.0%
  baseRiskBudgetUSD: number; // e.g. $1,000
  volatilityScaleFactor: number; // 0.5x in high vol, 1.2x in low vol
  effectiveRiskUSD: number; // baseRisk * volatilityFactor
  entryPrice: number;
  stopLossPrice: number;
  stopDistanceUSD: number;
  stopDistancePct: number;
  atr14: number;
  instrumentLotSize: number;
  calculatedLots: number;
  calculatedQuantity: number;
  totalCapitalRequiredUSD: number;
  maxDrawdownRiskUSD: number;
  kellyFractionOptimal: number; // e.g. 0.28 (Fractional Kelly)
  netExpectancyUSD: number;
  sizingRationale: string;
}

export interface TrendPersistenceProfile {
  kaufmanEfficiencyRatio: number; // 0.00 (Random/Noise) to 1.00 (Pure Directional Line)
  hurstProxy: number; // >0.55 Persistent, ~0.50 Random, <0.45 Anti-persistent/Mean Reverting
  persistenceScore: number; // 0 to 100
  persistenceRegime: 'STRONG_INSTITUTIONAL_PERSISTENCE' | 'MODERATE_TREND' | 'RANDOM_WALK_NOISE' | 'MEAN_REVERTING_CHOP' | 'INSUFFICIENT_DATA';
  adxSlope: number; // Momentum inertia
  summary: string;
}

export interface TrapDetectionProfile {
  trapDetected: boolean;
  trapType: 'BULL_TRAP_EXPANSION' | 'BEAR_TRAP_BREAKDOWN' | 'LIQUIDITY_SWEEP_REJECTION' | 'NONE';
  sweptLevel: number;
  sweptLevelLabel: string; // e.g. 'Session High (PDH)', '15m ORB High'
  rejectionWickPct: number; // % of candle formed by rejection wick
  deltaDivergence: boolean; // Price made new high but delta/volume fell
  trapSeverity: 'HIGH_CONVICTION_TRAP' | 'MODERATE_TRAP' | 'NO_TRAP';
  tradingDirective: 'BLOCK_BREAKOUT_ENTRIES' | 'ROUTE_TO_TRAP_FADE' | 'NORMAL_FLOW';
  explanation: string;
}

export interface RelativeStrengthProfile {
  symbol: string;
  category: string;
  rsRatioVsNifty: number; // Relative strength vs Nifty 50 benchmark (>1.0 is outperforming)
  rsTrend: 'STRONG_OUTPERFORMER' | 'MILD_OUTPERFORMER' | 'MARKET_PERFORMER' | 'UNDERPERFORMER';
  constituentBreadthPct: number; // % of top Nifty heavyweights above VWAP
  heavyweightsAboveVwapCount: number; // e.g. 4 / 5
  sectorBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  summary: string;
}

export interface DynamicExitPlan {
  entryPrice: number;
  initialStopLoss: number;
  initialRiskR_INR: number; // 1R distance
  t1TargetPrice: number; // 1.5R target for 50% scale out
  t1TargetPct: number;
  t1TargetR: number;
  t1Quantity: number;
  t1ScaleOutPct: number; // 50%
  breakevenStopPrice: number; // Entry + Transaction Costs Buffer ($40 round trip / lot)
  chandelierTrailDistanceUSD: number; // 2.0x ATR
  chandelierCurrentTrailPrice: number; // Dynamic trailing stop for remaining 50%
  runnerTargetPrice: number; // 3.0R - 5.0R trend expansion target
  runnerTargetR: number;
  runnerQuantity: number;
  maxHoldingDurationMins: number; // Time stop (e.g. 25 mins for options)
  exitStrategySummary: string;
}

export interface RankedTradeOpportunity {
  rank: number;
  percentile: number; // Top 5%, 10%, 25%, etc.
  symbol: string;
  category: string;
  direction: 'BUY' | 'SELL';
  isOption: boolean;
  strikeOrProduct: string;
  currentLtp: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  riskRewardRatio: number;
  compositeEdgeScore: number; // 0 - 100
  regime: MarketRegimeArchetype;
  routedStrategy: string;
  persistenceScore: number;
  historicalExpectancyR: number;
  historicalWinRatePct: number;
  sampleSizeN: number;
  grossEvUSD: number;
  estimatedTransactionCostsUSD: number;
  netEvUSD: number; // Net expected value in $ after full Indian taxes & slippage
  isTopPercentileApproved: boolean; // STRICT: Approved ONLY if top 15% and Composite Score >= 80 and Net EV > 0
  gatingVerdict: 'APPROVED_TOP_DECILE' | 'FILTERED_OUT_LOWER_PERCENTILE' | 'BLOCKED_NEGATIVE_NET_EV' | 'BLOCKED_DESTRUCTIVE_SETUP' | 'INSUFFICIENT_DATA';
  rejectionReason?: string;
}

export interface DestructiveSetupCondition {
  id: string;
  name: string;
  description: string;
  historicalSampleSize: number;
  historicalWinRatePct: number;
  historicalExpectancyR: number;
  profitFactor: number;
  maxDrawdownPct: number;
  regime: string;
  timeOfDay: string;
  isCurrentlyActive: boolean;
  rejectionAction: 'STRICT_NO_TRADE_BLOCK';
  warningMessage: string;
}

export interface SetupMatrixRow {
  setupName: string;
  sampleSizeN: number;
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdownPct: number;
  regime: string;
  timeOfDay: string;
  status: 'HIGH_EDGE_APPROVED' | 'MODERATE_EDGE' | 'DESTRUCTIVE_BLACKLISTED';
}

// -------------------------------------------------------------------------------------------------
// STRATEGY RESEARCH LAYER TYPES & INTERFACES (Empirical Research & Champion-vs-Challenger)
// -------------------------------------------------------------------------------------------------

export type EvidenceProvenance = 'LIVE' | 'PAPER' | 'SHADOW' | 'HISTORICAL' | 'BACKTEST';

export interface ResearchSignalFactorStates {
  vwapAligned: boolean;
  adxValue: number;
  adxStrong: boolean;
  rvolValue: number;
  rvolSurge: boolean;
  mtfAligned: boolean;
  mtfScore: number;
  breadthScore: number;
  breadthSupportive: boolean;
  trendPersistenceHurst: number;
  trendPersistent: boolean;
  trapRadarClear: boolean;
  spreadAcceptable: boolean;
  spreadPct: number;
  deltaAcceptable: boolean;
  deltaValue: number;
  thetaDecaySafe: boolean;
  thetaDecayPctPerDay: number;
  liquidityPass: boolean;
  ivPercentile: number;
}

export interface ResearchMaeMfeData {
  mfePrice: number;
  mfePct: number;
  mfeR: number;
  timeToMfeMins: number;
  maePrice: number;
  maePct: number;
  maeR: number;
  timeToMaeMins: number;
  exitPrice: number;
  exitOutcome: 'TARGET_HIT' | 'SL_HIT' | 'TRAILING_STOP' | 'EOD_EXIT';
  realizedR: number;
  hypotheticalR: number; // For rejected shadow trades
  grossPnLUSD: number;
  netPnLUSD: number;
}

export interface ResearchSignalLog {
  id: string;
  timestamp: string;
  timestampMs: number;
  symbol: string;
  tradingsymbol: string;
  category: AssetCategory;
  optionType?: 'CE' | 'PE' | 'EQ';
  strike?: number;
  expiry?: string;
  regime: MarketRegimeArchetype;
  timeOfDay: TimeOfDayBucket;
  spotPrice: number;
  ltp: number;
  bid: number;
  ask: number;
  spreadPct: number;
  volume: number;
  oi: number;
  ivPct: number;
  greeks: { delta: number; theta: number; gamma: number; vega: number };
  goldenGateScore: number;
  factorStates: ResearchSignalFactorStates;
  proposedEntry: number;
  proposedSL: number;
  proposedTarget1: number;
  proposedTarget2: number;
  riskPerLotUSD: number;
  expectedCostsUSD: number;
  decision: 'ACCEPTED' | 'REJECTED';
  rejectionReason?: string;
  filterTriggered?: string;
  opportunityRank: number;
  isTopDecile: boolean;
  maeMfe: ResearchMaeMfeData;
  holdingTimeMins?: number;
  provenance: EvidenceProvenance;
}

export interface FactorAttributionMetrics {
  factorKey: string;
  factorName: string;
  description: string;
  activeN: number;
  activeWinRate: number;
  activeAvgR: number;
  activeNetExpectancy: number;
  activeProfitFactor: number;
  activeMaxDrawdown: number;
  inactiveN: number;
  inactiveWinRate: number;
  inactiveAvgR: number;
  inactiveNetExpectancy: number;
  incrementalExpectancy: number; // Delta E(R)
  informationCoefficient: number;
  confidenceInterval: [number, number]; // 95% Bootstrap CI
  sampleSizeAdequate: boolean; // N >= 30
  verdict: 'HIGH_EDGE' | 'MODERATE_EDGE' | 'NEUTRAL' | 'HARMFUL';
}

export interface CounterfactualFilterAnalysis {
  filterKey: string;
  filterName: string;
  rejectedCount: number;
  savedLossesCount: number;
  savedLossesR: number; // e.g. +18.4R saved from bad trades
  missedWinnersCount: number;
  missedProfitR: number; // e.g. -4.2R missed from good trades
  netFilterValueR: number; // savedLossesR - missedProfitR
  netSavedLossesUSD: number;
  efficiencyRatio: number; // saved / (saved + missed)
  verdict: 'ESSENTIAL' | 'NEUTRAL_REDUNDANT' | 'HARMFUL_OVERRESTRICTIVE';
  actionRecommendation: string;
}

export interface ParameterStabilityCurve {
  parameterKey: string;
  parameterName: string;
  description: string;
  testedValues: number[];
  sweepResults: {
    value: number;
    sampleSize: number;
    winRate: number;
    netExpectancyR: number;
    sharpeEstimate: number;
    maxDrawdownPct: number;
    isStablePlateau: boolean;
    isIsolatedSpike: boolean;
  }[];
  optimalPlateauRange: [number, number];
  currentProductionValue: number;
  overfittingRisk: 'LOW' | 'MODERATE' | 'HIGH';
  plateauStabilityScore: number; // 0 - 100
}

export interface ExitResearchAnalysis {
  currentStopLossATR: number;
  currentPartialTargetR: number;
  currentRunnerTargetR: number;
  winnersMaeDistribution: { bucket: string; frequencyPct: number; cumulativePct: number }[];
  losersMfeDistribution: { bucket: string; frequencyPct: number; cumulativePct: number }[];
  winnerMae90thPercentileR: number;
  loserMfeMaxReversionR: number;
  recommendedSLMultiplier: number;
  recommendedPartialTargetR: number;
  estimatedExpectancyGainPct: number;
  scientificRationale: string;
  altTrailingStops: { trailingMultiplier: number; winRetentionPct: number; lossReductionPct: number }[];
  altPartialTargets: { partialTargetR: number; partialExitPct: number; fullHoldPct: number }[];
  altTimeStops: { maxHoldingMins: number; avgHoldingMins: number; timeExitPct: number }[];
  altRunnerContinuation: { wouldHaveBeenRunner: number; avgRunnerR: number; runnerSuccessPct: number };
  altPartialProfits: { partialTargetR: number; partialExitPct: number; avgRemainingR: number }[];
}

export interface ChampionChallengerModel {
  id: string;
  name: string;
  role: 'CHAMPION' | 'CHALLENGER';
  tagline: string;
  description: string;
  factorWeights: Record<string, number>;
  thresholdOverrides: Record<string, number>;
  exitRules: {
    stopLossAtrMultiplier: number;
    partialScaleOutR: number;
    partialScaleOutPct: number;
    trailingStopAtrMultiplier: number;
    breakevenTriggerR: number;
  };
  metrics: {
    sampleSizeN: number;
    winRatePct: number;
    grossExpectancyR: number;
    netExpectancyR: number;
    netProfitUSD: number;
    profitFactor: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    walkForwardEfficiencyPct: number;
    inSampleExpectancyR: number;
    outOfSampleExpectancyR: number;
    forwardShadowExpectancyR: number;
  };
  equityCurve: { timestamp: string; inSample: number; outOfSample: number; forwardShadow: number }[];
  promotionChecklist: {
    minSampleSizePassed: boolean;
    positiveNetExpectancyPassed: boolean;
    walkForwardPassed: boolean;
    drawdownAcceptable: boolean;
    statisticallySignificantOutperformance: boolean;
    forwardShadowValidated: boolean;
    overallPromotable: boolean;
  };
  provenance: 'CHAMPION_PROD' | 'SHADOW_CHALLENGER';
}

export interface RegimeAttributionMatrix {
  regimeKey: string;
  regimeLabel: string;
  sampleSize: number;
  winRate: number;
  netExpectancyR: number;
  topPerformingFactors: string[];
  harmfulFactors: string[];
  recommendedStrategy: string;
}

export interface FactorInteractionItem {
  factorCombination: string[];
  combinationLabel: string;
  sampleSize: number;
  standaloneSumExpectancy: number;
  synergisticCombinedExpectancy: number;
  synergyDeltaR: number;
  verdict: 'STRONG_POSITIVE_SYNERGY' | 'MODERATE_SYNERGY' | 'REDUNDANT' | 'NEGATIVE_INTERACTION' | 'INSUFFICIENT_DATA';
}

export interface OpportunityCostRecord {
  cycleTimestamp: string;
  underlying: string;
  selectedTrade: { symbol: string; score: number; realizedR: number; netPnLUSD: number };
  bestAlternativeTrade: { symbol: string; score: number; hypotheticalR: number; hypotheticalPnLUSD: number };
  selectionAlphaR: number;
  topDecileAlphaValid: boolean;
}

export interface OptionChainStrikeRow {
  strike: number;
  isAtm: boolean;
  ce: {
    symbol: string;
    tradingsymbol?: string;
    exchange?: string;
    expiry?: string;
    instrumentToken?: number;
    ltp: number;
    bid: number;
    ask: number;
    volume: number;
    openInterest: number;
    changeOi: number;
    ivPct: number;
    delta: number;
    gamma: number;
    theta: number;
    vega: number;
    isLiveVerified?: boolean;
  };
  pe: {
    symbol: string;
    tradingsymbol?: string;
    exchange?: string;
    expiry?: string;
    instrumentToken?: number;
    ltp: number;
    bid: number;
    ask: number;
    volume: number;
    openInterest: number;
    changeOi: number;
    ivPct: number;
    delta: number;
    gamma: number;
    theta: number;
    vega: number;
    isLiveVerified?: boolean;
  };
}

export interface OptionChainMatrixResult {
  underlying: string;
  spotPrice: number;
  atmStrike: number;
  stepSize: number;
  totalCeOi: number;
  totalPeOi: number;
  pcrRatio: number;
  maxPainStrike: number;
  sentiment: 'STRONG_BULLISH' | 'MODERATE_BULLISH' | 'NEUTRAL' | 'MODERATE_BEARISH' | 'STRONG_BEARISH';
  strikes: OptionChainStrikeRow[];
  timestamp: string;
  isLiveFeedActive?: boolean;
}

export interface OptionBasketLeg {
  id: string;
  symbol: string;
  strike: number;
  optionType: 'CE' | 'PE' | 'FUT' | 'EQ';
  action: 'BUY' | 'SELL';
  quantity: number;
  lotSize: number;
  entryPrice: number;
  currentLtp: number;
  delta: number;
  theta: number;
  marginRequiredUSD: number;
  status: 'PENDING' | 'EXECUTED' | 'FAILED' | 'REJECTED';
}

export interface OptionBasketOrder {
  id: string;
  basketName: string;
  strategyClass: 'STRADDLE' | 'STRANGLE' | 'IRON_CONDOR' | 'BULL_CALL_SPREAD' | 'BEAR_PUT_SPREAD' | 'CUSTOM';
  underlying: string;
  legs: OptionBasketLeg[];
  totalNetDelta: number;
  totalThetaPerDayUSD: number;
  totalEstimatedMarginUSD: number;
  maxProfitUSD?: number;
  maxLossUSD?: number;
  isDeltaNeutral: boolean;
  createdAt: string;
  status: 'DRAFT' | 'EXECUTED' | 'CANCELLED';
}export interface MicrostructureExecutionLog {
  id: string;
  timestampMs: number;
  timestampStr: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  signalPrice: number;
  bestBid: number;
  bestAsk: number;
  bidAskSpreadUSD: number;
  bidAskSpreadPct: number;
  marketDepthTop5Ratio: number;
  requestedPrice: number;
  actualFillPrice: number;
  slippageUSD: number;
  slippagePct: number;
  executionLatencyMs: number;
  partialFillsCount: number;
  orderStatus: 'COMPLETE' | 'PARTIAL' | 'REJECTED' | 'CANCELLED';
  rejectionReason?: string;
  brokerageUSD: number;
  sttUSD: number;
  exchangeChargesUSD: number;
  gstUSD: number;
  sebiTurnoverUSD: number;
  stampDutyUSD: number;
  totalStatutoryCostsUSD: number;
  timeBucket: string;
  marketRegime: MarketRegime;
  strategyVersion: string;
  netAchievableExpectancyR: number;
}

export type MarketRegime =
  | 'BULLISH_TREND'
  | 'BEARISH_TREND'
  | 'CHOPPY_SIDEWAYS'
  | 'HIGH_VOLATILITY'
  | 'UNKNOWN'
  | 'BULL_TREND_STRONG'
  | 'BULL_TREND_PULLBACK'
  | 'BEAR_TREND_STRONG'
  | 'BEAR_TREND_PULLBACK'
  | 'RANGE_BOUND_LOW_VOL'
  | 'RANGE_BOUND_HIGH_VOL'
  | 'HIGH_VOLATILITY_EXPANSION'
  | 'BREAKOUT_PENDING';

export type OpportunityClassification = 'NORMAL' | 'STRONG' | 'EXCEPTIONAL_CANDIDATE';

export interface DirectionalThesis {
  underlying: string;
  direction: 'BUY' | 'SELL';
  strategyVersion: string;
  strategyMandate?: string;
  regime: string;
  eventState?: 'NORMAL' | 'EVENT_WATCH' | 'EVENT_ACTIVE' | 'POST_EVENT';
  confidenceLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH';
  expectedHoldHorizon?: string;
  expectedMovePct?: number;
  invalidationLevel?: number;
  opportunityClassification: OpportunityClassification;
  thesisId: string;
  generatedAtMs: number;
}

export interface SetupRegimePerformance {
  setupId: string;
  setupName: string;
  regime: MarketRegime;
  sampleTradesCount: number;
  winRatePct: number;
  profitFactor: number;
  avgRMultiple: number;
  expectancyR: number;
  avgWinUSD?: number;
  avgLossUSD?: number;
  isRecommendedInRegime?: boolean;
  status: 'OPTIMAL' | 'ACCEPTABLE' | 'DEGRADED' | 'PROHIBITED';
  recommendation: string;
}

export interface SmartContractSelectionVerdict {
  symbol: string;
  strike: number;
  optionType: 'CE' | 'PE';
  delta: number;
  isDeltaOptimal: boolean;
  spreadPct: number;
  isSpreadAcceptable: boolean;
  thetaDecayRiskPct: number;
  isThetaSafe: boolean;
  depthLiquidityScore: number;
  selectionScore: number;
  verdict: 'APPROVED_FOR_EXECUTION' | 'REJECTED_LOW_DELTA' | 'REJECTED_WIDE_SPREAD' | 'REJECTED_THETA_TRAP' | 'REJECTED_ILLIQUID';
  rationale: string;
}

export interface CounterfactualReplayLog {
  id: string;
  signalId: string;
  symbol: string;
  rejectedReason: string;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  mfePoints: number;
  maePoints: number;
  wouldHaveWon: boolean;
  filterAlphaUSD: number; // positive = saved loss (+$), negative = lost profit (-$)
  status: 'OBSERVING' | 'SAVED_MONEY' | 'MISSED_OPPORTUNITY';
  timestampMs: number;
}

export interface FreeTierQuotaErrorRecord {
  id: string;
  timestamp: string;
  createdAtMs: number;
  service: 'FIRESTORE_WRITE' | 'FIRESTORE_READ' | 'CONTAINER_RUNTIME' | 'KITE_RATE_LIMIT' | 'OFFLINE_FALLBACK' | 'OUTBOX_RETRY_DROP' | 'NETWORK_OFFLINE';
  actionAttempted: string;
  errorType: 'QUOTA_EXCEEDED' | 'RESOURCE_EXHAUSTED' | 'RATE_LIMITED' | 'REJECTED' | 'OFFLINE_STORED' | 'CONNECTION_TIMEOUT';
  errorMessage: string;
  recoveryAction: string;
  bufferedLocally: boolean;
  impactLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  details?: Record<string, any>;
}
