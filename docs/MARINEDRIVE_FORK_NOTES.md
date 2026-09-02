# MarineDrive Fork / Remix Notes

Purpose: Operational guide and architecture rules for MarineDrive as an active remix of GoldenGate.

## Active Remix Operating Model

1. **Primary Bug-Fixing in GoldenGate**: Dinesh uses the primary GoldenGate repository to troubleshoot core bugs, harden architectures, and establish testing baselines.
2. **Porting to MarineDrive**: Prompts and tasks from GoldenGate are brought over to this repository.
3. **Selective Relevance Filter**:
   - **DO NOT** blindly apply Zerodha, Kite API, IST market sessions, STT/SEBI tax, NSE/BSE holidays, or Indian option lot rules to MarineDrive.
   - Explicitly identify India-specific parts as irrelevant and discard them.
   - Focus exclusively on **Alpaca**, **US Equities/Options**, **USD currency/costs**, and **NYSE/NASDAQ sessions**.
   - Universal patterns (ErrorBoundaries, localStorage quota management, safe boundaries, rate limiters, memory management) SHOULD be ported.

## Recommendation

MarineDrive is US-focused and Alpaca-powered. Inherit GoldenGate's discipline and architecture without inheriting India-specific market assumptions.

## Copy from GoldenGate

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

- GoldenGate empirical win rates.
- GoldenGate calibrated coefficients.
- GoldenGate slippage/liquidity assumptions.
- GoldenGate P&L or trade history.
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

1. Start from the last GoldenGate commit with passing CI and local build.
2. Rename app identity, docs and user-facing labels.
3. Delete or ignore India broker credentials and data archives.
4. Add US market profile.
5. Implement broker adapter.
6. Run paper-only Shadow mode first.
7. Keep all learning `OBSERVATION_ONLY` until US evidence passes sample, session-span and out-of-sample rules.

## Caution

MarineDrive should not be a copy of GoldenGate with symbols renamed. It should inherit the discipline, not the assumptions.

