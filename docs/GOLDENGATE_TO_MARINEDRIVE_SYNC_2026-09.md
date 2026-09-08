# GoldenGate -> MarineDrive Sync Backlog (2026-09)

## Purpose

This document is the working migration backlog for bringing proven post-remix GoldenGate improvements into MarineDrive.

GoldenGate is the origin system for India trading and is STRICTLY READ-ONLY. MarineDrive is the derived US system and is the ONLY repository where changes may be made.

The goal is NOT to copy GoldenGate blindly. Every item below must be translated into MarineDrive-native logic using US market structure, Alpaca, OCC option symbols, OPRA/SIP/IEX provenance, America/New_York session time, US fees, US execution semantics and MarineDrive's existing architecture.

## Rules for agents

1. Never modify GoldenGate.
2. Before implementing any GGMD task, inspect MarineDrive first. If the behavior already exists under a different name, verify it and mark the task ALREADY_IMPLEMENTED instead of duplicating it.
3. Do not copy India-specific constants, exchange assumptions, symbols, product types, fees, lot sizes, expiry rules, circuit rules, IST windows or Zerodha status semantics.
4. Preserve MarineDrive's US-only learning population. Never mix Indian/Zerodha evidence with US/Alpaca evidence.
5. Trusted learning data must come only from genuine decision-time context, genuine executable quotes, genuine fills/reconciliation and explicit provenance.
6. Missing, stale, unverifiable or incomplete information must remain null/unknown/unverified. Never invent fallback values merely to keep the UI populated.
7. Strategy, risk and learning changes should be isolated from UI changes where possible so they can be verified independently.
8. Each task must end with lint/typecheck/tests/build and explicit runtime acceptance criteria where runtime proof is required.
9. Use stable task IDs below. Never renumber them.
10. Preferred statuses: PENDING, IN_PROGRESS, FIXED_UNVERIFIED, DONE, ALREADY_IMPLEMENTED, NOT_APPLICABLE, DEFERRED.

---

# CRITICAL CORRECTNESS / EVIDENCE

## GGMD-001 - No fabricated Shadow exit fills

**GoldenGate change:** Shadow exits stopped closing positions at current LTP when a real executable exit quote was unavailable. An unverifiable exit now stays open and retries later rather than manufacturing a fill.

**Why it matters:** Any fabricated exit immediately contaminates P&L, win rate, drawdown, strategy ranking, calibration and learning evidence.

**MarineDrive action:**
- Trace the complete Shadow exit path in MarineDrive from exit trigger -> quote lookup -> execution simulation -> position close -> evidence persistence.
- A Shadow exit may only complete when a fresh executable market price can be justified from trusted Alpaca market data.
- For BUY-to-close, use the appropriate executable ask-side basis; for SELL-to-close, use bid-side basis. Respect MarineDrive's existing execution/slippage model if verified.
- If the quote is stale, crossed, missing the executable side, from INDICATIVE provenance, or otherwise untrusted, return an explicit UNVERIFIED_EXIT / RETRY state and keep the position open.
- Do not replace missing exit price with LTP, midpoint, entry price, expected price or any synthetic fallback.
- Record the deferred-exit reason for diagnostics but do not count it as a completed outcome.

**Acceptance:** tests prove stale/missing/untrusted quotes cannot create completed Shadow outcomes; a later trusted quote can close the same position exactly once.

---

## GGMD-002 - Honest regime engine with explicit UNKNOWN/INSUFFICIENT_DATA

**GoldenGate change:** Removed fake fallback market regimes, fake confidence percentages, Hurst-driven routing assumptions, mislabeled fields and conditions marked `met: true` without measurement. Regime detection became a data-honest snapshot with directional regime, volatility regime, qualitative confidence and freshness.

**Current MarineDrive concern:** `src/utils/regimeRouter.ts` still contains synthetic insufficient-data defaults, hard-coded confidence percentages, Hurst proxy influence, legacy India wording and unmeasured conditions represented as satisfied.

