# MarineDrive Fork / Remix Notes

Purpose: Operational guide and architecture rules for MarineDrive as an active remix of MarineDrive.

## Active Remix Operating Model

1. **Primary Bug-Fixing in GoldenGate**: Dinesh uses the primary GoldenGate repository (formerly "the primary MarineDrive repository") to troubleshoot core bugs, harden architectures, and establish testing baselines.
2. **Porting to MarineDrive**: Prompts and tasks from MarineDrive are brought over to this repository.
3. **Selective Relevance Filter**:
   - **DO NOT** blindly apply Zerodha, Kite API, IST market sessions, STT/SEBI tax, NSE/BSE holidays, or Indian option lot rules to MarineDrive.
   - Explicitly identify India-specific parts as irrelevant and discard them.
   - Focus exclusively on **Alpaca**, **US Equities/Options**, **USD currency/costs**, and **NYSE/NASDAQ sessions**.
   - Universal patterns (ErrorBoundaries, localStorage quota management, safe boundaries, rate limiters, memory management) SHOULD be ported.

## Recommendation

MarineDrive is US-focused and Alpaca-powered. Inherit MarineDrive's discipline and architecture without inheriting India-specific market assumptions.

## Copy from MarineDrive

- Evidence integrity rules.
- Shadow-first workflow.
- Trading philosophy and learning governance.
- Execution-boundary pattern.
- Readiness checklist style.
- CI quality workflow.
- Broker-adapter concept.
- Settings safety levels.
- Cross-app fix log and learning protocol.

## Replace for MarineDrive

- Broker adapter: Zerodha/Kite -> Alpaca or chosen US broker.
- Market profile: IST/NSE/BSE/INR -> US timezone, NYSE/Nasdaq calendars, USD, US holidays and sessions.
- Instrument universe: NIFTY/BANKNIFTY/FINNIFTY/SENSEX -> US equities, ETFs and options universe.
- Costs: Indian STT/SEBI/stamp/brokerage -> US commission, fees, SEC/TAF/option fees and broker-specific costs.
- Product/order rules: MIS/NRML and NSE lots -> US order types, buying power, pattern-day-trading constraints and option approval level.
- Volatility proxy: INDIA VIX -> VIX or chosen US volatility proxy.
- Evidence thresholds only after US Shadow data exists.

## Do not copy as trusted learning

- MarineDrive empirical win rates.
- MarineDrive calibrated coefficients.
- MarineDrive slippage/liquidity assumptions.
- MarineDrive P&L or trade history.
- India-specific event/regime conclusions.
- Any secrets, tokens, account identifiers or private data.

## Small changes that make a future fork easier

These are safe to do only when touching the same area for another reason:

1. Move India constants into a `MarketProfile` config.
2. Route runtime broker calls through the existing broker adapter instead of direct Kite calls.
3. Keep evidence records market-profile aware.
4. Keep strategy logic separate from instrument-expression logic.
5. Keep tests broker-neutral where possible.

## Fork checklist

1. Start from the last MarineDrive commit with passing CI and local build.
2. Rename app identity, docs and user-facing labels.
3. Delete or ignore India broker credentials and data archives.
4. Add US market profile.
5. Implement broker adapter.
6. Run paper-only Shadow mode first.
7. Keep all learning `OBSERVATION_ONLY` until US evidence passes sample, session-span and out-of-sample rules.

## Caution

MarineDrive should not be a copy of MarineDrive with symbols renamed. It should inherit the discipline, not the assumptions.

## Learning Integrity — The Fork's Hardest Risk

The app's learning system (`shadowEvidence.ts`, `probabilityCalibrator.ts`, `shadowSampleProgress.ts`) depends on an evidence-integrity marker `ZERODHA_KITE_LIVE` (the `quoteSource` value). Three functions gate whether a trade counts as trusted:

- `isVerifiedShadowPosition()` — requires `pos.quoteSource === 'ZERODHA_KITE_LIVE'`
- `isEntryVerifiedShadowPosition()` — same check
- `isTrustedLearningOutcome()` — requires `outcome.quoteSource === 'ZERODHA_KITE_LIVE'`

**If this marker gets renamed to `ALPACA_LIVE` (or anything else) inconsistently across files, the learning gate silently rejects every Shadow outcome. The app runs but does not learn. No crash, no error — just silence.**

### Rules

1. **Atomic rename**: Every setter and every checker of `ZERODHA_KITE_LIVE` must be renamed in the same commit batch. Never split it.
2. **P4 ONLY — narrow exception for literal broker-source identifier**: The string `ZERODHA_KITE_LIVE` inside the trusted-evidence checker functions in `src/utils/shadowEvidence.ts` (`isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome`) and their tests (`test/shadowEvidence.ts`, `test/shadowSampleProgress.ts`) may be renamed to `ALPACA_LIVE` atomically together with every producer/setter and its tests. This is the one and only permitted touch of learning files — literal string replacement only, nothing else.
3. **NEVER change learning logic/math/eligibility**: `probabilityCalibrator.ts`, `shadowLifecycleTracker.ts`, `learningEligibility.ts`, `championEvaluation.ts`, `capitalAllocationResearch.ts`, `exitLearningResearch.ts`, `shadowExplorationBuckets.ts`, `learningPipelineOrchestrator.ts`, `coverageFunnelMetrics.ts`, `opportunityReplay.ts`, `evidenceSummary.ts`, `instrumentExpressionResearch.ts`. Also never weaken `isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome` conditions, quote freshness/depth requirements, or sample eligibility thresholds.
4. **Only the producers may be rewritten**: `src/adapters/zerodhaAdapter.ts`, `server/routes/zerodhaRoutes.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/utils/kiteTickerManager.ts`, `src/utils/zerodhaOrderNormalization.ts`, `src/utils/quoteLookup.ts`. These emit `ZERODHA_KITE_LIVE` — they get renamed to `ALPACA_LIVE` (or equivalent).
5. **Exchange prefix renaming must preserve quote matching**: `quoteLookup.ts` prefixes (`NFO:`, `NSE:`, `BSE:`, `BFO:`, `MCX:`) feed quote resolution → evidence. Broken matching → `isLtpAvailable === false` → risk freeze → no exits → no outcomes.
6. **Test the gate**: After rename, run `test/shadowEvidence.ts` and `test/shadowSampleProgress.ts`. If `isTrustedLearningOutcome` starts rejecting everything, the rename is incomplete.

### Server routes note

`server/routes/zerodhaRoutes.ts` (1356 lines) is purely a broker integration surface — it emits `source: 'ZERODHA_KITE_LIVE'` in quote payloads but does NOT import or call any learning function. Safe to rewrite at the route layer. The evidence-integrity marker string lives in `shadowEvidence.ts` (checkers — literal `ZERODHA_KITE_LIVE`→`ALPACA_LIVE` replacement allowed in P4 only) and the quote producers (setters — rename).

