# MarineDriveTwo / MarineDrive Engineering Instructions

**CRITICAL APP IDENTITY & REMIX CONTEXT (MarineDrive / US App)**:
- **This app is a remix/fork of GoldenGate (the primary upstream app, formerly referred to as "the primary MarineDrive repository").** The user uses GoldenGate for core bug fixing and then ports prompts to this app ("MarineDrive", the US/Alpaca terminal).
- **Strict Relevance Filter**: You MUST NEVER blindly implement changes or features from prompt context if they are irrelevant to this US / Alpaca-focused app.
- **Broker & Market Focus**: This app is focused on **US Equities, Options, and Alpaca**. India-specific fixes (Zerodha/Kite, NSE/BSE, IST holidays, STT/SEBI taxes, NIFTY/BANKNIFTY-specific hardcoding) are **no longer relevant** here unless specifically requested. If a prompt or task mentions Zerodha or India-specific fixes, explicitly state that it is irrelevant to MarineDrive and do not blindly implement Zerodha logic.
- Preserve capital, evidence integrity, security, and free-tier compatibility. Never describe the system as profitable, safe, verified, or fixed unless a named test or observed result proves that exact claim.

## Primary product objective: broad Shadow exploration

- Shadow mode exists to gather diverse evidence before deciding what deserves live capital. Let the Shadow autotrader explore every configured instrument, direction, strategy, expiry class, and market regime instead of optimizing for recent profit or prematurely silencing candidates.
- Do not apply live-only profitability, confidence, minimum-sample, position-count, or strategy-preference restrictions to Shadow exploration. Shadow may use its separately configured bounded capacity so free-tier resources remain protected.
- Keep execution evidence honest: a `VERIFIED_SHADOW` trade still requires genuine fresh market quotes, executable-side depth, valid quantity/lot metadata, and complete entry/exit proof. Missing or synthetic execution data must not be relabeled as verified merely to increase trade count.
- Off-hours, demo, fallback, incomplete, or otherwise non-executable simulations may be retained as clearly separated research observations, but they must not enter trusted calibration for live-autotrading decisions.
- Record why a candidate was observed, executed, rejected, or excluded so broad exploration produces useful learning rather than silent filtering.
- Learning may rank and compare Shadow setups, but it must not automatically loosen live risk gates, promote a strategy, or increase live sizing without explicit approval and sufficient out-of-sample evidence.
- New instrument or strategy coverage should enter Shadow-only first. Do not block Shadow expansion merely because the same coverage is not approved for Live mode.

## Instruction ownership

- `docs/CODE_MAP.md` owns code navigation, including the §0 issue→owner quick index; open the detailed sections only when a quick-index row is insufficient.
- `PROJECT_LEDGER.md` is the compact source of truth for unfinished task status, ownership, and the single next action; read it for `TARGETED_FIX` and `DEEP_AUDIT` only.
- This `ENGINEERING.md` is the rulebook, authoritative for repository-wide search, editing, safety, complexity, and verification rules.
- `state.json` contains the machine-readable project snapshot; read it only when a task needs build/test/file-size state.
- `docs/CODE_MAP.md` owns the day-to-day engineering workflow: start small, execution independence, no safety-gate bypass, diagnostics-first, verification cadence, test side-effect hygiene, and concise reporting.
- Keep each rule in its owning file; reference it elsewhere instead of copying it.

## GoldenGate→MarineDrive Fork — Learning Integrity Guard (NON-NEGOTIABLE)

**The single most dangerous class of change in this fork is silently breaking the evidence → learning chain.**

The app's learning system (`shadowEvidence.ts`, `probabilityCalibrator.ts`, `shadowSampleProgress.ts`) depends on **evidence-integrity markers** that must remain byte-identical in behavior even as they get renamed. The critical marker is `ALPACA_LIVE` (the `quoteSource` value; in the GoldenGate source app it was `ZERODHA_KITE_LIVE`). It is checked in:

- `src/utils/shadowEvidence.ts`: `isVerifiedShadowPosition()` — requires `pos.quoteSource === 'ALPACA_LIVE'`
- `src/utils/shadowEvidence.ts`: `isEntryVerifiedShadowPosition()` — same check
- `src/utils/shadowEvidence.ts`: `isTrustedLearningOutcome()` — requires `outcome.quoteSource === 'ALPACA_LIVE'`

**If this marker gets renamed in some files but not all, the learning gate will silently start rejecting EVERY Shadow outcome as untrusted. No trades will feed learning. The app will still run — it just won't learn. This is the hardest bug to detect because nothing crashes.**

> Status: the `ZERODHA_KITE_LIVE → ALPACA_LIVE` rename was completed atomically across producers/checkers/tests (committed 2026-09). `ZERODHA_KITE_LIVE` now survives only as a legacy literal written by `scripts/generateRealHistoricalEvidence.ts`; `server/quantMemorySnapshot.ts` explicitly rejects those rows. If the marker is ever renamed again, follow the atomic rules exactly below.