**MarineDrive action:**
- Replace insufficient-data fallbacks with explicit UNKNOWN / INSUFFICIENT_DATA states.
- Separate regime detection from strategy routing.
- Produce at minimum: directionalRegime, volatilityRegime, confidence, dataFreshness, capturedAt, symbol.
- Do not route off Hurst proxy. Hurst may remain research-only if retained.
- Replace hard-coded numeric confidence such as 80/85/88/90/92 with evidence-derived categories or transparent measured confidence.
- Any condition not actually measured must be NOT_MEASURED, never `met: true`.
- Ensure terminology and thresholds are valid for US equities/options.
- Remove any remaining Indian brokerage/market wording from this core regime file.

**Acceptance:** insufficient candles return UNKNOWN without invented indicators; tests cover trend/range/high-vol/compression/unknown and stale-data behavior.

---

## GGMD-003 - Per-symbol regime hysteresis

**GoldenGate change:** Regime hysteresis state was made per-symbol after discovering that shared confirmation state could contaminate one symbol with another.

**MarineDrive action:**
- Store hysteresis/confirmation state keyed by canonical symbol.
- SPY confirmation history must not influence QQQ, AAPL or any other symbol.
- Require bounded confirmations before switching regime if hysteresis remains enabled.
- Provide reset helpers for tests/session reset without deleting historical evidence.

**Acceptance:** interleaved SPY/QQQ tests prove independent regime transitions.

---

## GGMD-004 - Permanent candidate-decision evidence

**GoldenGate change:** Added durable recording for every AutoTrader candidate, not only executed trades. Candidate lifecycle includes selected, risk-rejected, execution-rejected, skipped and filled outcomes with decision context.

**MarineDrive action:**
- Add a candidate evidence schema and permanent persistence path.
- Record each distinct candidate decision produced by AutoTrader scans.
- Recommended fields: candidateId, opportunityId if present, symbol, instrumentExpression, side, strategyVersion, predictionVersion, rankingIndex, regime snapshot, volatility context, session bucket, source/provenance, bucket (Champion/Challenger/Exploration), verdict, rejectionReason, executionAttemptId if any, timestamp.
- Missing fields must be null/omitted deliberately, never fabricated.
- Candidate evidence must be append-oriented and must not be silently overwritten by deterministic IDs.
- Keep manual-only actions outside autonomous candidate statistics.

**Acceptance:** one scan containing executed/rejected/skipped candidates persists all distinct decisions exactly once.

---

## GGMD-005 - Capacity gates execution, not observation

**GoldenGate change:** AutoTrader continues evaluating and recording candidates even when capacity is full. Capacity prevents execution only.

**MarineDrive action:**
- Inspect `useAutoTraderEngine` and any upstream scan short-circuit.
- Do not stop candidate generation/evaluation merely because max positions, risk slots or symbol slots are full.
- Continue recording candidate evidence and mark verdict/reason such as CAPACITY_BLOCKED.
- Execution must remain blocked when capacity says no.

**Acceptance:** with capacity full, candidate count/evidence still grows while new positions remain zero.

---

## GGMD-006 - Preserve all trade/evidence history across resets

**GoldenGate change:** Reset actions were made non-destructive. "Reset Day 1" starts a new session/version instead of erasing evidence.

**MarineDrive action:**
- Audit every reset/clear/new-day endpoint and client action.
- No reset may delete trusted trade outcomes, candidate evidence, order history, learning evidence or EOD history.
- Create a new sessionEpoch/sessionVersion/date scope instead.
- UI reset can clear transient state only.

**Acceptance:** regression test writes historical evidence, performs every supported reset path and proves historical rows remain accessible.

---

## GGMD-007 - Permanent collections exempt from bounded eviction

**GoldenGate change:** Permanent evidence collections were separated from bounded queues/outboxes so retention limits could not silently delete learning history.

**MarineDrive action:**
- Inventory every bounded queue/local cache/outbox.
- Explicitly classify storage as TRANSIENT_WORKING or PERMANENT_EVIDENCE.
- Permanent evidence must never be evicted because of generic record-count limits.
- If browser quota is constrained, the browser may keep a bounded working copy while durable storage remains append-only.

