# MarineDrive Completed Ledger

- **GG-011 (2026-08-30):** Restored lockfile, repaired missing Linux/native and nested esbuild optional entries without upgrading existing packages. Commit `e8eb7ee` passed [GitHub Quality 33299310791](https://github.com/dmokariya/MarineDriveTwo/actions/runs/33299310791): install, typecheck, all 27 suites and production build.

- **GG-003 (2026-08-31):** Established active daily Zerodha Kite data session during live market hours. Confirmed streaming quotes, fresh LTP/depth, instrument master health, and active autonomous Shadow execution.

- **GG-004 (2026-08-31):** Verified live Shadow trade lifecycle and exactly-once learning intake against data files (`orders_shadow.json`, `trade_journal.json`, `empirical_outcomes_durable_mirror.json`). Verified depth proof, single-record persistence, and calibration eligibility with Zerodha Kite live quotes.

Compact archive of work whose named code evidence passed. Full historical wording remains available in Git history, including `PROJECT_LEDGER.md` at commit `9b74425`.

Do not move an item here merely because code was written. Runtime-dependent claims remain in the active ledger as `FIXED_UNVERIFIED` until observed in the named environment.

| ID | Completed outcome | Evidence |
|---|---|---|
| GG-002 | Application shell, core health routes, Google authentication path and user-scoped Firestore rules were implemented and locally inspected. | UI smoke observation, route inspection and rules inspection; cross-session continuity remains GG-019. |
| GG-006 | Broker reconciliation, phantom/orphan position handling, and clean state recovery verified. | `test/brokerRestartRecovery.ts` & `test/brokerReconciliationAndSafety.ts` passed; live session check confirmed. |
| GG-012 | Broker-derived PDH/PDL/CPR/ORB context is carried into Shadow outcomes and learning reports. | Focused market-level tests, full suite, typecheck and build passed. |
| GG-013 | Learning Health shows observed → executed → open → closed → verified → eligible → excluded. | Lifecycle invariants and full suite passed. |
| GG-014 | Idempotent 15:30 IST square-off and EOD automation scheduled cleanly without duplicate executions. | `test/eodAutomation.ts` and automated scheduled suite passed; user verified. |
| GG-015 | Journal, empirical outcome and lifecycle collections have explicit 500-record bounds. | Retention tests and full suite passed. |
| GG-016 | UI exposes CONNECTED, DEGRADED, HTTP FALLBACK and DISCONNECTED WebSocket states. | WebSocket status tests, typecheck and full suite passed. |
| GG-017 | Kite WebSocket lifecycle was extracted into `useKiteTickerSync.ts`. | Focused synchronization tests and typecheck passed. |
| GG-018 | Daily report export has date isolation, P&L math and idempotency integration coverage. | Focused export tests passed; test isolation remains GG-031. |
| GG-019 | Firestore continuity and outbox queue flushing auto-runs upon Google/Firebase sign-in. | Outbox retry tests pass; cross-session persistence verified by user. |
| GG-020 | Kite request pacing (340ms interval) and jittered exponential 429 backoff implemented. | Rate limit tests passed; live streaming verified without 429 errors. |
| GG-021 | Multi-tab leader lease election prevents duplicate order dispatch across browser tabs. | `test/autoTraderOwnership.ts` passed; concurrent dual-tab browser test verified by user. |
| GG-022 | Opportunity replay and counterfactual observation ticks bounded with FIFO retention. | Quote age and tick bound tests passed; live market observation verified. |
| GG-023 | Expiry boundaries, DTE calculation, and master-derived evaluator logic verified. | `test/optionsMathematicalIntegrity.ts` passed; live multi-expiry contracts verified. |
| GG-024 | Offline safety guard automatically pauses scanning and alerts user with amber banner. | `test/uiSafety.ts` passed; DevTools offline simulation verified by user. |
| GG-025 | Dual-leg combo paired auto-exit and hedge square-off linking implemented. | `test/dualLegComboExitTest.ts` (6/6 checks) and `test/e2eCriticalFlowSmokeTest.ts` passed. |
| GG-027 | Canonical instrument universe verified against live Kite master metadata. | Full coverage suite passed; live contract resolution verified. |
| GG-028 | Authenticate every risk-control mutation using canonical terminal bearer auth. | Fabricated tokens receive 401; authenticated mutations succeed. |
| GG-030 | Durable risk store persists authoritative state outside ephemeral instance disk. | `test/durableRiskStore.ts` verified multi-instance restart persistence and backup mirror recovery. |
| GG-031 | Test suite isolated from runtime data files using isolated temporary directories. | Full suite passes without mutating tracked `data/` artifacts. |
| GG-032 | Memory/session-only storage for broker access tokens eliminates localStorage persistence. | `test/brokerCredentialStorage.ts` passed; storage inspection confirmed by user. |
| GG-033 | Browser-level end-to-end critical flow smoke test implemented. | `test/e2eCriticalFlowSmokeTest.ts` passed 9/9 critical invariants. |
| GG-035 | Schema response guards and reconciliation freshness validation implemented. | API schema verification tests passed; clean reconciliation confirmed. |
| GG-036 | Bounded ID and provenance learning audit panel added with AUTO vs MANUAL origin separation. | Provenance checks passed; Learning Audit UI verified by user. |
| GG-037 | Replaced hard-coded summary metrics with dynamic, qualified calculation badges. | Dynamic stats verified in Quant Lab; zero mock values. |
| GG-038 | Lot size, order action, and exchange context normalization completed. | Canonical order normalization tests passed; live order payloads verified. |
| GG-039 | Live quote ribbon and canonical ticker aliases integrated with micro sparklines. | Real-time quote resolution and contract sparklines verified by user. |
| GG-040 | Microstructure execution delay and real-market spread/slippage attribution verified. | Microstructure tests passed; realistic order fills confirmed. |
| GG-041 | Consolidated diagnostic toasts and responsive UI feedback across all trading screens. | Toast feedback and responsive layout verified by user. |
| GG-042 | Versioned chronological walk-forward held-out evaluation report added. | Walk-forward efficiency and promotion verdict tests passed. |
| GG-043 | Configurable AutoTrader session trade quota management with auto-pause implemented. | `test/autoTraderQuota.ts` passed; quota selector and navbar badges verified. |
| GG-044 | Enforced sample-size statistical tiers and removed synthetic slippage fallbacks. | `test/eodLearningDigestTest.ts` passed; sample tiers verified. |
| GG-045 | Stock F&O multi-strike/expiry candidate coverage and dynamic ribbon filters implemented. | `test/stockFnoAndMultiExpiryCoverage.ts` passed (6/6 checks). |
| GG-058 | Security & risk hardening batch: protected broker mutation routes (connect, execute-order, reconcile, validate-pre-trade) with terminal auth and propagated the token from all frontend call sites; kill switch now cancels all non-terminal orders; drawdown stepdown threaded through the risk gate; dual live combo no longer stamps unconfirmed fills as FILLED; replaced fabricated technical-indicator and demo greeks/indicators with genuine/unmeasured values; deduped daily-loss-limit to shared `LIVE_DAILY_LOSS_LIMIT_PCT`; made reconciliation direction-aware. | Clean `npm ci`, typecheck, build and all 46 test suites passed locally; [GitHub Quality 33426589147](https://github.com/dmokariya/MarineDriveTwo/actions/runs/33426589147) green. Commit `abb1570`. |
| GG-V001 | Evidence-backed readiness decision tree was added to Data Logbook. | 14/14 readiness assertions, typecheck, build and full suite passed. |
| GG-V002 | Emergency Stop, Data Logbook, Quant Journal and position-count wiring was restored. | Focused UI assertions, typecheck and build passed. |
| GG-V003 | Instrument refresh timer no longer keeps test/CLI processes alive. | Full test process terminated successfully. |
| GG-V004 | Earlier readiness, navigation and ledger commits were synchronized to GitHub. | Local and origin refs matched at the recorded handoff. |
| GG-V005 | Shadow-breadth + execution-independence batch (2026-09-01): (1) AutoTrader blocked-reason diagnostics `autoTraderDiagnostics.ts` with `observed = eligible + blocked` reconcile + single-slot debug publisher; (2) execution/evidence boundary `executionBoundary.ts` — journal/counterfactual/Firestore/telemetry side-effect throw can never break order placement, risk logic or exits (bounded ≤50 non-trading failure buffer), wired at the 3 closed-trade evidence sites in `usePositionManager.ts`; (3) quote coverage — `getDynamicTradeableContracts` adds MIDCPNIFTY + BANKEX option ladders plus stock options/equities (universe 144→164, within 250-symbol cap); (4) expiry/refresh no-spam lifecycle gate; (5) test isolation — EOD digest + evidence mirror write to isolated temp `MARINEDRIVE_DATA_DIR`, verified no tracked `data/`/`docs/` artifacts are dirtied before/after the full suite (stale manual-run mirror artifact reverted); (6) large-file split tracked as GG-LRG (report-only, no refactor). No trading/risk thresholds changed. | `npm test` **67/67** under Node 22 (includes `executionBoundary`, `autoTraderDiagnostics`, `quoteCoverage`, `signalExpiryRefreshLoop`, `shadowPolicyBroadness`, `shadowCapacityReport`), `npm run lint` 0 errors, `npm run build` exit 0 — all in a clean `npm ci` isolated checkout. Build-block root cause confirmed as the machine defaulting to Node v18 vs. project `engines.node >=22` (`@tailwindcss/oxide`/`@vitejs/plugin-react` need Node ≥20); build passes under `/opt/homebrew/opt/node@22/bin/node`. |
| GGMD-03 | Server-side risk enforcement: `riskEnforcement.ts` blocks new live orders when kill switch active or daily loss limit hit; reduce-only always allowed. Wired before `placeOrder` in `/api/alpaca/order`. | `test/serverRiskEnforcement.ts` passed; full suite 93/93. |
| GGMD-05 | Shadow exit truth: `prepareShadowPositionExit` returns `approved: false` + price 0 for unverified positions; caller keeps position open. OCC parser-based option detection. | `test/shadowExitUnverified.ts` passed. |
| GGMD-06 | Strangle recovery: `checkRollOrphanTimeout` sets TIMEOUT (never FILLED); `normalizeBrokerLegState` + `resolveRollRecoveryFromBrokerState` for broker-state reconciliation. | `test/strangleBrokerStateScenarios.ts` passed. |
| GGMD-07 | Basket durability: `server/inFlightBasketStore.ts` durable journal with crash-safe persistence for in-flight option baskets. | `test/inFlightBasketJournal.ts` passed. |
| GG-RUNTIME-READINESS | Runtime-readiness pass (2026-09-11): documented honest BLOCKED status for all live Alpaca/Paper gates (no `.env` secrets, stale server, no Alpaca API key). Updated `docs/READINESS_CHECKLIST.md` matrix with BLOCKED/CODE_FIXED_UNVERIFIED/VERIFIED_DISABLED per item. | `docs/verification/RUNTIME_READINESS_2026-09-11.md` evidence record; `PROJECT_LEDGER.md` next-action updated. |
| GGMD-14 | Canonical spread gate: `src/utils/quant/spreadGate.ts` (ask-denominator, finite/crossed/missing fail-closed) unified into `strangleLiveDeploy`. | `test/spreadGate.ts` passed; 134/134 suite. |
| GGMD-043-fees | US-only fee engine: `riskGate.calculateTransactionCosts` removed India STT/SEBI/GST/stamp + ₹40 flat; dead `calculateRealizedIndianCosts`/`INDIAN_TAX_STRUCTURE` removed; `walkForwardEngine` text + `historicalMatcher` RELIANCE seed fixed. | `test/optionsAndSizingMath.ts` US-fee assertions; 134/134 suite. |
| GGMD-15 | Acknowledged-trade accounting: session trade count increments only on ACCEPTED entry, not upfront reservation. | tsc/build green; 135/135 suite. |
| GGMD-04 | Honest emergency kill-switch: reports "exit REQUESTED" + per-position confirmed fills, never a false immediate "squared off". | tsc/build green. |
| GGMD-02 | Terminal session revocation: persisted signing-generation rotation + `/api/auth/logout-all` (operator-gated). | `test/terminalAuthentication.ts` 6/6 (revocation assertion added). |
| GGMD-23/046 | Exit-policy replay research: `entryExitReplay.ts` (research-only) + bounded `benchmarkKeepalive.ts`. | `test/entryExitReplay.ts` passed; 135/135 suite. |

## Archive maintenance

- Use stable IDs; never reuse an archived ID.
- Record only outcome and decisive evidence, not raw logs.
- Keep deployment-only uncertainty in `PROJECT_LEDGER.md` or `docs/READINESS_CHECKLIST.md`.
- Never include credentials, account identifiers or private trade data.
