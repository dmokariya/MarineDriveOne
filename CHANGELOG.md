# CHANGELOG & COMMIT LOG

This document tracks all changes, feature implementations, and quantitative architecture upgrades for every GitHub push/release of the **MarineDrive Terminal** (Zerodha Algo Trading & Quant Platform).

---

## 📅 Commit & Release History

### [v2.16.0] - GG-005 Read-Only Helper
**Date**: 2026-09-01
**Summary**: Added a read-only helper to track GG-005 progress toward a representative verified Shadow sample (>=30 trusted AUTO outcomes preliminary, ~100 maturity).

#### Key Features & Changes:
1. **Pure sample counter** (`src/utils/shadowSampleProgress.ts`): filters trusted AUTO outcomes via the canonical `isTrustedLearningOutcome` gate, then reports count, unique trading days, calendar span, regime distribution, and shortfall to the 30/100 targets. Research-only; never alters trading.
2. **Protected endpoint** (`server/routes/shadowSampleRoutes.ts`): `GET /api/evidence/shadow-sample-progress` (requires terminal auth) wires `getOutcomesFromDb()` into the counter for a live view when the app runs.
3. **Quality**: Added `test/shadowSampleProgress.ts` (12 assertions). Full suite 55/55, TypeScript diagnostics 0 errors, lint and build pass.

**Note**: The live count can only be read from the running/deployed app connected to live Kite sessions; local shell has no trade database, so no count is fabricated here.

### [v2.15.0] - Champion/Challenger Lifecycle Improvements (GG-053 Unit 1)
**Date**: 2026-09-01  
**Summary**: Extended `championEvaluation.ts` with champion history/rollback, a formal HYPOTHESIS lifecycle stage, multi-dimensional challenger comparison, and a read-only (Shadow-only) auto-trader wiring for challenger visibility.

#### Key Features & Changes:
1. **Champion history & rollback (Unit 1.1/1.2)**:
   - `recordChampionSnapshot`, `preserveChampionBeforePromotion`, and `rollbackChampion` keep a caller-owned history so the outgoing champion's evidence snapshot is preserved for rollback before any replacement.
2. **Formal challenger lifecycle (Unit 1.3)**:
   - `ChallengerLifecycleStage` (`CANDIDATE` → `HYPOTHESIS` → `MULTI_DAY_VALIDATION` → `ELIGIBLE_FOR_APPROVAL` / `REJECTED`); a challenger enters `HYPOTHESIS` after initial evidence checks, before multi-day validation.
3. **Multi-dimensional comparison (Unit 1.4)**:
   - `evaluateChallengerPromotion` now also checks R-distribution, regime robustness and capital-efficiency as soft guards (not just net expectancy / win rate / drawdown), surfaced in the checklist.
4. **Read-only auto-trader wiring (Unit 1.5)**:
   - `autoTraderShadowRotation.ts` accepts an optional `ShadowResearchContext`; `rankAutoTraderCandidates` applies a tiny (<=3 GS pts) Shadow-only visibility boost for active research challengers, gated on lifecycle stage. Live mode and the no-context path are byte-identical to prior behavior; nothing auto-promotes.
5. **Quality**: Added `test/championLifecycleIntegration.ts` (8 tests). Full suite 54/54, TypeScript diagnostics (0 errors), lint and build pass.

**Note**: A forward learning roadmap (GG-LR-01..GG-LR-10) and feedback items (GG-FB-01..GG-FB-10) are recorded in `PROJECT_LEDGER.md` as saved, NOT-STARTED scope for a future sitting — no such work is claimed as done here.

---

### [v2.14.0] - Session CSV/JSON Export (Research-Only, GG-026)
**Date**: 2026-09-01  
**Summary**: Added a pure, monitoring-independent date-scoped "session" export that aggregates signals, executed trades and verified outcomes for a single IST date and renders honest CSV/JSON payloads.

#### Key Features & Changes:
1. **Session Export (GG-026)**:
   - `src/utils/sessionExport.ts` derives a session from an IST date key (`YYYY-MM-DD`, mirroring the server `getIstDateKey` helper) and builds CSV/JSON payloads from row arrays passed in by the caller.
   - CSV serializer (`serializeToCsv` / `csvEscapeCell`) is delimiter-aware and safely quotes cells containing delimiters, double-quotes or newlines; `buildSessionExport` returns summary + `csv` + `json` in one report.
   - Honesty contract: repeatable win/loss/PnL summary is computed ONLY over verified-eligible outcomes; unverified rows are exported as rows but never counted toward the summary and never relabeled as verified.
   - Contract flags: `researchOnly:true`, `monitoringIndependent:true`, `mayAlterTrading:false`; module never reads storage nor writes to any sink — the caller decides whether/how to trigger a download.
   - `test/sessionExport.ts` covers contract, summary honesty, CSV/JSON correctness and empty/unverified edge cases.