**Acceptance:** tests prove permanent history survives queue trimming/pruning.

---

## GGMD-008 - Tag legacy/synthetic evidence; never rewrite history

**GoldenGate change:** Old/synthetic/legacy records are tagged and excluded from learning rather than deleted or rewritten.

**MarineDrive action:**
- Preserve quarantined India/Zerodha history as legacy only if retained at all.
- Add/verify tags such as legacy, synthetic, marketProfile, broker, feed, calibrationGeneration, exclusionReason.
- Learning gates must reject incompatible generations without mutating source history.

**Acceptance:** legacy records remain queryable but cannot enter trusted US autonomous calibration.

---

## GGMD-009 - Durable Firestore archive + boot hydration

**GoldenGate change:** Completed evidence is durably written to Firestore and hydrated on boot while local SQLite/browser stores remain working copies.

**MarineDrive action:**
- Define one permanent archive contract for completed outcomes, candidate evidence, EOD snapshots and important lifecycle evidence.
- Boot hydration must be idempotent and deduplicated by stable record identity.
- A failure to hydrate permanent storage must be surfaced honestly and must not convert local working data into "permanent verified" status.
- Keep execution independent from observability persistence failures unless a specific safety gate requires otherwise.

**Acceptance:** restart test restores completed evidence without duplication.

---

## GGMD-010 - Preserve EOD revisions, do not overwrite same-day history

**GoldenGate change:** Regenerated EOD summaries became revisions rather than destructive replacements.

**MarineDrive action:**
- Key EOD by US trading date/session plus revision.
- Preserve every regenerated report version.
- Clearly identify latest revision for UI use.
- Use America/New_York trading date and Alpaca calendar, never IST day boundaries.

**Acceptance:** two EOD generations on the same date produce two historical revisions and one explicit latest pointer/state.

---

## GGMD-011 - Discrete order lifecycle evidence

**GoldenGate change:** Persisted order lifecycle as separate events such as submitted, filled, rejected, cancelled and exited instead of only final snapshots.

**MarineDrive action:**
- Create append-only lifecycle events for Alpaca order transitions.
- Preserve Alpaca order ID, client_order_id/executionAttemptId, symbol, requested qty, observed filled qty, status, observed fill price, timestamps, strategy/candidate linkage.
- Never infer fill from submission acceptance.

**Acceptance:** a partial-fill -> fill flow yields separate truthful lifecycle events in order.

---

## GGMD-012 - Evidence provenance stamps and generation compatibility

**GoldenGate change:** Added provenance/version stamping and fail-closed compatibility checks between learning generations.

**MarineDrive action:**
- Standardize provenance fields across outcomes, candidate evidence and learning summaries.
- Include marketProfile, broker, feed, strategyVersion, predictionVersion, schemaVersion, calibrationGeneration, code/build identity where practical.
- Comparisons across incompatible generations must fail closed or explicitly segment the cohorts.

**Acceptance:** tests prove India generation or obsolete incompatible US generation cannot silently merge into current trusted calibration.

---

## GGMD-013 - Persistence regression guard suite

**GoldenGate change:** Added tests specifically locking in no-delete/no-truncate invariants.

**MarineDrive action:**
- Add a focused history-persistence guard suite.
- Assert no destructive reset, truncate or bulk-delete behavior touches permanent evidence.
- Include EOD revisions, outcomes, candidate evidence and order lifecycle.

**Acceptance:** suite fails if future code introduces destructive history reset.

---

## GGMD-014 - Working-store vs permanent-store health status

**GoldenGate change:** Health endpoint differentiates working-store health from permanent-store verification.

**MarineDrive action:**
- Expose separate health for local/working persistence and permanent archive.
- Do not report permanent storage VERIFIED merely because local SQLite/localStorage works.
- Surface queued permanent-write failures and last successful durable write timestamp.

**Acceptance:** simulate permanent-store outage while local writes succeed; health must show degraded/unverified permanent status.

---

## GGMD-015 - Firestore undefined-field normalization

**GoldenGate runtime finding:** Firestore permanent writes failed when optional fields were `undefined`.

