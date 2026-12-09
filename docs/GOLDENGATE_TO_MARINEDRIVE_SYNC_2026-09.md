# GoldenGate -> MarineDrive Sync Backlog (2026-09)

> **STATUS NOTE (2026-09-17):** The "RECONCILIATION REVIEW — 2026-09-16" adoption table below is a dated snapshot at MD HEAD `007fb1f`; most PARTIAL/MISSING rows have since been implemented. Current status authority is **`PROJECT_LEDGER.md`** (see the 2026-09-17 fixed-unverified list) and `docs/COMPLETED_LEDGER.md`. The 2026-09-17 delta sections at the bottom track the latest ports.

## Purpose

This document is the working migration backlog for bringing proven post-remix GoldenGate improvements into MarineDrive.

GoldenGate is the origin system for India trading and is STRICTLY READ-ONLY. MarineDrive is the derived US system and is the ONLY repository where changes may be made.

The goal is NOT to copy GoldenGate blindly. Every item below must be translated into MarineDrive-native logic using US market structure, Alpaca, OCC option symbols, OPRA/SIP/IEX provenance, America/New_York session time, US fees, US execution semantics and MarineDrive's existing architecture.

## Rules for contributors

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

# RECONCILIATION REVIEW — 2026-09-16

## Revisions, scope and method

- **Revisions rechecked on 2026-09-16 (match the phase brief):** GoldenGate HEAD `2d69da9`; MarineDrive HEAD `007fb1f`.
- **Baseline:** inferred remix baseline is GG commit `003fb7c` (1 Sep; 313/341 imported files matched by content). Not a proven fork point; the histories share no ancestor. Every verdict below was derived from **current MarineDrive source and call sites at `007fb1f`** by targeted reads and clustering, not from commit prose or the earlier (Sep-08) reviews.
- **Scope (smallest useful phase):** reconcile all 44 existing GGMD-001..044 tasks plus the newest GoldenGate additions listed in the phase brief (account/operator/trading-profile isolation, broker-session middleware, account fan-out, forward-evidence/probability research, forward-evidence panels, runtime-verification evidence infrastructure). Documentation and planning only: **no code, commits or pushes; no trading or runtime actions were taken.**
- **Method:** four clustered cross-reads of current MD source plus direct spot verification of the highest-risk findings (operator auth, Alpaca order admission, Shadow exit truth, strangle roll, capacity gating, reset endpoints, regime router, ET/IST and INR residue). **No tests were executed and no runtime proof is claimed here**; acceptances that depend on a live Alpaca/market/deployment run remain `FIXED_UNVERIFIED` until proven.

## Adoption classification

