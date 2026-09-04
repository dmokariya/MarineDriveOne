# Cross-App Fix Log

Purpose: this is the reusable playbook for bugs, fixes and verification patterns that MarineDrive and a future MarineDrive app can share without sharing market-specific trading coefficients.

Use this format when a fix is worth carrying across apps:

```text
ID:
Source app:
Date:
Bug class:
Why it mattered:
Safe fix pattern:
Files/modules affected:
Verification:
Can another app reuse it? YES/NO/PARTIAL
Notes:
```

## Seed fixes from MarineDrive

### GG-FIX-001 — Execution must not depend on learning/audit

- Bug class: evidence persistence, journal, telemetry or replay failures can leak into execution.
- Why it mattered: a non-trading side effect could block or confuse order handling.
- Safe fix pattern: wrap learning/audit side effects behind a small execution boundary that records failure in a bounded diagnostic buffer and never throws into order placement or exits.
- MarineDrive owner: `src/utils/executionBoundary.ts`.
- Reuse: YES. Any trading app should keep execution independent from observability and learning.

### GG-FIX-002 — Verified-versus-total Shadow counts must be visible

- Bug class: users saw "few learned trades" without knowing why records were excluded.
- Why it mattered: invisible exclusions make the AutoTrader look broken or better than it is.
- Safe fix pattern: show total recorded, trusted eligible and exclusion reasons separately.
- MarineDrive owner: `src/utils/shadowSampleProgress.ts`.
- Reuse: YES. Keep manual, unverified, off-hours and incomplete evidence distinct.

### GG-FIX-003 — Provenance/version stamps prevent mixed learning

- Bug class: outcomes from different strategy or evidence versions can be compared as if identical.
- Why it mattered: learning can become false if old and new logic are mixed silently.
- Safe fix pattern: stamp records at creation time; use `UNKNOWN`/`LEGACY` when uncertain; never backfill confidence.
- MarineDrive owner: `src/utils/outcomeProvenance.ts`.
- Reuse: YES, but each app needs its own market-profile and broker-adapter versions.

### GG-FIX-004 — Learning cannot override safety

- Bug class: research outputs may eventually affect ranking or allocation.
- Why it mattered: learning must never loosen kill switches, daily loss, quote freshness, leverage or Live risk.
- Safe fix pattern: make forbidden automatic actions explicit in code and tests.
- MarineDrive owners: `src/config/tradingPhilosophy.ts`, `test/tradingPhilosophyGovernance.ts`.
- Reuse: YES.

### GG-FIX-005 — Quote/depth coverage must be measured, not guessed

- Bug class: missing LTP/depth/OI can look like no strategy is working.
- Why it mattered: removing blocks would create fake learning; the correct fix is data coverage.
- Safe fix pattern: diagnostics show which instrument classes have fresh LTP, bid/ask, depth, OI and volume.
- MarineDrive owners: `src/utils/autoTraderDiagnostics.ts`, `test/quoteCoverage.ts`.
- Reuse: YES, with app-specific broker and symbol rules.

### GG-FIX-006 — Shadow lifecycle must close honestly

- Bug class: open Shadow positions can remain stale/expired and never become usable learning evidence.
- Why it mattered: the app needs completed verified outcomes, not just entries.
- Safe fix pattern: classify stale, expired, previous-session and needs-review positions without fabricating exits.
- MarineDrive owner: `src/utils/shadowLifecycleTracker.ts`.
- Reuse: YES.

### GG-FIX-007 — CI must use deterministic install/runtime

- Bug class: GitHub Actions failed because `npm ci` requires a committed lockfile and Node version must match project requirements.
- Why it mattered: failing CI blocks confidence even when app logic is fine.
- Safe fix pattern: keep `package-lock.json`, use Node 22+, run `npm ci`, typecheck, tests and build.
- Reuse: YES.

## MarineDrive-specific bug classes (2026-09-04, user-authorised)

These extend the shared fix log with bug classes that matter specifically for the US/Alpaca fork. They are reusable playbook entries, not market coefficients.

### GG-FIX-008 — Wide bid/ask spread must be blocked on final executable quote