**MarineDrive action:**
- Add a serialization boundary for Firestore writes.
- Normalize undefined recursively by explicit omission or null according to schema.
- Do not alter meaningful zero/false/empty-string values.
- Log a bounded schema warning if required fields are missing.

**Acceptance:** nested optional fields containing undefined cannot cause a Firestore write failure.

---

## GGMD-016 - Stable opportunity ID + expression history

**GoldenGate change:** Introduced one stable opportunity identity with multiple possible expressions and append-only expression history.

**MarineDrive action:**
- Represent a market thesis independently from the chosen instrument.
- Example expressions may include long/short stock, long call, long put, defined-risk option structures or other supported instruments.
- Preserve each considered expression with decision-time inputs, chosen/not-chosen status and reason.
- Do not overwrite previous revisions of the same opportunity.

**Acceptance:** one opportunity can retain multiple expressions and later revisions without losing history.

---

## GGMD-017 - Counterfactual evidence must not inherit fake SL/target/outcomes

**GoldenGate change:** Counterfactual expressions no longer inherit absolute stop/target values from unrelated chosen expressions.

**MarineDrive action:**
- Counterfactual records may contain only information genuinely derivable for that expression at decision time.
- If an expression-specific stop/target was never computed, store null.
- Never copy the executed expression's later fill/exit into alternatives.

**Acceptance:** tests prove alternative expressions remain observational and cannot masquerade as executed trades.

---

# EXECUTION / MICROSTRUCTURE SAFETY

## GGMD-018 - Microstructure engine: remove fake defaults

**GoldenGate change:** Removed fake exit assumptions, fake expectancy, fake IV/DTE/lot defaults and converted missing data to UNVERIFIED.

**MarineDrive action:**
- Audit execution/microstructure modules for default IV, DTE, lot, depth, spread, expected exit, expectancy or liquidity values.
- For US options use OCC contract metadata and genuine market snapshots.
- Missing critical input -> UNVERIFIED/INSUFFICIENT_DATA, not a guessed number.
- Actual execution metrics remain null until real observations exist.

**Acceptance:** missing IV/depth/exit inputs never produce fabricated verified metrics.

---

## GGMD-019 - Direction-correct executable depth

**GoldenGate change:** BUY evaluates ask-side executable depth; SELL evaluates bid-side depth.

**MarineDrive action:**
- Verify every sizing/execution eligibility path uses the executable side of the book.
- Crossed/negative/zero spread fails closed.
- If full multi-level depth is unavailable from the active Alpaca/feed tier, represent that limitation honestly and avoid claiming depth verification.

**Acceptance:** BUY cannot pass using bid-only depth and SELL cannot pass using ask-only depth.

---

## GGMD-020 - Option-chain truth pipeline on Alpaca/OCC data

**GoldenGate change:** Option-chain was rebuilt around real contract discovery, real expiries, structured IV/Greeks failures, quote status and coverage-aware analytics.

**MarineDrive action:**
- Reuse MarineDrive's OCC parser and Alpaca option contract endpoints; do not build a second contract parser.
- Remove any execution/research reliance on display spot fallbacks such as fixed SPY/QQQ/DIA/IWM prices.
- Expiry list must come from real contracts/calendar data.
- No guessed OCC symbols.
- IV returns structured result states. Greeks unavailable when required inputs are unavailable.
- Quote output should include available bid/ask, timestamps, source/feed provenance, OI/volume/depth where genuinely provided.
- PCR/max-pain or similar aggregate analytics require declared coverage; insufficient coverage returns unavailable/partial, not a number pretending to be complete.

**Acceptance:** missing chain data renders UNAVAILABLE without fallback pricing or guessed contracts.

---

## GGMD-021 - Strangle basket structural action lock

**GoldenGate change:** Later strangle lifecycle uses basket-level action state: IDLE, ROLL_IN_FLIGHT, EXIT_IN_FLIGHT, RECOVERY_REQUIRED. Only one structural action may run at a time; EXIT overrides ROLL; recovery blocks further actions.