| Task | Status | One-line basis (MarineDrive at 007fb1f) |
|---|---|---|
| GGMD-001 | ALREADY_IMPLEMENTED | Unverifiable Shadow exit returns `approved:false` + `[EXECUTION_DEFERRED]`, position kept open (`shadowExecutionPreparation.ts:142-169`; `usePositionManager.ts:405-421`); `ALPACA_LIVE` gates intact (`shadowEvidence.ts:24,49,95`). |
| GGMD-002 | PARTIAL | `INSUFFICIENT_DATA` fail-close exists (`regimeRouter.ts:44-56,227-242`); research-UI reachable only. Gaps: hard-coded confidences 80/85/88/90/92, Hurst-proxy still scores/routes, non-canonical regime enum, India wording. |
| GGMD-003 | MISSING | `regimeRouter.ts` is a pure function; no hysteresis/confirmation state exists, so nothing to key per symbol. |
| GGMD-004 | PARTIAL | Rejected signals + candidate selection sets persist (`opportunityReplay.ts:340,:399`; Firestore `firestoreDurableStore.ts:466-468`); executed candidates carry `decisionId` (`usePositionManager.ts:211`, `server/tradeEvidenceStore.ts:44,:764`). No append-only per-candidate verdict ledger. |
| GGMD-005 | MISSING | Capacity full short-circuits the whole scan cycle (`useAutoTraderEngine.ts:212-215,:363`); evaluation stops instead of continuing with `CAPACITY_BLOCKED`. |
| GGMD-006 | PARTIAL | Destructive resets exist server-side: `/api/trade-evidence/reset`→`clearOutcomesDb` (`tradeEvidenceRoutes.ts:130-137`), `/api/server/reset-day-one`→risk reset + `clearOutcomesDb` (`:180-194`); client `clearStoredEmpiricalOutcomes` wipes local+server (`probabilityCalibrator.ts:273-294`). No UI caller, but no session/epoch versioning either. |
| GGMD-007 | ALREADY_IMPLEMENTED | `durableBounds.ts:12-43` trims only the retry outbox and caps hydration reads; `safeStorage.ts:39-53` exempts empirical outcomes/journal. Permanent evidence not evicted. |
| GGMD-008 | ALREADY_IMPLEMENTED | `ZERODHA_KITE_LIVE`/`ZERODHA_KITE`/`ESTIMATED_TICK` rows rejected at ingestion (`server/quantMemorySnapshot.ts:166`); server re-verify requires `ALPACA_LIVE` (`tradeEvidenceStore.ts:726-729`). Residual tag breadth folded into GGMD-012. |
| GGMD-009 | ALREADY_IMPLEMENTED | Durable Firestore archive + boot hydration wired (`firestoreDurableStore.ts`; `App.tsx:26`), idempotent by outcome id via `INSERT OR REPLACE` (`tradeEvidenceStore.ts:711-712,:999-1014`), paginated (`firestoreDurableStore.ts:294-314`). Candidate/EOD/lifecycle archive arrives with GGMD-004/010/011. |
| GGMD-010 | PARTIAL | EOD archive is one file per date (`eod_archive_{date}.json`, `tradeEvidenceStore.ts:938-985`); digest overwrites fixed `docs/EOD_LEARNING_DIGEST.md` + `data/eod_learning_digest.json` (`eodLearningDigest.ts:440-444`). No date+revision or latest pointer. |
| GGMD-011 | MISSING | `alpacaOrderApi.ts` is a poll/status wrapper with no persistence; exits write one final `EXITED` snapshot (`alpacaExitExecution.ts:73-106`; `usePositionManager.ts:442-475`); DDL has no lifecycle-event columns (`tradeEvidenceStore.ts:133-218`). |
| GGMD-012 | PARTIAL | Provenance stamped (`outcomeProvenance.ts:67`, `quantMemory.ts:453`); registry exists (`learningProvenance.ts:43-58`). `validateProvenance`/`generationsCompatible` (`:138,:162`) have **no production call sites** (tests only) and are absent from `learningEligibility`/`isTrustedLearningOutcome`. |
| GGMD-013 | MISSING | `test/preLiveHardening.ts` checks the reset routes, but no history-persistence guard suite (no-delete/no-truncate) exists. |
| GGMD-014 | PARTIAL | Working-store outbox health exists (`firestoreDurableStore.ts:127-149`, `DataFilesLogbook.tsx:42`); `/api/observability/health` is telemetry-only (`observabilityRoutes.ts:6-15`). No permanent-store health / queued-write-failure surface. |
| GGMD-015 | MISSING | Firestore writes serialize raw `data` straight into `setDoc` (`firestoreDurableStore.ts:199,:257`); no recursive undefined normalization. |
| GGMD-016 | PARTIAL | `instrumentExpressionEngine.ts:242-360` is a stateless one-shot selector; `opportunityReplay.ts:193-216` registers a stable id but with merge/overwrite semantics. No opportunity identity + append-only expression history. |
| GGMD-017 | ALREADY_IMPLEMENTED | `counterfactualExitBenchmarks.ts:44-50,:119-133` derives from entry + initial-stop + ATR basis, not executed fill/SL/target; `profitGivebackLearning.ts`, `targetReachability.ts` research-only. Wiring optional (via GGMD-016). |
| GGMD-018 | PARTIAL | Execution gate honest (direction-correct ask/bid, `executionModel.ts:300-323`; fail-closed `executionEligibility.ts:50-78`; `depthFill.ts` full-or-null). Analytics still guess: `dte=3,iv=0.15,RFR=0.065` and fabricated `exitP=actualFill*1.05`, `lotSize=50` (`microstructureExecutionEngine.ts:36-39,:133-144`); default greeks + `price=100` (`optionEngine.ts:264,271-274`); `portfolioRiskGovernor.ts:128,:160-166` defaults equity 100k / price 100; NIFTY spot 24800 default (`optionEngine.ts:437,:492`). |
| GGMD-019 | ALREADY_IMPLEMENTED | BUY→bestAsk/ask-depth, SELL→bestBid/bid-depth, fails closed without two-sided depth (`executionModel.ts:300-315,:323`; `executionEligibility.ts:43,66-67,80`). |
| GGMD-020 | PARTIAL | OCC-real chain (`occOptionParser.ts:22-79,:103-139`; `OptionChainView.tsx:74-126`), IV/greeks gated on `ALPACA_LIVE` (`alpacaChainMatrix.ts:79-97`). Gaps: NIFTY/24500 defaults in `optionAnalyticsRoutes.ts:11-13` (registered `server.ts:16`); NIFTY/BANKNIFTY + IST in `server/optionEngine.ts:22-26,:206`; IST `+330` ORB windows in `keyMarketLevels.ts:30,:64,:70` consumed by `signalScanner.ts:255,:480`; PCR/max-pain limited to the visible ATM window (`alpacaChainMatrix.ts:135-152`). |
| GGMD-021 | MISSING | No basket action lock (`IDLE/ROLL_IN_FLIGHT/EXIT_IN_FLIGHT/RECOVERY_REQUIRED`). `strangleBasketState.ts` chains `PREFLIGHT…`, but the strangle barrel is imported by nothing in production (tests only); only `exitsInFlight` dedupe is wired (`usePositionManager.ts:493,:523`). |
| GGMD-022 | PARTIAL | Canonical probe logic exists (`strangleRollExit.ts:141-153`; `brokerOrderTimeoutRecovery.ts:31-88`) but is **unwired** (tests only); `RollingStrangleStation.tsx:150-156` "Resolve Orphan" is cosmetic (sets `status:'IDLE'`, no broker probe). |
| GGMD-023 | PARTIAL | Fixed 3 s bound with `ORPHAN_RECOVERY`, and *no* timeout→FILLED path (`strangleRollExit.ts:24,:90-112`), but not RTT-aware and not wired to the station. |
| GGMD-024 | MISSING | `strangleRollExit.ts` builds only `BUY_TO_CLOSE` close legs (`:48,:58`), phases `ROLLING_CALL→ROLLING_PUT→COMPLETE` (`:68,:81,:84`); a replacement `SELL_TO_OPEN` leg (`:7` type allows it) is **never issued**, and nothing gates a replacement open on a genuine close fill. |
| GGMD-025 | DEFERRED | No live replacement-open path exists yet, so failure-path states cannot occur. Revisit with GGMD-024, then require failed-replacement→`RECOVERY`, never ACTIVE/ROLLED_SUCCESS. |
| GGMD-026 | PARTIAL | Live exit reduces quantity on partial fill (`alpacaExitExecution.ts:113-118`) but does not escalate to `RECOVERY_REQUIRED`; per-leg requested/filled/remaining tracking absent; `dualOrderHandler.ts:56-76,:127-148` is Zerodha-worded and test-only. |
| GGMD-027 | DEFERRED | Depends on strangle adoption (GGMD-021/024). When wired, persist transition-only risk-divergence trajectory with bounded dedupe. GG `strategyDeteriorationDetector` belongs to GGMD-045 research. |
| GGMD-028 | PARTIAL | `decisionId` + provenance captured at entry (`usePositionManager.ts:211`; `outcomeProvenance.ts:67`; `tradeEvidenceStore.ts:44,:764`). Complete immutable decision-time snapshot (US session bucket, MTF, regime, version stamps) and freeze-on-later-processing not yet proven in one place. |
| GGMD-029 | ALREADY_IMPLEMENTED | Origin separation is explicit (`shadowSampleProgress.ts` per-reason trusted/AUTO partition; `shadowSampleRoutes.ts:13`); manual Shadow learning preserved with provenance, autonomous reporting separate. |
| GGMD-030 | PARTIAL | Funnel invariants exist (`coverageFunnelMetrics.ts:73-79,:133-136`) but `FunnelCandidate` carries only booleans (no per-candidate exclusion reasons) and funnel builder has no production call site; `shadowSampleProgress` provides real per-reason counts. |
| GGMD-031 | PARTIAL | EOD automation wired (`App.tsx:175`; `useAutomaticEodSnapshot.ts:40-69`) but **IST-triggered** (`Asia/Kolkata`, Sat/Sun excl., 15:30) at `:6-22`; must be ET regular-session close via Alpaca calendar. Digest overwrites fixed files (GGMD-010). |
| GGMD-032 | PARTIAL | localStorage flush on change + single-flight broker merge preserves LIVE/SHADOW (`App.tsx:222-228`; `useAlpacaHttpSync.ts:429,:445-455`) but update merge has no idempotency/dedup key. Single-user keys are fine for this app. |
| GGMD-033 | ALREADY_IMPLEMENTED | Live resume cannot be armed by storage alone: `isAutoTrading` unpersisted/false (`App.tsx:154`); engine gates on latch + Web-Lock ownership + reconciliation + `ALPACA_LIVE` (`autoTraderOwnership.ts:12`; `useAutoTraderEngine.ts:121-128,:144-153`); server admission authoritative (`alpacaRoutes.ts:405-430`). |
| GGMD-034 | PARTIAL | `clientAlertBridge.ts` is bounded/deduped/non-blocking but has **zero production callers**; live app alerts flow through unbounded `addToast` + bounded `reportWorker`. |
| GGMD-035 | PARTIAL | Terminal auth solid (HMAC sessions, `terminalAuth.ts:48-60`; token verification in `server/utils/googleIdToken.ts`). (a) **FIXED_UNVERIFIED 2026-09-16**: `requireOperatorAuth` now verifies the ID token through `verifyGoogleIdToken` (signature/expiry/verified-email/audience) and fails closed (503) on verifier error; `createRequireOperatorAuth` factory + `test/operatorAuthSignature.ts` (6/6). Live Google round-trip for kill-switch sign-off still pending. (b) square-off completes on **order submission**, manifest deleted + SUCCESS toast at `pendingSquareOffDispatch.ts:83-89`, no broker-confirmed exit; latch is localStorage-only (`emergencyLatch.ts:5-58`); (c) 503 discloses env-var *names* (`terminalAuth.ts:61-64`). |
| GGMD-036 | MISSING | Window error capture is installed only post-mount (`App.tsx:360`; `regressionLogger.ts:59-95`); no pre-mount crash beacon despite `server/regressionErrorStore.ts` existing. |
| GGMD-037 | MISSING | `main.tsx` (27 lines) has no staged boot diagnostics (html-loaded→main-executing→react-mounted) and no cold-start watchdog. |
| GGMD-038 | MISSING | ErrorBoundary is post-mount only (`ErrorBoundary.tsx:75-152`); matchMedia has only a `typeof window` guard, no `addEventListener` fallback (`TerminalHeader.tsx:29,:33-37`); no pre-mount loading/fatal surface. |
| GGMD-039 | MISSING | No cache policy: `server.ts:168-173` plain `express.static` + `sendFile`; ErrorBoundary reload buttons have no loop guard (`ErrorBoundary.tsx:36,:46,:66`). |
| GGMD-040 | PARTIAL | Only two endpoints rate-limited (regime-matrix 30/min `regimeMatrixRoutes.ts:7`; observability 10/min `observabilityRoutes.ts:6`); quote/snapshot/order unbounded apart from symbol cap (`alpacaRoutes.ts:390`). No startup self-DOS budget review. |
| GGMD-041 | PARTIAL | `engines.node>=22`, `build: vite && esbuild → dist/server.cjs`, `start: node dist/server.cjs` (`package.json:6-16,:41-47`). Missing-dist fails implicitly (Express 500); clean `npm ci` + build + prod-start verification is a runtime step still to perform. |
| GGMD-042 | NOT_APPLICABLE | Futures cohort decision unchanged (no supported US futures stack; do not simulate). |
| GGMD-043 | PARTIAL | Quarantine works at ingestion (GGMD-008) but India residue remains live/research-side; see record below (keyMarketLevels +330, optionAnalytics NIFTY defaults, IST date bucketing in `quantMemory`/`sessionExport`/`shadowLifecycleTracker`, NIFTY-IST option engine, worded cost/timing files). |
| GGMD-044 | ALREADY_IMPLEMENTED | `PROJECT_LEDGER.md` is a 70-line pointer doc; `docs/CODE_MAP.md` lists all seven imported modules with refs. |
| GGMD-045 | TODO (NEW) | Composite forward-evidence research stack absent (see record). |
| GGMD-046 | TODO (NEW) | `entryExitReplay` + `benchmarkKeepalive` research absent (see record). |
| GGMD-047 | TODO (NEW) | Forward-evidence panel absent; depends on GGMD-045 (see record). |
| GGMD-048 | NOT_APPLICABLE (NEW) | Account trading profiles/binding are multi-account isolation; MD is single Alpaca account (see record). |
| GGMD-049 | NOT_APPLICABLE (NEW) | Broker-session middleware is multi-account identity fan-out; MD resolves credentials per-request (see record). |
| GGMD-050 | NOT_APPLICABLE (NEW) | Account fan-out lifecycle/routes duplicate single-account MD path (see record). |
| GGMD-051 | MIXED (NEW) | Misc new GG additions classified per item (see record): cross-tab → Web Locks equivalent; opening-burst → N/A/deferred; toast/export/user-scoped minor; client in-flight journal folded into GGMD-021..024. |