2. **Quality**: Full suite 53/53 suites, TypeScript diagnostics (0 errors) and production build all pass.

---

### [v2.13.0] - Repair Concurrent Push Build Breakage
**Date**: 2026-09-01  
**Summary**: Fixed ~29 TypeScript errors introduced by a concurrent push (`2f93494 "1.07am"`) that left `main` failing CI, without altering runtime behavior.

#### Key Features & Changes:
1. **Build repair (concurrent `main` fix)**:
   - `src/utils/autoTraderShadowRotation.ts`: corrected the sort-direction inversion (double flip) so EV ranking is descending; replaced non-existent signal fields (`origin`, `tradingMode`, `optionType`) with real ones (`source === 'ZERODHA_KITE_LIVE'`, `status !== 'DISCARDED'`, `optionStyle` mapping to CE/PE/NA); fixed the `baseEV`→`baseEv` typo; dropped unused/broken imports.
   - `src/utils/instrumentExpressionEngine.ts`: import `isThesisEligibleForInstrumentEvaluation` from `thesisEngine`; read `thetaDecayPctPerDay` from `quantMetrics.greeks`; use the local `expectedValueINR` for `netExpectedValueINR`; split the type re-export (`export type`).
   - `src/utils/thesisEngine.ts`: removed reads of non-existent `LiveTradeSignal` fields (`eventState`, `expectedMovePct`, `invalidationReason`); widened the eligibility param type to a `DirectionalThesis` pick.
   - `src/utils/executionModel.ts`: removed the invalid `Object.entries` type argument.
   - `src/utils/quant/contractEvaluator.ts`: surface `lotSize` in the return type and returned objects.
   - `src/types.ts`: added `holdingTimeMins?` to `ResearchSignalLog` and the counterfactual exit-research keys to `ExitResearchAnalysis`.

2. **Quality**: Full suite 52/52 suites, TypeScript diagnostics (0 errors) and production build all pass after the repair.

---

### [v2.12.0] - Monitoring-Independent Coverage/Funnel Observability (GG-056)
**Date**: 2026-09-01  
**Summary**: Added a monitoring-independent Shadow acquisition funnel (observed / rejected / executed / verified / learning-eligible) that never relabels unverified evidence as verified.

#### Key Features & Changes:
1. **Coverage/Funnel Metrics (GG-056)**:
   - `src/utils/coverageFunnelMetrics.ts` computes a pure, exporter-independent funnel with per-category coverage.
   - Honesty invariants: `UNVERIFIED` evidence stays in the honest EXECUTED bucket and never counts as verified; `LEARNING_ELIGIBLE` is a strict subset of `VERIFIED`; every observed candidate is partitioned exactly once (broad discovery preserved).
   - Contract: `monitoringIndependent:true`, `tradingUnaffected:true`, `mayAlterTrading:false`; `toMarineDriveFunnelMetrics` maps counts to telemetry names without calling any exporter.

2. **Quality**: Full suite 52/52 suites, TypeScript diagnostics (0 errors) and production build all pass.

---

### [v2.11.0] - Shadow Exploration Buckets (Research-Only)
**Date**: 2026-09-01  
**Summary**: Separated Shadow evidence allocation conceptually into CORE / EXPLORATION / CHALLENGER buckets without narrowing broad Shadow discovery, allocating capital, or changing live sizing.

#### Key Features & Changes:
1. **Shadow Exploration Buckets (GG-055)**:
   - `src/utils/shadowExplorationBuckets.ts` assigns every candidate/trusted outcome to exactly one bucket: CORE (established, high-confluence, positive-EV breadth coverage), EXPLORATION (broad discovery), or CHALLENGER (challenger study).
   - `narrowsShadowDiscovery:false`, `allocatesCapital:false`, `mayInfluenceLiveSizing:false`, `requiresExplicitApprovalForUsage:true`.
   - Reuses the canonical `evaluateLearningEligibility` gate for each bucket's evidence tier.