### Rules for evidence-integrity markers during the fork

1. **Atomic rename**: Every setter and every checker of `ALPACA_LIVE` must be renamed in the same commit/commit batch. Never split it. Search for all 3 check functions AND all places that assign the value before and after.
2. **Check before rename**: `grep -rn "ALPACA_LIVE" --include="*.ts" --include="*.tsx"` then verify the count drops to zero after rename.
3. **Test the gate**: After rename, run `test/shadowEvidence.ts` and `test/shadowSampleProgress.ts` — if `isTrustedLearningOutcome` starts rejecting everything, the rename is incomplete.
4. **Never weaken the gate**: Do not comment out `quoteSource` checks to "unblock" learning during the rename. That produces fake trusted outcomes — worse than no learning at all.
5. **`quoteLookup.ts` exchange prefixes** (`NFO:`, `NSE:`, `BSE:`, `BFO:`, `MCX:`) feed quote resolution which feeds evidence. Renaming exchange formats must not break quote matching, because unmatched quotes → `isLtpAvailable === false` → risk evaluation freeze → no exits → no learning outcomes.
6. **`casStrategy.ts` time windows** and `istClock.ts` are NOT learning logic — but if the time-window gate breaks, CAS candidates stop emitting, which is a coverage loss, not a learning break. Still fix promptly.

### Scope discipline for learning files

- **NEVER** change learning logic/math/eligibility: `probabilityCalibrator.ts`, `shadowLifecycleTracker.ts`, `learningEligibility.ts`, `championEvaluation.ts`, `capitalAllocationResearch.ts`, `exitLearningResearch.ts`, `shadowExplorationBuckets.ts`, `learningPipelineOrchestrator.ts`, `coverageFunnelMetrics.ts`, `opportunityReplay.ts`, `evidenceSummary.ts`, `instrumentExpressionResearch.ts`. Also never weaken `isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome` conditions, quote freshness/depth requirements, or sample eligibility thresholds.
- **P4 exception — EXECUTED 2026-09**: The literal broker-source identifier `ZERODHA_KITE_LIVE` (GoldenGate-era value) was renamed to `ALPACA_LIVE` atomically across producers, the trusted-evidence checker functions in `src/utils/shadowEvidence.ts`, its tests (`test/shadowEvidence.ts`, `test/shadowSampleProgress.ts`), and every producer/test. This was the one and only permitted touch of learning files — literal string replacement only, nothing else. Do not touch these files again (see the protected list above); any future marker rename must follow the same atomic rule end-to-end.
- **SAFE to touch** (wiring only): `src/hooks/useZerodhaKiteSync.ts`, `src/utils/kiteTickerManager.ts`, `server/routes/zerodhaRoutes.ts`, `src/adapters/zerodhaAdapter.ts` — these produce evidence but never decide what counts as trusted.
- **NEVER** change the `mayAlterTrading:false` / `researchOnly:true` invariants in any learning module output object.

## engineering workflow (non-negotiables)

- **Execution is independent of learning/audit/reporting.** Trading must never wait on learning reports, Firestore writes, telemetry export, EOD digest, audit dashboards, or UI logs. On their failure, record/report the failure; execution continues.
- **Never bypass safety gates.** Never bypass, comment out, weaken, or blindly `return true` from quote/depth/OI/volume/staleness/lot-size checks, risk gates, the portfolio risk governor, kill switches, daily loss limits, or reconciliation. If the AutoTrader is not trading, explain which block fired, keep valid blocks, and fix quote/data coverage or surface the exact reason.
- Full day-to-day procedure (start small, diagnostics-first counts, verification cadence, test hygiene, concise reports): `docs/CODE_MAP.md`.

## Project-ledger protocol

- Before selecting work in a `TARGETED_FIX` or `DEEP_AUDIT` task, read `PROJECT_LEDGER.md` and work only on the single item marked `NEXT` unless the user explicitly overrides it. `QUICK_QUESTION` and `LATEST_COMMIT_REVIEW` do not read the ledger.
- Before editing, change that item to `IN_PROGRESS`. At handoff, record files, verification, commit, remaining uncertainty, and the next action.
- Code changes are `FIXED_UNVERIFIED` until the item's named evidence passes. Never use `VERIFIED` as a synonym for “implemented.”
- Record newly discovered unrelated problems in the ledger instead of fixing them or relying on chat history.
- Move completed items to `docs/COMPLETED_LEDGER.md`; keep raw logs out and preserve detailed decision history in Git.
- Keep `PROJECT_LEDGER.md` below roughly 250 lines. Use one-sentence fields and link to the owning document instead of copying long evidence or runtime checklists.
- Never store secrets, tokens, passwords, signatures, account identifiers, or private trade data in the ledger.