## Remaining-work records (non-DONE, non-N/A tasks)

Format per task: (1) GG change & why; (2) GG source; (3) MD now with evidence; (4) exact gap; (5) smallest sequence; (6) US/Alpaca adaptation; (7) dependencies/policy; (8) acceptance / runtime proof.

### GGMD-002 + GGMD-003 — honest regime engine + per-symbol hysteresis
1. GG replaced fake fallback regimes/confidences and removed Hurst-based routing; unmeasured conditions became NOT_MEASURED; hysteresis became per-symbol.
2. GG regime modules (incl. later `marketRegimeClassifier` 6-way, GG-LEARN-REGIME-01, commit `dd409b6`); GG `regimeRouter`/`setupRegimeDiscovery` owners.
3. MD `regimeRouter.ts` fail-closes `INSUFFICIENT_DATA`→`NO_TRADE_CAPITAL_PRESERVATION` (`:44-56,:227-242`; `test/regimeInsufficientData.ts`); reachable only from the research dashboard (`EdgeEngineDashboard.tsx:88,111,128,146`). `normalizeEmpiricalMarketRegime` exists but is unused (`quantMemory.ts:239-260`).
4. Gap: hard-coded confidences `:222,:246,:250,:254,:258,:262` (80/90/85/88/85/92); Hurst proxy part of score/routing (`:74-78,:86,:90`); non-canonical enum (`types.ts:1111-1116`) not normalized; India wording (`:8` STT/brokerage, `:492` INR buffer, `:559-568` HDFCBANK/RELIANCE heavyweights, `:598` IST midday blacklist). No per-symbol state.
5. Sequence: (a) emit canonical BULLISH_TREND/BEARISH_TREND/CHOPPY_SIDEWAYS/HIGH_VOLATILITY/UNKNOWN (normalize at output, keep research-only fields aside); (b) replace numeric confidences with measured/qualitative categories incl. NOT_MEASURED; (c) stop routing off Hurst (research-only field); (d) strip India constants/wording from the file; (e) add a keyed per-symbol hysteresis container with bounded confirmations + reset helper; (f) re-point research dashboard.
6. US: ET session buckets (`etClock.ts`), US ATR/cost basis; remove IST.
7. Depends: none; independent of protected learning files. Policy: research-only today — do not widen reach.
8. Acceptance: keep `regimeInsufficientData`; add trend/range/high-vol/compression/unknown + stale-data tests; interleaved SPY/QQQ hysteresis test; assert canonical enum, no fabricated confidence, no IST/NIFTY string in file. Runtime: dashboard renders new fields.

### GGMD-004 — permanent candidate-decision evidence
1. GG records every AutoTrader candidate (selected / risk-rejected / execution-rejected / skipped) with decision context, not only fills.
2. GG `candidateEvidence.ts` (frozen Shadow evidence controller, commit `1413625`), wired in GG `useAutoTraderEngine`/`usePositionManager`.
3. MD persists rejected signals + selection sets into opportunity replay (`opportunityReplay.ts:340,:399`; Firestore `firestoreDurableStore.ts:466-468`); executed candidates carry `decisionId` (`usePositionManager.ts:211`; `tradeEvidenceStore.ts:44,:764`); `autoTraderDiagnostics.ts:126-141` is one in-memory slot, never persisted.
4. Gap: no append-only per-candidate verdict ledger spanning the full decision funnel, linkable by decisionId, feeding GGMD-030 counts.
5. Sequence: add a candidate-evidence append path beside opportunityReplay (schema: symbol, expression, side, strategyVersion, predictionVersion, rankingIndex, regime snapshot, session bucket, bucket Champion/Challenger/Exploration, verdict, rejectionReason, executionAttemptId, timestampMs); write verified/distinct decisions on scan; keep manual actions out.
6. US: `ALPACA_LIVE` provenance, ET session buckets, canonical regimes (post GGMD-002); never fabricate missing fields.
7. Depends: GGMD-005 (capacity-blocked verdicts) and GGMD-030 (funnel) consume this store. Policy: append-only; no overwrite by deterministic IDs.
8. Acceptance: one scan with executed/rejected/skipped persists each distinct decision exactly once; no UI caller today, so runtime proof is via focused test data + evidence endpoint.

### GGMD-005 — capacity gates execution, not observation
1. GG changed AutoTrader to keep evaluating/recording candidates when capacity is full; capacity blocks execution only.
2. GG `useAutoTraderEngine`/`autoTraderCapacity` evolution (register; GG candidateEvidence ties in).
3. MD: `useAutoTraderEngine.ts:212-215` runs the scan cycle only when `slotsAvailable > 0`; `:363` reports `PAUSED — capacity reached`.
4. Gap: observation stops when full — the exact behavior GG removed.
5. Sequence: split scan/evaluation from execution dispatch; when full, keep evaluating and stamp verdict `CAPACITY_BLOCKED` (writes into GGMD-004 ledger); execution remains hard-blocked by `autoTraderCapacity`/`autoTraderCapacityReport.ts:78-92`.
6. US: keep existing Shadow slot model; no live unwinding of caps.
7. Depends: GGMD-004. Policy: Shadow breadth priority — do not restrict exploration by position count.
8. Acceptance: capacity-full scan still grows candidate evidence while new positions stay zero.

### GGMD-006 + GGMD-013 + GGMD-014 + GGMD-015 — nondestructive persistence, guard suite, health, Firestore serialization
1. GG made resets non-destructive (new session/version), separated permanent from working stores, exposed per-store health, and fixed Firestore writes failing on `undefined` fields.
2. GG reset/versioning + `durableBounds.ts` + permanent-store health + serialization boundary.
3. MD: destructive resets exist but are UI-unreachable (`tradeEvidenceRoutes.ts:130-137,:180-194`; `probabilityCalibrator.ts:273-294`); working-store health exists (`firestoreDurableStore.ts:127-149`); raw `setDoc` at `:199,:257` with no undefined stripping; `test/preLiveHardening.ts:450` already asserts on the reset routes.
4. Gaps: (a) no session/epoch versioning, so the destructive endpoints remain dangerous if a future UI wires them; (b) no no-delete/no-truncate guard suite; (c) no permanent-store health/queued-write-failure surface; (d) no Firestore undefined normalization.
5. Sequence: (a) add sessionEpoch/sessionVersion scope; make reset create a new epoch and never delete outcome/candidate/order/EOD rows; (b) add history-persistence guard tests to `test/preLiveHardening.ts`; (c) extend `getPersistenceHealth` plus `/api/observability/health` with permanent-store status and last durable write timestamp; (d) add a serialization boundary normalizing undefined→omission/null while preserving zero/false/empty-string.
6. US: ET trading-date epoch keys; Alpaca calendar; no IST boundaries.
7. Depends: GGMD-010 (EOD revisions) shares the revision-key concept. Policy: execution never waits on observability persistence.
8. Acceptance: every reset path leaves historical rows accessible; guard suite fails on future truncation; simulated permanent-store outage shows degraded health while local writes succeed; nested `undefined` can no longer fail a Firestore write.