2. **Quality**: Full suite 51/51 suites, TypeScript diagnostics (0 errors) and production build all pass.

---

### [v2.10.0] - Research-Only Instrument Expression, Champion Evaluation & Exit Learning
**Date**: 2026-09-01  
**Summary**: Added three research-only modules (instrument-expression comparison, Champion/Challenger evaluation, exit-learning study) that provide transparent evidence beside current ranking without auto-switching instruments, promoting challengers to Live, or changing live exits.

#### Key Features & Changes:
1. **Instrument-Expression Research (GG-051)**:
   - `src/utils/instrumentExpressionResearch.ts` groups trusted evidence by strategy mandate x instrument expression (equity/future/weekly/monthly) and reports expectancy, win-rate, profit factor and drawdown per group.
   - Research-only contract: `maySwitchInstruments:false`, `switchRequiresExplicitApproval:true`.

2. **Champion/Challenger Evaluation (GG-053)**:
   - `src/utils/championEvaluation.ts` formalizes Shadow-only challenger evaluation with multi-day/out-of-sample promotion gates and an explicit approval step.
   - Never auto-promotes: `PROMOTE_CHALLENGER_TO_LIVE` remains forbidden autonomy; `applyExplicitApproval` is the only path to `wouldReplaceChampion:true`.

3. **Exit-Learning Research (GG-054)**:
   - `src/utils/exitLearningResearch.ts` classifies post-exit path research (premature / timely-save / near-optimal) and groups runner, time-stop and partial-exit study candidates by strategy using replay/counterfactual path evidence.
   - Research-only contract: `mayChangeExits:false`, `exitChangeRequiresExplicitApproval:true`, fallback `NORMAL_DEFENSIVE`.

4. **Quality**: Full suite 50/50 suites, TypeScript diagnostics (0 errors) and production build all pass.

---

### [v2.9.0] - Bounded Durable Store, Greek-Aware Risk Governor & Backlog Verification
**Date**: 2026-09-01  
**Summary**: Bound the Firestore durable store's hydration and outbox-retention footprint, extended the portfolio risk governor with a portfolio-Greeks dimension, and verified the high-priority FIXED_UNVERIFIED backlog.

#### Key Features & Changes:
1. **Bounded Durable Store (GG-034)**:
   - Hydration capped per-collection (1000) and globally (5000) so initial sync cannot pull an unbounded collection into browser memory.
   - Retry outbox capped at 300 items with oldest-first eviction; pure rules extracted to `src/utils/durableBounds.ts` and covered by a real behavioral test (`test/durableBounds.ts`).

2. **Greek-Aware Portfolio Risk Governor (GG-052)**:
   - `evaluatePortfolioRiskGovernor` now computes portfolio Greeks and emits `NET_GREEK_EXPOSURE_HIGH` when cumulative |netDelta| exceeds the live (3.0) or shadow (6.0) threshold, and `GREEKS_EXPOSURE_TOO_LARGE` when total exposure exceeds 50% of equity.
   - Governor result now exposes the measured `portfolioGreeks`. 7 focused governor tests, including the new Greeks dimension.

3. **Backlog Verification**:
   - Confirmed the high-priority FIXED_UNVERIFIED items (GG-046, GG-047, GG-048, GG-049, GG-057, GG-050, GG-052) are each genuinely implemented with behavioral test coverage (not existence-only scans). Full suite: 47/47 suites, typecheck and build pass.

---

### [v2.8.0] - Broker Route Security & Risk/Evidence Integrity Hardening
**Date**: 2026-09-01  
**Summary**: Protected all broker mutation routes with terminal auth, closed order-lifecycle and data-integrity gaps flagged in a deep code review. Commit `abb1570`.

#### Key Features & Changes:
1. **Broker Mutation Route Protection (`zerodhaRoutes.ts`, frontend call sites)**:
   - `/api/zerodha/connect`, `/api/zerodha/execute-order`, `/api/zerodha/reconcile`, `/api/zerodha/validate-pre-trade` now require terminal bearer auth.
   - Terminal token propagated from all frontend call sites (App, AutoTraderConfirmModal, ZerodhaApiBridgeModal, ZerodhaConnectionHeader, usePositionManager, useZerodhaKiteSync).

2. **Order Lifecycle & Kill-Switch Integrity**:
   - Kill switch now cancels all non-terminal in-flight orders (PENDING/OPEN/TRIGGER_PENDING), not just PENDING.
   - Dual live combo no longer stamps unconfirmed broker fills as FILLED; uses PENDING with fill-confirmation-pending messaging.