**MarineDrive action:**
- Compare current `strangleBasketState`, `strangleRollExit`, station and hooks against this later model.
- Add one canonical action lock owned by basket lifecycle state.
- Prevent simultaneous deploy/roll/exit/recovery commands from racing.
- Any unresolved partial action leaves RECOVERY_REQUIRED.

**Acceptance:** concurrent roll + exit requests cannot dispatch conflicting broker actions.

---

## GGMD-022 - Cancel-before-flatten orphan recovery

**GoldenGate change:** Replaced blind timeout unwind with cancel -> probe -> reconcile -> flatten only when broker status proves it is safe/required.

**MarineDrive action:**
- On sibling timeout/reject ambiguity, first request cancel when valid.
- Probe Alpaca order state after cancellation request.
- If sibling actually filled, adopt/reconcile the live pair rather than flattening the other leg blindly.
- Flatten only confirmed orphan exposure and exact confirmed quantity.
- Unknown/ambiguous state -> RECOVERY_REQUIRED / operator escalation, never guess.

**Acceptance:** tests cover sibling filled, cancelled, rejected, partially filled and unknown status.

---

## GGMD-023 - Dynamic bounded orphan timeout

**GoldenGate change:** Fixed timeout evolved into bounded RTT-aware timeout.

**MarineDrive action:**
- Measure/use recent Alpaca order-status round-trip latency if available.
- Choose bounded timeout appropriate for Alpaca rather than copying GoldenGate milliseconds.
- Never wait indefinitely.
- Timeout expiry itself is not proof of cancellation or rejection.

**Acceptance:** timeout adapts within safe min/max and never directly fabricates broker state.

---

## GGMD-024 - Sequential roll with genuine old-leg close

**GoldenGate change:** Roll closes old leg first, reconciles genuine close, then opens replacement. Realized P&L uses old-leg close fill, never replacement entry.

**MarineDrive action:**
- Roll plan must be close-existing -> reconcile -> open-replacement.
- Replacement open must not dispatch before the close condition required by policy is satisfied.
- Realized P&L for removed leg comes from genuine close fill.
- Replacement entry is separate evidence.

**Acceptance:** replacement entry price can never populate old-leg exit price.

---

## GGMD-025 - Failed replacement open -> recovery, not successful roll

**GoldenGate change:** If old leg closed but replacement open fails, structure is returned as RECOVERY with old leg truly closed and failed replacement explicit.

**MarineDrive action:**
- Do not roll back history or pretend original structure remains intact.
- Persist exact post-failure exposure and required recovery state.
- Block further automated structure actions until reconciled.

**Acceptance:** tests prove failed replacement cannot produce ACTIVE/ROLLED_SUCCESS state.

---

## GGMD-026 - Partial exit cannot clean-complete

**GoldenGate change:** Basket is not CLOSED while unresolved quantity remains.

**MarineDrive action:**
- Track per-leg requested, filled and remaining quantities.
- CLOSED requires broker-confirmed flat exposure according to the lifecycle contract.
- Partial exit -> EXIT_RECOVERY/RECOVERY_REQUIRED.

**Acceptance:** partial fill never generates terminal clean-completed evidence.

---

## GGMD-027 - Risk-divergence trajectory for multi-leg structures

**GoldenGate change:** Records transition-only active risk-divergence path based on real lifecycle metrics and engine triggers.

**MarineDrive action:**
- Record meaningful risk state transitions for managed multi-leg structures: delta imbalance, gamma pressure, spread/liquidity deterioration, exit/roll trigger states where supported.
- Keep bounded working retention if needed, but preserve terminal structure outcome evidence durably.
- Observation must never itself trigger an unapproved new strategy.

**Acceptance:** duplicate unchanged observations do not spam history; real state transitions remain traceable.

---

# LEARNING / DECISION CONTEXT

## GGMD-028 - Freeze complete decision-time snapshot at entry

**GoldenGate change:** Entry evidence carries MTF context, regime, spot, volatility/risk basis and version stamps captured at decision time.

**MarineDrive action:**
- Define one immutable decisionTimeSnapshot attached to candidate/execution/outcome identity.
- Capture US session bucket, symbol, market regime, volatility context, MTF alignment when genuinely computed, ATR/risk basis, strategyVersion, predictionVersion, quote/feed provenance, capturedAt.
- Later outcome processing must not replace these fields with current market values.