### GGMD-010 + GGMD-031 — EOD revisions + ET-calendar automation
1. GG regenerated EOD summaries are revisions, not destructive replacements, keyed to the trading day.
2. GG eodDigest/revision logic; EOD lifecycle.
3. MD: EOD archive one file per date (`tradeEvidenceStore.ts:938-985`); digest overwrites fixed paths (`eodLearningDigest.ts:440-444`); automation runs but on IST 15:30 Sat/Sun (`useAutomaticEodSnapshot.ts:6-22`), wired at `App.tsx:175`.
4. Gaps: no date+revision keying or latest pointer; trigger uses IST instead of ET regular-session close with Alpaca calendar (holidays/early close).
5. Sequence: key EOD by ET trading date + revision (`etClock.ts`), preserve every revision, mark latest for UI; switch trigger to ET close using Alpaca calendar (holiday-aware); keep server digest revisioned too.
6. US: America/New_York trading date; Alpaca `/v2/calendar`.
7. Depends: GGMD-044 hygiene for ledger pointers. Policy: EOD is reporting; must not gate execution.
8. Acceptance: two generations same date → two revisions + explicit latest pointer; holiday/early-close unit tests with Alpaca calendar fixtures. Runtime: check digest file after a US session close.

### GGMD-011 — discrete order lifecycle evidence
1. GG persisted submitted/filled/rejected/cancelled/exited as separate events, never inferring fill from submission.
2. GG `orderLifecycleEvents.ts` (commit `dbf0148`) → Firestore archive; wired at GG `App.tsx:345`.
3. MD: `alpacaOrderApi.ts:93-136` polls without persistence; exits write a single `EXITED` snapshot (`alpacaExitExecution.ts:73-106`; `usePositionManager.ts:442-475`; `alpacaReconciliation.ts:55-74`); DDL holds final-state columns only (`tradeEvidenceStore.ts:133-218`).
4. Gap: no event stream; a partial-fill→fill flow is invisible historically.
5. Sequence: add an append-only lifecycle collection/table (broker_order_id, client_order_id/executionAttemptId, symbol, requested/observed filled qty, status, observed fill price, timestamps, strategy/candidate linkage); write on poll diffs and order-route responses; never term false.
6. US: Alpaca status vocabulary (`new/partially_filled/filled/canceled/rejected/expired`).
7. Depends: server `tradeEvidenceStore.ts` is the owner; fine to extend DDL. Policy: append-only.
8. Acceptance: unit test partial-fill→fill yields ordered truthful events; no fill inferred from submission. Runtime: live Paper round-trip.

### GGMD-012 — provenance enforcement at the gates
1. GG added fail-closed generation-compatibility so obsolete/foreign cohorts cannot silently merge into trusted calibration.
2. GG learningProvenance/outcomeProvenance wiring inside gates.
3. MD: stamps exist (`outcomeProvenance.ts:67`; `quantMemory.ts:453`; `learningProvenance.ts:43-58`) and ingestion-time quarantine works (`quantMemorySnapshot.ts:166`; `tradeEvidenceStore.ts:726-729`), but `validateProvenance`/`generationsCompatible` (`learningProvenance.ts:138,:162`) are tests-only.
4. Gap: compatibility is not enforced where outcomes are admitted to learning.
5. Sequence: enforce provenance/generation checks at admission/ingestion boundaries (server `tradeEvidenceStore`, `quantMemory` ingestion) so incompatible generations fail closed **without touching protected learning math** (`learningEligibility`, `shadowEvidence`, `probabilityCalibrator` stay untouched).
6. US: stamps use `marketProfile:US`, broker `ALPACA`, feed provenance; keep `ALPACA_LIVE` marker byte-identical.
7. Depends: GGMD-008 tags; policy says never weaken the gate; do not backfill old predictions.
8. Acceptance: tests prove an obsoleted/legacy generation cannot enter trusted calibration; no change to any protected file.

### GGMD-016 + GGMD-017 — opportunity identity + expression history, counterfactual integrity
1. GG introduced one stable opportunity identity with multiple considered expressions and append-only expression history; counterfactuals carry only decision-time-derivable data.
2. GG `opportunityExpressions.ts` (commit `25626a8`) + `registerCounterfactualExpression`; `opportunityReplay` consumers.
3. MD: `instrumentExpressionEngine.ts:242-360` one-shot selector; `opportunityReplay.ts:347` stable `id`/`signalId` but merge semantics; `counterfactualExitBenchmarks.ts:44-50,:119-133` already avoids inheriting fill/SL/target.
4. Gap: no reusable opportunity identity carrying multiple expressions with append-only revision history.
5. Sequence: extend `instrumentExpressionEngine` with opportunityId + expression history log (append-only, each entry chosen/not-chosen + decision-time inputs + reason); register counterfactual expressions; expose read-only to replay/benchmarks.
6. US: expressions limited to supported US instruments (stock, long call/put, defined-risk structures via Alpaca).
7. Depends: do not touch protected `instrumentExpressionResearch.ts`; build a sibling module. Policy: counterfactual records remain observational, never executable claims.
8. Acceptance: one opportunity retains multiple expressions and revisions without export; alternatives cannot masquerade as executed fills.

### GGMD-018 — microstructure honesty in analytics helpers
1. GG removed fake IV/DTE/lot/exit/expectancy defaults from microstructure/research analytics.
2. GG microstructure modules.
3. MD: the **execution gate is honest** (`executionModel.ts:300-323`; `executionEligibility.ts:50-78`; `depthFill.ts:3-10`). Analytics still default-guess: `evaluateSmartContractSelection` (`dte=3, iv=0.15, RFR=0.065`), `recordMicrostructureExecution` (`lotSize=50`, fabricated `exitP=actualFill*1.05`, default `marketRegime`) at `microstructureExecutionEngine.ts:36-39,:71-73,:133-144`; `calculatePortfolioGreeks` default greeks + `price=100` (`optionEngine.ts:264,:271-274`); `portfolioRiskGovernor.ts:128,:160-166` defaults equity 100 k / price 100 on the client-side risk estimate; NIFTY `spotPrice=24800` defaults (`optionEngine.ts:437,:492`).
4. Gap: unmeasured analytics inputs become plausible numbers; the risk-governor price fallback can quantify exposure with an assumed $100.
5. Sequence: return explicit `UNVERIFIED/INSUFFICIENT_DATA` when IV/DTE/lot/depth/spot are missing; null-out unmeasured actuals; drop `exitP=1.05×` fabrication; replace price/equity fallbacks with fail-closed `UNKNOWN` (server admission remains authoritative).
6. US: OCC contract metadata + Alpaca snapshots; USD costs (`usTransactionCosts.ts`).
7. Depends: none on protected files. Policy: never display a guessed metric as measured.
8. Acceptance: missing inputs → explicit UNVERIFIED, no 1.05× fabrications, no 100/24800 defaults in tests; runtime: options feed proof.