- Bug class: execution checks spread against stale signal metadata instead of the final executable quote.
- Why it mattered: an order can pass a spread gate using an LTP snapshot but execute against a far wider live spread, silently eroding the edge.
- Safe fix pattern: evaluate spread/threshold against the most recent verified bid/ask pair actually used for the fill, not cached signal fields.
- Reuse: YES — US options are especially spread-sensitive.

### GG-FIX-009 — Missing spread/verdict must never default to "good liquidity" or EXECUTE_ORDER

- Bug class: absent spread or depth data falls through to an optimistic default.
- Why it mattered: a missing liquidity verdict executed as if healthy produces phantom/optimistic fills and fake learning.
- Safe fix pattern: missing spread/depth/verdict must fail closed to UNVERIFIED/BLOCKED, never to EXECUTE_ORDER or "good liquidity".
- Reuse: YES.

### GG-FIX-010 — AutoTrader must not spray adjacent/correlated strikes in one cycle

- Bug class: a single signal ray fans out into many correlated orders on adjacent strikes/expiries.
- Why it mattered: correlated fills concentrate risk and inflate trade count without adding independent evidence.
- Safe fix pattern: deduplicate/limit correlated-strike emission per cycle; treat same-underlying adjacent strikes as one concentration unit.
- Reuse: YES — map to US option chains (same root, adjacent strikes/DTEs).

### GG-FIX-011 — Broker WebSocket must propagate stale state, not feed gaps as ticks

- Bug class: reconnect/gap/symbol-limit events leave consumers thinking a stale quote is fresh.
- Why it mattered: a stalled stream that still emits stale prices freezes learning into phantom outcomes.
- Safe fix pattern: track sequence numbers, detect gaps, mark symbols stale on disconnect, and propagate an explicit STALE state downstream so risk froze until recomputed fresh.
- Reuse: YES — replaces Kite binary-protocol assumptions with Alpaca's own stream model.

### GG-FIX-012 — Paper/Live credentials and endpoints must be structurally separated

- Bug class: one config blob can silently route Live credentials to Paper endpoints or vice versa.
- Why it mattered: a paper test hitting Live, or Live money on paper endpoints, is a catastrophic status confusion.
- Safe fix pattern: distinct, conspicuous per-mode endpoint + attestation; Live structurally disabled at the config level until approved; no shared credential object across modes.
- Reuse: YES.

### GG-FIX-013 — Broker secrets must live server-side only

- Bug class: browser-owned trading logic reads/caches broker API secrets.
- Why it mattered: secrets in the browser are exfiltratable and make order routing untrusted.
- Safe fix pattern: secrets in Cloud Run/env only; browser reaches broker through terminal-authenticated server routes; fail closed when secrets absent.
- Reuse: YES — same model as MarineDrive's terminal-auth broker routes; swap Kite for Alpaca.

### GG-FIX-014 — Account eligibility must gate on the full account state, not just cash

- Bug class: order paths check buying power but ignore blocks/suspensions/PDT/shortability/option-approval.
- Why it mattered: an order can be dispatched against a blocked or option-disapproved account.
- Safe fix pattern: fail closed on `account_blocked`, `trading_blocked`, `trade_suspended_by_user`, PDT/day-trade count, shortability, and option-approval level before any order.
- Reuse: YES — Alpaca account object already exposes these fields.

### GG-FIX-015 — Orders need idempotent client IDs and restart reconciliation

- Bug class: retry-on-timeout without a stable client order id duplicates orders; restart rebuilds state from stale local memory instead of broker truth.
- Why it mattered: duplicate fills and phantom positions corrupt both capital and evidence.
- Safe fix pattern: idempotent `client_order_id` on every order; reconcile against broker truth on restart; broker wins over local state.
- Reuse: YES — maps MarineDrive's `brokerOrderTimeoutRecovery.ts`/`brokerRestartRecovery.ts` invariants to Alpaca.

### GG-FIX-016 — Historical data must carry market/broker/feed/generation provenance before it can train

- Bug class: imported MarineDrive rows hydrate into the US DB without a generation marker.
- Why it mattered: the US trusted-sample counter silently counts India evidence (GG-005 freeze violation).
- Safe fix pattern: every evidence row carries `marketProfile` + `broker` + `feed` + `calibrationGeneration`; a migration test asserts no India/legacy row can enter the US trusted counter.
- Reuse: YES — this is the MarineDrive-specific version of the GG-FIX-003 provenance discipline, applied to the fork boundary.