**Acceptance:** after market state changes, outcome still references original entry snapshot unchanged.

---

## GGMD-029 - Manual vs autonomous learning isolation

**GoldenGate change:** Trade origin is explicit and autonomous calibration includes only eligible autonomous evidence.

**MarineDrive action:**
- Standardize origin values (AUTO, MANUAL, SHADOW, HISTORICAL, BACKTEST etc. as appropriate).
- Autonomous performance/calibration must not mix manual decisions unless a report explicitly requests mixed-origin statistics.
- Candidate evidence should separately identify auto candidates even when not executed.

**Acceptance:** adding a manual winning trade cannot improve autonomous win rate/calibration.

---

## GGMD-030 - Learning funnel and verified-only sample accounting

**GoldenGate change:** Transparent funnel from observed candidates to verified eligible evidence with explicit exclusion reasons.

**MarineDrive action:**
- Provide counts for observed -> selected -> risk rejected -> execution rejected -> filled -> verified completed -> learning eligible.
- Show reason counts for stale/fallback quote, missing executable side/depth, off-session if excluded, unknown regime if required, manual origin, incomplete proof, incompatible provenance etc.
- Monitoring must be read-only and never alter trading decisions.

**Acceptance:** funnel totals reconcile mathematically and zero verified data returns explicit empty state.

---

## GGMD-031 - EOD evidence automation and verified-only export

**GoldenGate change:** Canonical EOD report, trusted-auto count, exclusion reasons, export and status badge.

**MarineDrive action:**
- Generate canonical EOD after US regular-session close using Alpaca calendar/ET date.
- Include verified autonomous outcomes and explicit exclusion counts.
- Preserve revisions per GGMD-010.
- Support verified-only JSON/CSV export if existing UI architecture permits.

**Acceptance:** holiday/early-close/calendar behavior does not rely on fixed IST or India close times.

---

# STATE / OPERATOR / RELIABILITY

## GGMD-032 - Refresh-safe positions/orders persistence

**GoldenGate change:** Correct user scope, shorter persistence debounce and unload flush fixed positions/orders disappearing on refresh.

**MarineDrive action:**
- Inspect current hydration and persistence path before changing anything.
- Ensure latest positions/orders/structure state are flushed or server-authoritative state is reconciled before UI claims continuity.
- Prefer broker reconciliation over trusting stale browser state.
- Avoid duplicate position/order creation on rehydrate.

**Acceptance:** refresh during an active Shadow session preserves/reconciles state exactly once.

---

## GGMD-033 - Safe persistence of AutoTrader enabled state

**GoldenGate change:** AutoTrader enabled flag survives refresh.

**MarineDrive action:**
- Consider SHADOW and LIVE separately.
- SHADOW auto state may be restored if startup reconciliation and safety gates pass.
- LIVE autonomous execution must not resume solely because localStorage says enabled. Require broker connection, account gate, emergency latch state, reconciliation/readiness and any explicit live-arming policy.

**Acceptance:** browser refresh cannot silently reactivate unsafe LIVE execution.

---

## GGMD-034 - Bounded client/server operational alerts

**GoldenGate change:** Added bounded alert bridge for disconnect and reconciliation mismatch.

**MarineDrive action:**
- Add/verify non-blocking alerts for Alpaca stream disconnect/degraded state, feed entitlement loss, reconciliation mismatch, pending orphan recovery and critical persistence degradation where appropriate.
- Rate-limit and deduplicate alerts.
- Alert failure must never crash trading engine.

**Acceptance:** repeated identical disconnect events do not cause alert storms.

---

## GGMD-035 - Authorized-operator auth hardening parity

**GoldenGate change:** Google-only entry, Firebase ID token support, strict roles, loopback-only dev quick-login, global server-side session revocation, sanitized failures.