### GGMD-020 — option-chain truth down the stack
1. GG rebuilt option chain on real contract discovery, structured failures, coverage-aware analytics.
2. GG chain/contract modules; GG `optionAnalytics`/`keyMarketLevels` equivalents.
3. MD: OCC parser real and strict (`occOptionParser.ts:22-79,:103-139`); chain renders real contracts only (`OptionChainView.tsx:74-126`); IV/greeks gated on `ALPACA_LIVE` (`alpacaChainMatrix.ts:79-97`). Live residues: `optionAnalyticsRoutes.ts:11-13` defaults `underlying:'NIFTY'`, `spotPrice:24500`; `server/optionEngine.ts:22-26,:206` NIFTY/BANKNIFTY/NFO lot 65, "14:00 IST"; `keyMarketLevels.ts:30,:64,:70` `+330` IST ORB windows consumed by `signalScanner.ts:255,:480`. PCR/max-pain computed over the visible ATM window only (`alpacaChainMatrix.ts:135-152`).
4. Gap: chain display is honest but the analytics routes and key-market-levels session math are India-based on a US app, and aggregates claim coverage without declaring the window.
5. Sequence: (a) make `optionAnalyticsRoutes` take the underlying/spot from the requesting symbol or fail closed (US), drop NIFTY defaults; (b) de-India `server/optionEngine` (OCC expiry, US session, `lotSize 100`); (c) rewrite `keyMarketLevels` to ET 09:30 ORB with `etClock`; (d) label PCR/max-pain as ATM-window-limited or widen to full-chain with declared coverage.
6. US: OCC symbols only; Alpaca calendar/session; OPRA/SIP provenance.
7. Depends: GGMD-002/003 regime output if chain analytics consume regimes. Policy: incomplete coverage renders UNAVAILABLE, never a number pretending to be complete.
8. Acceptance: no NIFTY/IST strings on chain path; missing chain data renders UNAVAILABLE. Runtime: live options feed on a real expiry ladder.

### GGMD-021..GGMD-026 (+GGMD-025 DEFERRED) — strangle/multi-leg action safety
1. GG added basket action locks, cancel-before-flatten recovery, RTT-aware timeouts, sequential close-confirm-open rolling, residual-quantity tracking and durable in-flight journals; a timeout never manufactures FILLED.
2. GG `inFlightBasketJournal.ts` (commit `2f5d76f`), `pendingOrderReconciliation.ts`, `orphanUnwindAudit.ts` (commit `10af494`), roll/exit state machines, station wiring.
3. MD: the **canonical helpers are correct but dead** — probe→COMPLETE/UNWIND/ESCALATE (`strangleRollExit.ts:141-153`), no timeout→FILLED (`:90-112`), dedupe (`brokerOrderTimeoutRecovery.ts:31-88`) — all test-only. The wired station bypasses them: legacy `SPY580C`-style symbol building (`RollingStrangleStation.tsx:49-59`), shadow-only deploy (`:243,:251`), cosmetic orphan "resolution" (`:150-156`). Live exits do reduce quantity on partial fills (`alpacaExitExecution.ts:113-118`).
4. Gaps: no basket action lock (GGMD-021); cancel-before-flatten and orphan probe not wired, cosmetic resolve instead (GGMD-022); timeout not RTT-aware (GGMD-023); no replacement leg, no close→reconcile→open (GGMD-024); partial exit not escalated to RECOVERY and no per-leg residual tracking (GGMD-026); failed-replacement path only exists once GGMD-024 lands (GGMD-025).
5. Sequence: (a) adopt one canonical basket state/lock owned by the station/hook; (b) wire probe-before-flatten into Alpaca order handling and remove the cosmetic resolve; (c) measure recent Alpaca order-status RTT and bound within a floor/ceiling; (d) implement close→reconcile→open with replacement `SELL_TO_OPEN` issued only after genuine close fill; (e) add per-leg requested/filled/remaining and escalate partial→`EXIT_RECOVERY`; (f) journal in-flight baskets durably alongside `server/inFlightBasketStore.ts` (currently used only by a verification recipe).
6. US: order/ticket semantics are Alpaca (buys/sells, `close_position`), OCC symbols, no India strangle-spread exceptions, no NSE-style expiry roll windows.
7. Depends: GGMD-011 (order lifecycle events) provides the fill facts roll/exit rely on. Policy: partial/unknown broker state → RECOVERY/operator escalation, never manufactured FILLED.
8. Acceptance: concurrent roll+exit cannot dispatch conflicting Alpaca orders; sibling filled/cancelled/rejected/partial/unknown handling tests; close-fill price can never be replaced by the replacement entry; partial fill never generates terminal clean CLOSED. Runtime: live Paper strangle round-trip.

### GGMD-028 — frozen decision-time snapshot
1. GG froze complete entry-time context (MTF, regime, spot, vol/risk basis, versions) so later outcomes are judged against decision-time knowledge.
2. GG entry snapshot + provenance in outcomes.
3. MD: `decisionId` and provenance stamps exist (`usePositionManager.ts:211`; `outcomeProvenance.ts:67`; `tradeEvidenceStore.ts:44,:764`); entry snapshots are written, but a single immutable snapshot contract with US session bucket + MTF + regime + version stamps is not yet proven end-to-end.
4. Gap: verify/define one `decisionTimeSnapshot` object captured at entry and never overwritten by later market values.
5. Sequence: define the type; attach at entry completion beside `decisionId`; assert downstream outcome processing copies, never mutates.
6. US: canonically `BULLISH_TREND/BEARISH_TREND/CHOPPY_SIDEWAYS/HIGH_VOLATILITY/UNKNOWN`, ET session bucket, `ALPACA_LIVE` quote/feed provenance.
7. Depends: GGMD-002/003 normalized regimes. Policy: prediction-version bumps must never backfill old predictions.
8. Acceptance: after market-state change, the outcome still references the original snapshot byte-for-byte.

### GGMD-030 — verified-only funnel with exclusion reasons
1. GG exposed a transparent observed→selected→risk-rejected→execution-rejected→filled→verified→learning-eligible funnel with reasons.
2. GG funnel/metrics + dashboards.
3. MD: `coverageFunnelMetrics.ts:73-79,:133-136` invariants + `shadowSampleProgress.ts` per-reason trusted/AUTO partitions (served by `shadowSampleRoutes.ts:13`); funnel builder has no production call site and carries only booleans.
4. Gap: no live funnel endpoint with per-candidate exclusion reasons; funnel not reconciled into monitoring.
5. Sequence: extend `coverageFunnelMetrics` to carry reasons from the GGMD-004 ledger (including CAPACITY_BLOCKED and stale/fallback-quote exclusions); expose read-only via an evidence endpoint; leave trading decision paths untouched.
6. US: reason vocabulary covers `INDICATIVE` feed, missing executable side/depth, off-session, unknown regime, manual origin, incomplete proof, incompatible provenance.
7. Depends: GGMD-004 ledger. Policy: monitoring is read-only; zero verified data returns explicit empty state.
8. Acceptance: funnel totals reconcile mathematically; unit tests add/remove a reason without double counting.

### GGMD-032 — refresh-safe positions reconciliation
1. GG corrected scoping/debounce/unload-flush so positions/orders survive refresh.
2. GG userScopedStorage + persistence hooks.
3. MD: single-user keys are acceptable (not multi-user); flush-on-change (`App.tsx:222-228`) + single-flight broker merge preserving SHADOW entries (`useAlpacaHttpSync.ts:429,:445-455`) work, but the update merge has no idempotency key, so duplicate rehydration rows are possible.
4. Gap: dedup/idempotency key on the position-merge path.
5. Sequence: key merged rows by broker position id/`asset_id` + symbol and upsert rather than append on rehydrate.
6. US: Alpaca reconciliation payloads (`alpacaReconciliation.ts`).
7. Depends: none. Policy: prefer broker reconciliation over stale browser state.
8. Acceptance: repeated refresh during an active Shadow session yields each position exactly once.

### GGMD-034 — bounded operational alerts
1. GG added a bounded, deduped, non-blocking alert bridge so disconnect/entitlement/reconcile mismatches cannot storm the UI.
2. GG `clientAlertBridge` + wiring.
3. MD: `clientAlertBridge.ts` is implemented (10/min/kind, 30 s dedupe, try/catch sink) but has **zero production callers**; live alerts use unbounded `addToast`.
4. Gap: wire the bridge for Alpaca stream disconnect/feed-entitlement loss, reconciliation mismatch, pending orphan recovery, critical persistence degradation; keep it out of the trading path.
5. Sequence: emit through `clientAlertBridge` from `alpacaStreamManager.ts`, `reconciliationHealth.ts`, strangle recovery, and persistence health; bump `automationHealth.reportWorker` where bounded snapshots already exist.
6. US: alert kinds map to Alpaca transport (`alpacaStreamManager`), feed entitlements, `/v2/clock` staleness.
7. Depends: GGMD-014 (health), GGMD-022 (orphan state). Policy: alert failure never crashes the engine.
8. Acceptance: repeated identical events produce a bounded deduped series; simulated alert-sink throw cannot affect the trading engine.