3. **Risk & Data Integrity**:
   - Drawdown stepdown (`currentAccountDrawdownPct`) threaded through the pre-trade risk gate so the 50% risk-budget cut actually triggers.
   - Daily-loss-limit deduplicated to the shared `LIVE_DAILY_LOSS_LIMIT_PCT` constant.
   - Broker reconciliation made direction-aware via buy/sell quantities.
   - Replaced fabricated technical-indicator strings with genuine computed tech/depth values.
   - Signal cards no longer render fabricated demo greeks/indicators as measured data.

---

### [v2.7.0] - Quantitative Hardening, Empirical Calibrations & Mathematical Reproducibility
**Date**: 2026-08-26  
**Summary**: Completed institutional pre-live mathematical hardening, exchange lot size calibrations, three-way outcome classification (WIN/LOSS/BREAKEVEN), centralized resilient API client (`apiClient.ts`), Monte Carlo bootstrap verification, and 82-suite comprehensive test validation.

#### 🚀 Key Features & Changes:
1. **Exchange Lot Size & Contract Calibrations (`contracts.ts`, `quantEngine.ts`, `optionEngine.ts`)**:
   - Calibrated NIFTY option lot size to **65** (NSE revised format), BANKNIFTY to **15**, FINNIFTY to **40**, MIDCPNIFTY to **50**, SENSEX to **10**, and cash equities strictly to **1**.
   - Fractional year time to expiry calculation ($T = \text{DTE} / 365.25$) using IST market close timestamps (15:30 IST).
   - Analytical Black-Scholes solver with verified analytical Delta ($\Delta$), Gamma ($\Gamma$), daily Theta ($\Theta$), and Newton-Raphson IV root-finding.

2. **Deterministic Three-Way Trade Outcome Classification (`quantMemory.ts`, `dataFileLogger.ts`)**:
   - Replaced binary classification with strict **`WIN`**, **`LOSS`**, and **`BREAKEVEN`** (within $\pm$ ₹10 friction bounds).
   - Removed ungrounded fallback win probabilities in favor of empirical sample statistics.

3. **Centralized Resilient Authenticated Fetch (`src/utils/apiClient.ts`)**:
   - Centralized master password auth header propagation, 401 session expiration handling, exponential backoff retries, and timeout abort controllers.

4. **Empirical Probability Calibration & Smart Strike Selection (`probabilityCalibrator.ts`, `microstructureExecutionEngine.ts`)**:
   - Wilson Score 95% confidence intervals, Bayesian Beta-Binomial conjugate updating, and Monte Carlo bootstrap sample-size gating ($N \ge 30$).
   - Delta sweet-spot filter ($\Delta \in [0.45, 0.68]$), theta decay trap blocker ($>22\%$/day), and bid-ask spread checks ($\le 1.2\%$).

5. **100% Automated Pre-Live Test Suite (`test/preLiveHardening.ts`)**:
   - 82 comprehensive automated test cases covering missing data fail-closed integrity, risk gates, Greeks, lot sizes, Monte Carlo, and statutory transaction costs passing with 100% success.

---

### [v2.6.0] - Unbypassable Server-Side Pre-Trade Risk Gate & Persistent RMS Architecture
**Date**: 2026-08-20  
**Summary**: Hardened `/api/zerodha/execute-order` to make pre-trade risk validation completely unbypassable. Orders now internally fetch fresh Zerodha quotes and depth, strictly resolve instruments with zero heuristic fallback, derive contract lot sizes exclusively from the live instrument master, enforce risk-sized quantities, protect administrative risk endpoints, and persist critical risk state across server restarts.

#### 🚀 Key Features & Changes:
1. **Unbypassable Server-Side Order Execution Gate (`server.ts`)**:
   - Eliminated all heuristic fallback lot sizes and exchanges in order execution. If an instrument cannot be resolved from the official Zerodha master index, execution is aborted with `UNRESOLVED_INSTRUMENT` (HTTP 422).
   - Internally queries Zerodha Kite live quote & order book depth directly inside the server pipeline prior to placing any orders.
   - Enforces market session gates (IST 09:15-15:15 validation), daily loss limits, and consecutive loss cooldowns natively on the server.
   - Rechecks live price slippage and book bid-ask spread against live depth.
   - Derives quantity strictly from account equity risk budget and verified instrument lot size.