**MarineDrive action:**
- Compare existing MarineDrive operatorAuth/terminal auth with GoldenGate's later hardened behavior.
- Do not replace working auth wholesale.
- Ensure supported Firebase/Google token types are verified correctly.
- Any dev quick-login must be loopback-only and impossible on public domains.
- Sensitive global revocation/kill actions require authenticated permitted role.
- Do not expose env variable names, secrets or internal config in HTTP error responses.

**Acceptance:** remote forged quick-login and non-admin global revocation fail closed.

---

## GGMD-036 - Client crash flight recorder

**GoldenGate change:** Pre-mount client crashes are beaconed to a bounded server-side crash log.

**MarineDrive action:**
- Add a bounded diagnostic endpoint/file or existing equivalent.
- Record sanitized timestamp, build identity, stage, message, source/line when available.
- Never store auth tokens, broker secrets, account IDs or trade payloads.
- Failure to record diagnostics must not affect boot.

**Acceptance:** simulated pre-mount error becomes a bounded sanitized diagnostic record.

---

## GGMD-037 - Bootstrap stage machine and cold-start watchdog

**GoldenGate change:** Replaced simplistic startup timeout with staged boot awareness: html-loaded -> main-executing -> react-mounted, longer cloud timeout and distinct bundle-load failure.

**MarineDrive action:**
- Add/verify pre-mount boot stages.
- Watchdog should fire only if bundle execution never starts, not merely because React/app initialization is slow.
- Cancel watchdog immediately when main entry executes.

**Acceptance:** intentionally slow app initialization after main entry cannot produce false fatal bootstrap overlay.

---

## GGMD-038 - White-screen crash armor and compatibility-safe browser APIs

**GoldenGate change:** Added pre-mount fatal UI, safe matchMedia listener fallback and initial branded loading surface.

**MarineDrive action:**
- Guard browser APIs that differ across WebViews/older engines.
- `matchMedia.addEventListener` must fall back safely when unsupported.
- Before React mounts, user should see a minimal loading/error surface rather than blank white page.
- Filter benign resource/HMR noise so it cannot permanently block the app.

**Acceptance:** mocked legacy matchMedia cannot crash startup.

---

## GGMD-039 - Stale bundle self-healing and cache policy

**GoldenGate change:** Missing old hashed asset after deploy triggers one guarded cache-busting recovery; index is no-store/no-cache while hashed assets are immutable.

**MarineDrive action:**
- Configure correct cache headers for HTML vs versioned assets.
- Missing asset must return a real 404, not HTML masquerading as JS.
- One guarded recovery attempt per session is allowed; no infinite reload loop.

**Acceptance:** stale hashed bundle simulation performs at most one self-heal attempt then surfaces a clear error.

---

## GGMD-040 - Prevent diagnostics/rate limits from self-DOS during startup

**GoldenGate change:** Observability/research rate limits were adjusted after client initialization/reload loops caused false 429 lockouts.

**MarineDrive action:**
- Inspect all startup API calls and rate limiters.
- Ensure healthy application initialization cannot exceed its own limits.
- Keep abuse protection; use realistic limits/burst allowances and request deduplication.
- Diagnostic 429s must not become full-screen application failures.

**Acceptance:** repeated normal startup/reload sequence remains under effective rate policy without disabling rate limiting entirely.

---

**GoldenGate change:** Production runtime serving, dist validation, build dependencies, Node compatibility and artifact output were hardened after deployment failures.

**MarineDrive action:**
- Verify `npm ci`, typecheck/test/build and production start from a clean checkout.
- Ensure build tools required in production builders are actually installed in that environment.
- Server must serve compiled `dist/` in production and fail clearly if missing.
- Avoid obsolete/duplicate build outputs unless deployment tooling genuinely requires them.
- Verify Node engine matches builder runtime.

**Acceptance:** clean production build produces non-empty artifact and production server returns HTML/assets successfully.

---

# CLASSIFY / DO NOT BLINDLY PORT

## GGMD-042 - Futures Shadow exploration classification

**GoldenGate change:** Added index-futures Shadow exploration as a separate cohort.

**MarineDrive decision:** DO NOT PORT automatically.