### GGMD-035 — operator-auth and square-off truth
1. GG hardened operator identity (Google-only, verified tokens), server-side revocation, sanitized failures, and made emergency actions broker-confirmed.
2. GG operatorAuth/terminalAuth/revocation evolution; diagnostic/verify routes.
3. MD strengths: terminal sessions HMAC-validated (`terminalAuth.ts:48-60`); session minting verifies Google tokens correctly (`server/utils/googleIdToken.ts:129-199`); order admission is server-side (`alpacaRoutes.ts:405-430` with `evaluateServerRiskAdmission`), fail-closed on corrupt risk state (`riskStore.ts:152-165`). Gaps: (a) **FIXED_UNVERIFIED 2026-09-16** — `requireOperatorAuth` now routes through `verifyGoogleIdToken` (signature/expiry/verified-email/audience) via `createRequireOperatorAuth`, fails closed (503) on verifier error, and is covered by `test/operatorAuthSignature.ts` (6/6); the former local payload decode at `operatorAuth.ts:57-58` is gone. Live Google round-trip still pending; (b) pending square-off is declared dispatched and manifest-deleted on order submission (`pendingSquareOffDispatch.ts:83-89`), so a refresh mid-exit can drop the exit; emergency latch is localStorage-only (`emergencyLatch.ts:5-58`); (c) `terminalAuth.ts:61-64` discloses env-var names in a 503.
4. Gap: verify operator tokens cryptographically; confirm square-off only after broker exit proof; sanitize 5xx text.
5. Sequence: (a) **DONE 2026-09-16** — `requireOperatorAuth` routed through the same `googleIdToken` verification as session minting (rejects expired/forged; `createRequireOperatorAuth` + `test/operatorAuthSignature.ts`); (b) keep pending-square-off manifest rows until observed exit (poll or server-side event from GGMD-011); (c) scrub env-var names from error strings. Keep terminal+operator authentication on global revocation/kill (already present).
6. US: Google/Firebase identity + Alpaca exit evidence; no India quick-login flows.
7. Depends: GGMD-011 (exit proof events) for (b). Policy: never weaken revocation/kill/loss-limit controls.
8. Acceptance: forged `x-google-id-token` cannot reach operator-only routes; refresh during an in-flight exit does not lose the exit; no env-var names in HTTP failures. Runtime: real Google token round-trip for kill-switch signoff.

### GGMD-036 + GGMD-037 + GGMD-038 — bootstrap/crash armor
1. GG added a pre-mount flight recorder, staged boot diagnostics with a cold-start watchdog, a pre-mount fatal/loading surface and legacy-compatible browser-API guards.
2. GG bootstrap/ErrorBoundary/safe matchMedia/watchdog modules (`register`; MD `GG_TO_MD_CHANGE_REGISTER.md`).
3. MD: window error capture only post-mount (`App.tsx:360`; `regressionLogger.ts:59-95`); `main.tsx` renders without boot stages/stages no beacon; ErrorBoundary is post-mount only (`ErrorBoundary.tsx:75-152`); matchMedia guarded only by `typeof window` (`TerminalHeader.tsx:29,:33-37`).
4. Gap: a crash between HTML load and React mount is a blank page with no trace; slow init shows no staged feedback; legacy engines without `matchMedia.addEventListener` get no fallback.
6. US: unchanged (broker-independent).
7. Depends: GGMD-041 (build packaging) for dist behavior. Policy: diagnostics must not affect boot; never store tokens/secrets/account IDs.
8. Acceptance: simulated pre-mount throw records a bounded sanitized diagnostic; mocked legacy matchMedia cannot crash startup; slow init after main entry cannot produce a false fatal overlay.

### GGMD-039 + GGMD-040 + GGMD-041 — cache policy, self-DOS, packaging
1. GG set HTML no-store vs immutable hashed assets, one guarded cache-busting recovery, realistic start-up rate budgets, and hardened production packaging.
2. GG server static serving/cache headers; ErrorBoundary reload guard; rate-limit tuning; dist validation.
3. MD: plain `express.static(dist)` + `sendFile` (`server.ts:168-173`), no cache headers; ErrorBoundary reload buttons without loop/version guard (`ErrorBoundary.tsx:36,:46,:66`); only two rate-limited endpoints; `engines.node>=22`, `build: vite && esbuild → dist/server.cjs`, `start: node dist/server.cjs` (`package.json:6-16,:41-47`); missing dist fails implicitly (Express 500).
4. Gaps: no caching policy; no guarded self-heal; no startup burst budget; no explicit missing-dist failure; clean `npm ci`+build+start not yet proven from an isolated checkout.
5. Sequence: (a) set `Cache-Control: no-store` on HTML and `immutable` on content-hashed assets; missing old-hashed asset → real 404 + one guarded versioned reload per session (no loop); (b) audit startup/reload call volume against a measured budget and bound eager/repeating requests (keep abuse protection); (c) explicit missing-dist startup error; (d) run clean-checkout `npm ci`, `lint`, typecheck, tests, `build`, prod start in an isolated copy and record results.
6. US: unchanged (deployment-level).
7. Depends: none. Policy: keep lockfile in commits; no dependency upgrades as part of this work.
8. Acceptance: stale-bundle simulation performs at most one self-heal then a clear error; clean-checkout pipeline passes; production server returns HTML/assets (runtime proof to record in READINESS_CHECKLIST).

### GGMD-043 — India-residue removal on US paths (operationalization)
1. GG quarantine rule: never import India/Zerodha constants into active US logic. This review found residue still present and reachable.
2. GG sources N/A (this item is MD-side hygiene).
3. MD residue confirmed at 007fb1f: `keyMarketLevels.ts:30,:64,:70` (`+330` IST ORB, used by `signalScanner.ts:255,:480`); `optionAnalyticsRoutes.ts:11-13` NIFTY/24500 defaults (+ `server.ts:16` registration); `server/optionEngine.ts:22-26,:206` NIFTY/BANKNIFTY/NFO + "14:00 IST"; `optionEngine.ts:437,:492` `spotPrice=24800`; `marketCalendar.ts` full IST session module (used by `quantMemory.ts:4`); `quantMemory.ts:153-179,:370` `getISTDateStr()` Asia/Kolkata bucketing for trusted outcomes (an ET 16:15 close is IST next-day 01:45 → wrong date bucket); `shadowLifecycleTracker.ts:19,:291-329` IST orphan checks; `sessionExport.ts:6,:45,:101` IST session key; `edgeEngine.ts:550-551` RELIANCE/HDFCBANK fallback; `walkForwardEngine.ts:262-273` "Indian taxes" promotion verdict; `researchEngine.ts:20-24` Indian cost constants; `riskGate.ts:23,:370,:385` IST gate text (function itself test-only) + Indian cost function still imported widely; `historicalMatcher.ts:70-92` Indian seed setups incl. RELIANCE; `instrumentExpressionEngine.ts:273-275` legacy RELIANCE/HDFCBANK tokens.
4. Gap: IST date bucketing affects trusted-evidence daily/session attribution (evidence-integrity-adjacent), IST ORB math affects US signal timing, NIFTY defaults leak into a US analytics route.
5. Sequence (small batches): (a) `keyMarketLevels` → ET 09:30 ORB via `etClock`; (b) `optionAnalyticsRoutes`/`server/optionEngine` → US underlying from request + OCC expiry + `lotSize 100`; (c) `quantMemory`/`sessionExport`/`shadowLifecycleTracker` → ET trading-date keys (keep legacy IST value only as explicit deprecated field, never for trusted bucketing); (d) strip India worded constants from `walkForwardEngine`, `researchEngine`, `riskGate`, `edgeEngine`, `historicalMatcher`, `instrumentExpressionEngine`; verify no IST/NIFTY/RELIANCE remains on entry/evidence paths.
6. US: ET calendar, OCC truth, OPRA/SIP/IEX provenance, USD cost model already present (`usTransactionCosts.ts`).
7. Depends: GGMD-002 (regime), GGMD-020 (chain), GGMD-028 (session bucket) benefit from consistent ET keys. Policy: keep ingestion-time quarantine intact; never rename `ALPACA_LIVE`.
8. Acceptance: grep-based typed tests assert no IST/NIFTY/RELIANCE on live-path modules; ET-day bucketing tests for trades crossing IST midnight; runtime: live options-feed session attribution.