## Founder journey protocol

- `docs/FOUNDER_JOURNEY.md` is the plain-English memory of Dinesh's thinking, questions, decisions, and product direction over time.
- Update it when the user makes a meaningful product decision, changes direction, accepts/rejects a tradeoff, or asks a question that changes the roadmap.
- Keep entries layman-readable: what question started it, what was believed, what changed, and what remains uncertain.
- Do not put secrets, broker credentials, account identifiers, private trade records, or exact sensitive portfolio data in the journey file.
- Do not use the journey file as proof of correctness; link actual status to `PROJECT_LEDGER.md`, tests, runtime evidence, or readiness docs.

## Fast-edit protocol (highest priority)

2. Before spending significant build effort, state the problem, files likely involved, risk, and smallest proposed phase. For a multi-file or trading-logic change, wait for approval unless the user explicitly said to implement it.
3. Search by exact symbol or route first. Read only 20–50 lines around relevant matches.
4. Do not open an entire file over 800 lines. Use targeted ranges and `docs/CODE_MAP.md`.
5. Do not read `data/*.json`, SQLite databases, generated reports, `dist/`, `build/`, `coverage/`, or `node_modules/` unless the task explicitly concerns that artifact.
6. Work on one subsystem per phase. Do not scan the full repository for a localized request.
7. If the same approach fails twice, stop. Report the exact failure and likely cause; do not start a trial-and-error loop.
8. Keep responses concise: changed files, verification performed, remaining uncertainty.
9. Search & Exploration Time Boundary: Do not spend more than 30 seconds looking for something that is not found quickly. Never scan the entire codebase or inspect dozens of files looking for a UI fixture or text. If an element or location is not found in 1-2 direct targeted searches, STOP immediately and ask the user for clarification, file/component details, or guidance.

## File-size and modularity rules

- Soft limit for source files: 400 lines. Hard limit: 800 lines.
- Do not add feature logic to an existing file above 800 lines. Create a small module and add only minimal wiring.
- React components: target 200–350 lines.
- Hooks, services, utilities, and route modules: target 150–400 lines.
- Tests: target 300–500 lines per file.
- New features should add no more than about 20–30 wiring lines to `src/App.tsx` or `server.ts`.
- Prefer cohesive modules over many tiny files. Do not split a file solely to satisfy a number.
- An extraction must not create a replacement monolith: apply the same soft/hard limits to every destination file, give it one named responsibility, and report source/destination line counts before and after.
- When an extracted module approaches 400 lines, extend it only within its existing responsibility; create a sibling owner for a distinct subsystem instead of turning it into a miscellaneous dumping ground.
- Preserve public exports during gradual extraction; use barrel/compatibility exports where useful.
- Never combine a structural extraction with changes to formulas, thresholds, execution behavior, or persistence semantics.

## Protected large files

Treat these as orchestration or compatibility entry points:

- `server.ts`: configuration, middleware, route registration, startup only. Put routes and handlers under `server/`.
- `src/App.tsx`: top-level application composition only. Put behavior in hooks/services and screens in components.
- `src/utils/quantEngine.ts`: preserve public API; put new domain logic in focused quant modules.
- `src/types.ts`: preserve as a compatibility export; put new types in domain files.
- Large dashboard components: create nearby subcomponents/hooks instead of extending the parent.
- `test/preLiveHardening.ts`: add focused subsystem tests rather than growing one universal test file.
- Measured large monoliths (GG-LRG, 2026-09-01) — treat as extraction targets; add only minimal wiring and prefer focused sibling modules: `server/routes/zerodhaRoutes.ts` (1337), `src/components/DataFilesLogbook.tsx` (1299), `src/components/StrategyResearchLab.tsx` (1247), `src/components/signals/SignalCardItem.tsx` (990).

## Safe workflow

1. Check the latest Git state and preserve unrelated changes.
2. Identify the owning module via the `docs/CODE_MAP.md` §0 issue→owner quick index first; use the detailed sections and exact search only when the row is insufficient.
3. State the intended change before a high-risk or multi-file modification.
4. Make the smallest coherent edit.
5. Run the narrowest relevant test first.
6. Run `npm run lint` and `npm run build` once at the end of a completed code phase when applicable.
7. Run the full suite only for cross-cutting, trading, persistence, security, or release-readiness changes.
8. Report exactly what passed. If a test was not run, say so.

## Automatic regression handling