MarineDrive currently targets US equities/options through Alpaca. US futures require a broker/data/execution architecture that genuinely supports futures. Do not simulate futures by renaming NIFTY futures or by reusing equity endpoints.

**Status recommendation:** NOT_APPLICABLE or DEFERRED until a supported futures stack is explicitly chosen.

---

## GGMD-043 - India-specific rules quarantine

Do NOT copy the following from GoldenGate into MarineDrive without a fresh US design:
- NIFTY/BANKNIFTY/FINNIFTY/SENSEX/MIDCPNIFTY/BANKEX whitelists
- NSE/BSE/NFO/BFO exchange assumptions
- Zerodha order/session semantics
- NRML/MIS product logic
- Indian lot sizes
- Indian statutory fees/taxes
- fixed Thursday-era expiry assumptions
- IST session windows and India opening-burst times
- Indian circuit-limit assumptions
- Indian market holidays
- broker credential flows specific to Kite
- India-specific spread percentages if not revalidated for US products

For US equivalents use OCC contract truth, Alpaca account/order semantics, OPRA/SIP/IEX provenance, America/New_York calendar/session data and US regulatory/fee models.

---

# CURRENT MARINEDRIVE BACKLOG HYGIENE

## GGMD-044 - Reconcile PROJECT_LEDGER with actual repo state

**Finding:** MarineDrive's compact PROJECT_LEDGER has stale statuses relative to later commits. For example OCC support and other migration items were subsequently implemented even though older ledger text still describes them as NOT_STARTED or NEXT.

**MarineDrive action:**
- Do not use PROJECT_LEDGER as the source for this migration until reconciled against git history/current code.
- Keep this document as the detailed GoldenGate sync backlog.
- After each GGMD task is verified, update this document status and optionally keep only the single active task/pointer in PROJECT_LEDGER.
- Never erase historical commit evidence merely to make the ledger look clean.

---

# IMPLEMENTATION ORDER

No user-defined priority is imposed, but the recommended safest order is:

1. GGMD-001 Shadow exit truth
2. GGMD-002 honest regime engine
3. GGMD-003 per-symbol hysteresis
4. GGMD-018/019 microstructure truth
5. GGMD-020 option-chain truth
6. GGMD-021 through GGMD-026 multi-leg action/recovery correctness
7. GGMD-004/005 candidate evidence + capacity observation
8. GGMD-006 through GGMD-015 persistence durability
9. GGMD-016/017 opportunity/counterfactual integrity
10. GGMD-028 through GGMD-031 learning context/funnel/EOD
11. GGMD-032/033 refresh and autotrader state safety
12. GGMD-034/035 operator/alert hardening
13. GGMD-036 through GGMD-041 startup/deployment reliability
14. GGMD-044 ledger reconciliation
15. GGMD-042/043 remain classification/quarantine items unless scope changes

This order is advisory. Before each task, inspect MarineDrive and skip or merge work that is already correctly implemented.

---

# DEFINITION OF DONE FOR EACH TASK

A GGMD task is DONE only when all applicable conditions are met:

- current MarineDrive implementation inspected first
- no duplicate subsystem created unnecessarily
- US/Alpaca adaptation complete
- no India/Zerodha constants leak into active US logic
- no fabricated market data/fills/metrics introduced
- lint/typecheck pass
- relevant focused tests pass
- full test suite passes unless a known unrelated blocker is explicitly documented
- build passes
- task status and evidence updated in this document

`FIXED_UNVERIFIED` must be used when code/tests pass but runtime market/deployment proof is still pending.

---

# SOURCE BASELINE

GoldenGate reference reviewed through the 2026-09-08 v4.1 Pro baseline and the post-remix GoldenGate commit sequence through persistence, candidate evidence, opportunity-expression history, regime corrections, execution-safety hardening, authentication, bootstrap reliability and deployment fixes.

MarineDrive reference reviewed through its latest known commit at the time this document was created, including Alpaca migration, US symbol/time/fee conversion, WebSocket/feed entitlement work, OCC option contracts, the earlier GoldenGate parity modules, security/execution sync backlog and build-state snapshot work.

GoldenGate remains read-only. All implementation work belongs in MarineDrive only.