2. **Persistent Risk Store & State Engine (`server/riskStore.ts`)**:
   - Persists kill switch status, daily realized PnL, consecutive loss count, and risk parameters to disk (`data/server_risk_state.json`) to survive server restarts.
   - Automatic IST midnight rollover detection to reset daily trading statistics.
   - Records order placement and trade results seamlessly.

3. **Protected Risk Management Endpoints**:
   - Secured `/api/server/kill-switch`, `/api/server/risk-state`, and `/api/zerodha/record-trade-result` with session and authorization verification (`isAuthorizedRiskRequest`).

---

### [v2.5.0] - Independent Pre-Trade Risk Gate & Strategy Attribution Architecture
**Date**: 2026-08-20  
**Summary**: Decoupled Signal Generation from Pre-Trade Execution Risk validation, added multi-factor Quantitative Strategy Attribution (MarineDrive score), net expected value with fee deductions, synthetic data isolation, and server-side kill switch controls.

#### 🚀 Key Features & Changes:
1. **Independent Pre-Trade Risk & Execution Gate (`src/utils/riskGate.ts`, `server.ts`)**:
   - Implemented strict 8-factor validation before order routing:
     - Server-side emergency kill switch check.
     - Account equity daily loss circuit breaker (-2% max drawdown).
     - Consecutive loss cooldown gate (3 losses pauses execution).
     - IST Market session validation (Pre-open, Regular 09:15-15:15, Square-off 15:15-15:30, Closed).
     - Live quote freshness threshold (3000ms max latency).
     - Bid-Ask spread & depth validation (≤ 1.5% maximum spread).
     - Price slippage check against live LTP (≤ 2.0% tolerance).
     - Portfolio directional correlation limit (max 3 concurrent directional trades).
   - Added `/api/zerodha/validate-pre-trade` and `/api/server/kill-switch` server endpoints.

2. **Multi-Factor Strategy Attribution & MarineDrive Score (`src/utils/quantEngine.ts`)**:
   - Replaced unexplainable probabilistic models with transparent multi-factor scoring:
     - Regime & Trend Confluence (20 pts).
     - Technical Momentum / RSI / EMA (15 pts).
     - Option Greeks & Delta Quality (15 pts).
     - Liquidity & Book Depth (15 pts).
     - Market Microstructure / Support-Resistance (10 pts).
     - Net Risk-Reward Ratio (10 pts).
   - Integrated realistic round-trip exchange fees & STT/brokerage deductions into Net Expected Value (`netExpectedValueINR`).

3. **Synthetic Data Isolation**:
   - Renamed synthetic generator to `generateDemoCandles` to guarantee no synthetic data feeds live trading signals, backtests, or order execution.

4. **UI Attribution & Risk Visualizer (`src/components/LiveSignalsView.tsx`)**:
   - Added Confluence Score badges (e.g., `Score 85/100`), Net EV indicators, and complete factor attribution scorecards to signal cards.

---

### [v2.4.0] - Universal Real Data Rule & Black-Scholes Mathematical Engine
**Date**: 2026-08-20  
**Summary**: Removed mock fallback data, implemented full Black-Scholes continuous pricing and Greeks solver, and established the strict universal rule: `NO LIVE DATA = NO SIGNAL = NO ORDER`.

#### 🚀 Key Features & Changes:
1. **Mathematical Black-Scholes Options Engine (`src/utils/quantEngine.ts`)**:
   - Implemented exact $d_1, d_2$ formulations, standard normal cumulative distribution ($\Phi(x)$) and probability density ($\phi(x)$).
   - Analytical Greeks calculation:
     - Delta ($\Delta$): Exact price sensitivity for Calls and Puts.
     - Gamma ($\Gamma$): Option Delta acceleration with moneyness curvature.
     - Theta ($\Theta$): Daily premium time decay in INR.
     - Vega ($\nu$): Option price sensitivity per 1% change in Implied Volatility.
     - In-the-money (ITM) exact probability: $N(d_2)$.
   - Newton-Raphson numerical solver for deriving true Implied Volatility (IV, $\sigma$) from live market prices.

2. **Universal Real Data Rule (`NO LIVE DATA = NO SIGNAL = NO ORDER`)**:
   - `/api/quotes` and `/api/zerodha/quotes` return strictly live market quotes. No artificial mock ticks or synthetic quotes.
   - When Zerodha Kite is disconnected, the terminal displays `DISCONNECTED` status and signals are tagged `INSUFFICIENT_DATA`.
   - The Automated Trading Engine (`App.tsx`) halts order dispatch if live market quote provenance (`source === 'ZERODHA_KITE_LIVE'`) is missing.

