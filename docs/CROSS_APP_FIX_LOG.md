# Cross-App Fix Log

Purpose: this is the reusable playbook for bugs, fixes and verification patterns that GoldenGate and a future MarineDrive app can share without sharing market-specific trading coefficients.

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

## Seed fixes from GoldenGate

### GG-FIX-001 — Execution must not depend on learning/audit

- Bug class: evidence persistence, journal, telemetry or replay failures can leak into execution.
- Why it mattered: a non-trading side effect could block or confuse order handling.
- Safe fix pattern: wrap learning/audit side effects behind a small execution boundary that records failure in a bounded diagnostic buffer and never throws into order placement or exits.
- GoldenGate owner: `src/utils/executionBoundary.ts`.
- Reuse: YES. Any trading app should keep execution independent from observability and learning.

### GG-FIX-002 — Verified-versus-total Shadow counts must be visible

- Bug class: users saw "few learned trades" without knowing why records were excluded.
- Why it mattered: invisible exclusions make the AutoTrader look broken or better than it is.
- Safe fix pattern: show total recorded, trusted eligible and exclusion reasons separately.
- GoldenGate owner: `src/utils/shadowSampleProgress.ts`.
- Reuse: YES. Keep manual, unverified, off-hours and incomplete evidence distinct.

### GG-FIX-003 — Provenance/version stamps prevent mixed learning

- Bug class: outcomes from different strategy or evidence versions can be compared as if identical.
- Why it mattered: learning can become false if old and new logic are mixed silently.
- Safe fix pattern: stamp records at creation time; use `UNKNOWN`/`LEGACY` when uncertain; never backfill confidence.
- GoldenGate owner: `src/utils/outcomeProvenance.ts`.
- Reuse: YES, but each app needs its own market-profile and broker-adapter versions.

### GG-FIX-004 — Learning cannot override safety

- Bug class: research outputs may eventually affect ranking or allocation.
- Why it mattered: learning must never loosen kill switches, daily loss, quote freshness, leverage or Live risk.
- Safe fix pattern: make forbidden automatic actions explicit in code and tests.
- GoldenGate owners: `src/config/tradingPhilosophy.ts`, `test/tradingPhilosophyGovernance.ts`.
- Reuse: YES.

### GG-FIX-005 — Quote/depth coverage must be measured, not guessed

- Bug class: missing LTP/depth/OI can look like no strategy is working.
- Why it mattered: removing blocks would create fake learning; the correct fix is data coverage.
- Safe fix pattern: diagnostics show which instrument classes have fresh LTP, bid/ask, depth, OI and volume.
- GoldenGate owners: `src/utils/autoTraderDiagnostics.ts`, `test/quoteCoverage.ts`.
- Reuse: YES, with app-specific broker and symbol rules.

### GG-FIX-006 — Shadow lifecycle must close honestly

- Bug class: open Shadow positions can remain stale/expired and never become usable learning evidence.
- Why it mattered: the app needs completed verified outcomes, not just entries.
- Safe fix pattern: classify stale, expired, previous-session and needs-review positions without fabricating exits.
- GoldenGate owner: `src/utils/shadowLifecycleTracker.ts`.
- Reuse: YES.

### GG-FIX-007 — CI must use deterministic install/runtime

- Bug class: GitHub Actions failed because `npm ci` requires a committed lockfile and Node version must match project requirements.
- Why it mattered: failing CI blocks confidence even when app logic is fine.
- Safe fix pattern: keep `package-lock.json`, use Node 22+, run `npm ci`, typecheck, tests and build.
- Reuse: YES.