## New-task records

### GGMD-045 — Forward-evidence / probability research stack (TODO)
1. **Why GG built it:** turn accumulated Shadow outcomes into forward-looking, regime-conditioned probability research (strategy×regime performance, trend alignment, deterioration detection, execution-quality aggregates) separate from live execution policy.
2. **GG source:** commit `dd409b6` (GG-LEARN-REGIME-01): `forwardEvidenceLearning.ts`, `strategyRegimePerformance.ts`, `trendAlignmentAnalysis.ts`, `executionQualityEvidence.ts`, `strategyDeteriorationDetector.ts`, `marketRegimeClassifier.ts`; consumed by `learningDashboardComputation.ts:107` → `LearningDashboard.tsx:308` → `ForwardEvidencePanel.tsx` (un-gated at HEAD `2d69da9`). All `researchOnly:true`/`mayAlterTrading:false`.
3. **MD now:** partial equivalents only: `learningDashboardComputation.ts` + `LearningDashboard.tsx`, `server/routes/regimeMatrixRoutes.ts`, `counterfactualExitBenchmarks.ts` (GG-070 port), `performanceEvidence.ts`, `evidenceSummary.ts`. The five research modules themselves are absent.
4. **Gap:** no forward-evidence composite report; no strategy×regime performance, trend-alignment, deterioration or execution-quality research views.
5. **Sequence:** port each module as a new research sibling (do not touch protected learning files); consume MD `evidenceSummary`/`performanceEvidence`/verified-only outcomes; normalize any 6-way regime input to canonical regimes; mount under Research → Learning Dashboard.
6. **US adaptation:** canonical 4-way regimes (per GGMD-002), USD costs (`usTransactionCosts`), ET session buckets, `ALPACA_LIVE`-only evidence.
7. **Depends:** GGMD-002/003 normalization; GG-005 representative Shadow sample for statistical usefulness. **Policy:** research-only; must never gate execution or promote strategies; may not loosen live risk gates.
8. **Acceptance:** report renders from verified-only outcomes with explicit insufficient-data states; zero execution call sites; focused tests; runtime dashboard smoke.

### GGMD-046 — Sampled exit-policy replay + benchmark keepalive (TODO)
1. **Why GG built it:** evaluate alternative exit policies (FIXED_1R / PARTIAL_1R_RUNNER / TRAIL_1R) on sampled depth without affecting live exits; keepalive preserves counterfactual benchmark queues across unloads.
2. **GG source:** `entryExitReplay.ts` (commit `fdeeef2`) and `benchmarkKeepalive.ts` (commit `b423b3b`), consumed by `opportunityReplay.ts:484,:783,:938`; PATCH `/api/trade-evidence/outcome-exit-benchmarks`, `KEEPALIVE_MAX_QUEUE=100`.
3. **MD now:** `opportunityReplay.ts` has its own tick/counterfactual modeling and observed-tick capture; `counterfactualExitBenchmarks.ts` exists; no replay sampling over exit policies and no unload keepalive.
4. **Gap:** no sampled alternative-exit research over American options books.
5. **Sequence:** adapt replay sampling to available Alpaca/OPRA depth; compute policy comparisons with MD `usTransactionCosts`; optionally add a bounded unload keepalive flush for the benchmark store (cap 100).
6. **US adaptation:** replace Indian F&O cost model and Kite depth with `usTransactionCosts` + Alpaca snapshots; keep bounds explicit.
7. **Depends:** GGMD-016/017 (decision-time snapshot + counterfactual integrity); GGMD-004 ledger for candidate links. **Policy:** research-only; never changes live exits.
8. **Acceptance:** replay output matches policy contract on US costs; bounded queue behavior tests; no live-exit call sites.

### GGMD-047 — Forward-evidence panel UI (TODO)
1. **Why GG built it:** a read-only panel surfaces the forward-evidence report directly in the dashboard; GG un-gated it at HEAD (`fix(ui): un-gate ForwardEvidencePanel`).
2. **GG source:** `src/components/ForwardEvidencePanel.tsx`, commit `2d69da9`.
3. **MD now:** `LearningDashboard.tsx` exists (381 lines) but has no forward-evidence panel.
4. **Gap:** no UI for the fresh research report.
5. **Sequence:** after GGMD-045, add a read-only panel consuming the composite report + existing evidence endpoints; render UNKNOWN/INSUFFICIENT_DATA honestly.
6. **US adaptation:** canonical regime labels; verified-only counts labeled as such.
7. **Depends:** GGMD-045. **Policy:** display-only; no execution path.

### GGMD-048 — Account trading profiles & binding (NOT_APPLICABLE — recorded)
1. **What GG added (for the record):** per-user broker-account binding (`brokerAccountBinding.ts`), user trading profiles and per-user entry sizing (`userTradingProfile.ts/Store`, `accountEntrySizing.ts`), execution/exit policy evaluation (`accountExecutionPolicy.ts`), fail-closed position ownership (`accountPositionOwnership.ts`), runtime entry limits (`accountRuntimeEntryLimits.ts`), plus a client fetch guard (`accountBoundBrokerFetchGuard.ts`, commit `ae744dc`). This is multi-user multi-account isolation for the India multi-account fan-out.
2. **Why N/A for MD:** MD runs a single Alpaca account with per-request credential resolution; the equivalent safety already exists as client-side `portfolioRiskGovernor`/`autoTraderCandidatePolicy`/`emergencyLatch` plus authoritative server admission (`alpacaRoutes.ts:405-430`). Importing this stack would be speculative complexity.
3. **Revisit trigger:** only if MarineDrive chooses a multi-account/multi-ApiKey deployment (product decision) — then model, do not copy, and require explicit approval. File refs for review: GG `userTradingProfile.ts`, `accountRuntimeEntryLimits.ts`, `brokerAccountBinding.ts`.

### GGMD-049 — Account-specific broker-session middleware (NOT_APPLICABLE — recorded)
1. **What GG added (for the record):** server-side exact broker-session resolution (`server/accountBrokerSessionMiddleware.ts`, `accountBrokerSessionResolver.ts`, `brokerSessionRegistry.ts`, `accountBrokerRequest.ts`) injecting credentials per account, asserting identity envelopes, and failing closed (401/403) across `/api/zerodha/*`. This exists because Kite sessions are per-user credentials.
2. **Why N/A for MD:** Alpaca sessions are app-level API keys resolved server-side per request (`getBrokerCredentials(userId)`); operator identity is already enforced by terminal+Google-token layers (`server/terminalAuth.ts`, `server/operatorAuth.ts` after GGMD-035). Multi-account session registry would duplicate MD's single-account model.
3. **Revisit trigger:** same as GGMD-048. If ever adopted, adapt identity headers to Alpaca API-key pairs and keep ≤1 active owner.

### GGMD-050 — Account fan-out lifecycle/routes (NOT_APPLICABLE — recorded)
1. **What GG added (for the record):** a coordinator AutoTrader dispatches one selected signal to all connected accounts (`centralAccountFanoutRuntime.ts`, `autoTraderCentralFanoutExecution.ts`), per-account intent plans and idempotent dispatch (`tradeIntentFanout.ts`, `tradeIntentFanoutDispatcher.ts`, signal_id=accountExecutionKey), adoption + guardian heartbeat (`fanoutPositionAdoption.ts`), six endpoints (`server/routes/accountFanoutRoutes.ts`), durable lifecycle/profile stores (commits `d268eb0`→`e6bd67c`). GG gates the live path through it (`useAutoTraderEngine.ts:467`).
2. **Why N/A for MD:** MD's single-account auto path (`useAutoTraderEngine` → `usePositionManager` Alpaca entry/exit) has no fan-out axis; the pattern would add a dispatch layer with one member.
3. **Revisit trigger:** only with GGMD-048/049 multi-account approval. If adopted, idempotency and adoption semantics (submit once, adopt per account) still apply to Alpaca routing.