3. **Dynamic Market Regime Detection**:
   - Replaced static regime assumptions with dynamic spot index evaluations using EMA 9/21 ribbons, VWAP position, RSI(14) momentum, and India VIX thresholds.

4. **Zerodha Historical Candle Proxy**:
   - Added `/api/zerodha/historical` endpoint supporting 1m, 5m, 15m, 60m, and daily intervals directly via Kite Connect instrument tokens.

---

### [v2.3.0] - Exchange Slicing, Slippage Protection & Risk Gateways
**Date**: 2026-08-19  
**Summary**: Institutional order management with NSE Freeze limit auto-slicing and slippage guard buffers.

#### 🚀 Key Features & Changes:
1. **Exchange Freeze Limit Slicer (`autoSliceOrderQuantity`)**:
   - Automatically slices multi-lot orders exceeding exchange limits (NIFTY: 1,800 qty, BANKNIFTY: 900 qty, FINNIFTY: 1,800 qty, SENSEX: 1,000 qty).
2. **Slippage-Protected Limit Execution (`calculateSlippageProtectedPrice`)**:
   - Converts market orders into buffered limit orders (0.25%, 0.50%, 1.00%) to safeguard against illiquid book spread gaps.
3. **Emergency Square-Off Kill Switch**:
   - 1-click master kill switch to cancel all open orders and market-exit open positions simultaneously.

---

### [v2.2.0] - Disciplined Profit-Only Auto-Trader & Trailing Stop Loss
**Date**: 2026-08-18  
**Summary**: Intelligent auto-trader execution loop with dynamic Break-Even and Profit Locking rules.

#### 🚀 Key Features & Changes:
1. **Disciplined Entry Filter**:
   - Only enters trades with $\ge 80\%$ calibrated win probability, positive Expected Value ($\text{EV} > 0$), and no counter-trend or OTM theta trap warnings.
2. **Dynamic Trailing Stop Loss**:
   - **+5% Profit**: Moves Stop Loss to Break-Even price.
   - **+10% Profit**: Locks in a minimum +5% guaranteed profit floor.
3. **15-Minute Theta Decay Exit Rule**:
   - Automatically triggers position exit if an option trade remains flat for 15 minutes to preserve capital against Theta decay.

---

### [v2.1.0] - Comprehensive F&O Catalog & Contract Categorization
**Date**: 2026-08-17  
**Summary**: Full matrix of NIFTY, BANKNIFTY, FINNIFTY, SENSEX, and liquid intraday equities.

#### 🚀 Key Features & Changes:
1. **Active Option Matrix**:
   - Real strike chains across ITM, ATM, and OTM strikes.
   - Categorized by Delta brackets (Deep ITM: $\Delta \ge 0.65$, ATM: $\Delta \approx 0.50$, OTM: $\Delta \le 0.35$).
2. **Bad Trade & Theta Trap Warning Badges**:
   - Visually flags low-delta speculative out-of-the-money options to protect retail traders.

---

### [v2.0.0] - Zerodha Kite Connect Production Bridge & Full-Stack Node.js Architecture
**Date**: 2026-08-15  
**Summary**: Transitioned to full-stack Express + Vite architecture with secure server-side Zerodha Kite Connect proxy.

#### 🚀 Key Features & Changes:
1. **Server-Side API Proxy (`server.ts`)**:
   - Full Kite Connect v3 REST client for user profile, orders, positions, margins, quotes, and webhooks.
   - Encrypted session credential handling on the backend.
2. **UI Redesign**:
   - High-contrast institutional dark trading terminal styling with responsive Tailwind CSS components.

---

## 📝 Guidelines for Future GitHub Commits

When preparing a new commit and push to GitHub, update this file using the following structure:

```markdown
### [vX.Y.Z] - <Descriptive Title>
**Date**: YYYY-MM-DD  
**Summary**: 1-2 sentence overview of what was changed and why.

#### 🚀 Key Features & Changes:
1. **Component / Module Name**:
   - Bullet points outlining functional and mathematical changes.
2. **API & Backend Updates**:
   - List any new or updated endpoints.
3. **Risk & Safety Controls**:
   - List any new execution gates, bounds, or safeguards added.
```