- Preserve the tracked `package-lock.json` in every feature batch; regenerate it only when dependency declarations require it, and keep CI on `npm ci`.
- **Canonical package manager is npm.** The repository also tracks a legacy `bun.lock` (lockfileVersion 1, stale `react-example` name) for migration history only; it is not authoritative. Never `bun install`, never regenerate or delete `bun.lock` as part of a normal change, and never treat it as the source of reproducible installs — only `package-lock.json` + `npm ci` define the dependency set.
- Before calling a release ready, confirm the lockfile is included in the commit and run a clean `npm ci` in an isolated checkout; passing tests with existing `node_modules` does not verify reproducible installation. Generated lockfiles are exempt from source-code line limits; never delete or split them to reduce file size.
- When a local check, deployment smoke test, or GitHub Quality run fails because of the current work, inspect the exact error, record it in `PROJECT_LEDGER.md`, and apply the smallest evidence-backed fix without waiting for a separate “fix it” prompt.
- Do not guess from a failure notification. Read the failing step, annotation, or log before editing.
- This automatic permission covers only localized regression and CI-maintenance fixes; it does not authorize trading-logic, strategy, risk, security-policy, dependency-upgrade, or infrastructure-cost changes.
- Keep the item `FIXED_UNVERIFIED` until its original failing check passes in the same environment.

## Trading and evidence invariants

- Never change live/shadow mode, order placement, sizing, risk thresholds, prices, costs, learning eligibility, or strategy formulas unless explicitly requested.
- Shadow and live execution must remain visibly distinct through execution, persistence, reporting, and learning.
- Never narrow Shadow exploration merely to improve displayed win rate; preserve losing, rejected, and counterfactual evidence needed to learn what does not work.
- Only outcomes backed by the required broker quote evidence may enter empirical learning; fallback, stale, malformed or unverifiable records must not silently calibrate the autotrader.
- Preserve entry-time prediction versions; bump the version when prediction logic changes, never backfill old predictions from outcomes. Mixed-origin learning is not proof of autonomous performance.
- Verified manual Shadow trades may train probability/regime learning alongside AUTO outcomes; retain MANUAL provenance and separate origin reporting so combined learning is never presented as autonomous-only performance. Unverified/off-hours evidence and manual Live trades remain excluded.
- Normalize regimes to `BULLISH_TREND`, `BEARISH_TREND`, `CHOPPY_SIDEWAYS`, `HIGH_VOLATILITY`, or fail closed to `UNKNOWN`.
- Never weaken kill switches, daily loss controls, position limits, reconciliation, or authentication as a convenience.
- Never expose or log broker keys, secrets, access tokens, passwords, terminal tokens, or signatures.
- Protected evidence, telemetry, snapshot, and reset endpoints must keep terminal authentication.
- Do not invent broker fills, bid/ask depth, timestamps, database durability, test results, or profitability.

## Free-tier constraints

- Prefer existing Node/React modules and current storage over new paid services.
- Do not add Redis, queues, always-on workers, paid databases, or high-frequency cloud writes without explicit approval.
- Do not persist market ticks or every evaluation to Firestore.
- Avoid synchronous whole-file reads/writes in request-critical paths; first measure and report the affected endpoint.
- Bound retained logs and paginate large responses.
- A structural file split improves editability; do not claim it improves Cloud Run runtime without measurement.

## Scope discipline

Do not fix unrelated findings. Record them for a later phase. Do not re-style working UI, rewrite working engines, or update dependencies unless requested. Stop when the approved phase is complete.

## Complexity and turnaround controls

1. Before editing, estimate the files touched and approximate lines changed. If a change is likely to exceed 5 files or 250 lines, stop and propose smaller phases.
2. Do not add an npm package, cloud service, database, background worker, or build tool unless existing code cannot reasonably solve the problem and the user approves it.
3. Before creating a route, component, service, type, or utility, search for an existing implementation. Extend or extract the canonical implementation instead of creating parallel logic.
4. A phase should add no more than 10–20 wiring lines to `server.ts` or `src/App.tsx`. If more wiring is needed, introduce one focused registry, router, hook, or composition module.
5. Do not add caching, batching, indexes, queues, memoization, or other performance architecture without first identifying a measured bottleneck.
6. Every list, log, query, API response, retry loop, cache, and in-memory collection must have an explicit size, pagination, retry, or retention bound.
7. Load heavy analytics screens only when opened. Do not calculate option-chain, replay, counterfactual, regime, or Quant Lab results during initial startup unless trading safety requires them.
8. Put new tests beside the relevant subsystem or in a focused test file. Add to `test/preLiveHardening.ts` only for genuinely system-wide safety invariants.
9. When moving ownership to a new module, update `docs/CODE_MAP.md` with one brief entry in the same phase.
10. Do not rename, reformat, reorganize, or modernize unrelated code while implementing a functional fix.
11. Plan once, implement once, run the narrow test once, correct only evidence-backed failures, then run lint/build once at completion.
12. Stop and report before continuing if requirements are ambiguous, the repository differs from the expected version, generated data changes unexpectedly, or the solution would violate free-tier limits.