### GGMD-051 — Misc new GG additions classified
1. `crossTabCoordinator.ts` (BroadcastChannel + localStorage leader election): **equivalent already exists** — MD uses the Web Locks API (`src/utils/autoTraderOwnership.ts:12`). No work.
2. `openingBurstDampener.ts` (NSE 09:15–09:30 IST replay-not-execute window): **NOT_APPLICABLE as-is** (India calendar). A US market-open dampener needs a fresh design and an explicit product decision (DEFERRED); do not copy IST windows or NSE strike-step rules.
3. `userScopedStorage.ts`: single-user MD — **NOT_APPLICABLE** unless multi-user returns (see GGMD-048).
4. `toastGrouping.ts`: minor UI dedup — **DEFERRED** (no measured storm; revisit with GGMD-034).
5. `tradeEvidenceExport.ts` (verified-sample JSON/CSV download): **PARTIAL equivalent** — MD `sessionExport.ts` is a pure transform without the server fetch/download; implement the download path when GGMD-030/031 canonical export lands.
6. Client `inFlightBasketJournal.ts`: fold into **GGMD-021..024** (server `inFlightBasketStore.ts` exists but is used only by a verification recipe; the client journal + restart reconciliation belong with the strangle work).

## Cross-cutting notes
- **Evidence-integrity marker:** `ALPACA_LIVE` remains byte-identical across producers/checkers (`shadowEvidence.ts:24,:49,:95`; server re-verify `tradeEvidenceStore.ts:726-729`) — the learning gate is intact; none of the PARTIAL findings above flow from a broken gate.
- **Protected files:** GGMD-012/028/045/046 explicitly do NOT touch protected learning math or the `mayAlterTrading:false` invariants; sequence steps keep those files untouched.
- **Ordering note vs the original IMPLEMENTATION ORDER:** correctness/auth/evidence first per the phase brief — GGMD-035(a), GGMD-043(c) IST date bucketing, GGMD-011, GGMD-006, then GGMD-002/003/005/004, then execution hard-practice (GGMD-021..026), then reliability (GGMD-036..041), then research (GGMD-045..047). GGMD-048..051 stay classification-only unless a product decision changes them.

---

# SOURCE BASELINE

GoldenGate reference reviewed through the 2026-09-08 v4.1 Pro baseline and the post-remix GoldenGate commit sequence through persistence, candidate evidence, opportunity-expression history, regime corrections, execution-safety hardening, authentication, bootstrap reliability and deployment fixes.

MarineDrive reference reviewed through its latest known commit at the time this document was created, including Alpaca migration, US symbol/time/fee conversion, WebSocket/feed entitlement work, OCC option contracts, the earlier GoldenGate parity modules, security/execution sync backlog and build-state snapshot work.

**2026-09-16 reconciliation:** this document was re-reconciled against GoldenGate HEAD `2d69da9` and MarineDrive HEAD `007fb1f` (both verified) with the adoption classifications, remaining-gap records, and new tasks GGMD-045..GGMD-051 recorded in `# RECONCILIATION REVIEW — 2026-09-16` above. Reference HEADs before relying on any task. No tests were executed and no runtime proof is claimed in that review; runtime acceptances remain pending.

GoldenGate remains read-only. All implementation work belongs in MarineDrive only.

---

# GG DELTA SINCE 2d69da9 (2026-09-17)

GoldenGate has advanced `2d69da9..ed83c32` (17 commits) since the 2026-09-16 reconciliation. Disposition per commit:

| GG commit | Disposition (MarineDrive) |
|---|---|
| `ed83c32` Swing Lab (5–10 day prospective selection, research-only) | **PORTED** 2026-09-17 → `src/swingLab/*` + `useSwingLab` + 6 UI + `/api/alpaca/historical`; US/ET-adapted; `test/swingLab.ts` 15/15 |
| `f251727` + `f9d73d5` durable closed-trade closure + order-history durability | **PORTED (reduced)** → `closureLifecycle.ts` + `orderHistoryMerge.ts`; exactly-once closure + additive order merge wired into SHADOW/LIVE exit + Alpaca sync |
| `bfe8e0a` durable in-flight evidence + LIVE entry snapshot + multi-account | **PARTIAL** → `openPositionEvidenceCheckpoint.ts` (SHADOW recovery, reduced); multi-account fanout N/A (single-account MD); LIVE entry snapshot deferred |
| `5484272` one-click live-session verification + durable SHADOW recovery | **PARTIAL** → SHADOW recovery via checkpoint; one-click verification pending |
| `39061a3` fail-closed LIVE readiness + broker-session resume | **PARTIAL** → `serverReadiness.ts` ported (broker-agnostic); `kiteHealthClassification`/`zerodhaTokenExchange` N/A (Zerodha) |
| `5057f49` serverReadiness + widen cold-start probe | **PORTED** → `serverReadiness.ts` + wired into `TerminalSecurityLock` |
| `6fce9db` + `e88ca2c` Exit Retention Study | **PORTED (core)** → `exitRetentionStudy.ts` (journal-only); replay/policy half deferred (needs `entryExitReplay` + protected `opportunityReplay`) |
| `6b7cfaf` margin analytics + `userBehaviorAnalytics` | **N/A / partial** — margin is Zerodha-specific; `userBehaviorAnalytics` not ported |
| `aad86bd` mobile + alert integrations | **PARTIAL** → `wakeLock.ts` + `toastGrouping.ts` + `autoTraderLaunchPreset.ts` ported; `alertAdapter` (external) deferred (free-tier) |
| `b8692b2` index-futures Shadow poll | **N/A** (India F&O) |
| `2165fd0` zerodha/connect logging | **N/A** (Zerodha) |
| `c4528f1`, `9b91e1d`, `31b57d5` test/docs/chore | **N/A** |

New files created in MarineDrive this delta: `src/utils/{closureLifecycle,orderHistoryMerge,openPositionEvidenceCheckpoint,exitRetentionStudy,serverReadiness,wakeLock,toastGrouping,crossTabCoordinator,autoTraderLaunchPreset,usTradingCalendar}.ts`, `src/swingLab/*`, `src/hooks/{useOpenPositionEvidenceCheckpoint,useSwingLab}.ts`, `src/components/swingLab/*`, `server/persistenceHealth.ts`.

Reference HEADs: GoldenGate `ed83c32`; MarineDrive `c6d5618` (then `HEAD`). GoldenGate remains read-only; all implementation in MarineDrive only.

---

# GG TODAY-COMMITS PORT (2026-09-17, `ed83c32..86d7d52`)

GoldenGate's 7 today-commits, ported file-by-file with the India-vs-US exception:

| GG commit | Disposition (MarineDrive) |
|---|---|
| `ce1a6dd` fail-closed sizing, honest data, live-exit recovery | **PORTED** — `riskGate` fail-closed sizing (`INSUFFICIENT_RISK_BUDGET`), `edgeEngine` non-fabrication, `liveExitResolution` (ACK!=closure), `fixedCadenceTimer`+`useFixedCadenceInterval`; multi-account/zerodha files N/A |
| `13a6b21` truthful persistence, integrity checker, EOD semantics | **PORTED** — `evidenceIntegrityCheck`, `persistenceHealth` (serverStorageMode/durabilityAtRisk), `eodEvidenceReport` (ET); `capitalAllocationResearch`/`forwardEvidenceLearning`/`strategyRegimePerformance` protected/deferred |
| `31e280c` VERIFY LIVE SESSION diagnostic center | **PORTED (model)** — `liveDiagnostics`; UI panel deferred |
| `820d4ba` incident alerting core + guardian verdict | **PORTED (core)** — `alertIncidentTracker` + `guardianState`; `alertAdapter` (Telegram/ntfy) NOT ported (external-service/free-tier) |
| `86d7d52` Session Guardian cycle + routes | **PORTED (log-only)** — `sessionGuardian` + `guardianRoutes` (LOG emitter, no external channel) |
| `ea54ce1` free-tier durability model (docs+test) | **N/A** (docs) |
| `0c643b9` docs | **N/A** |

Reference HEADs: GoldenGate `86d7d52`; MarineDrive `HEAD`. GoldenGate remains read-only; all implementation in MarineDrive only.
