# Reliability handoff — 2026-08-30

## Implemented

- Canonical signed sessions protect risk mutations; missing server secrets return 503 on protected operations, leaving the application shell available.
- Risk parameter writes exclude transport credentials and reject invalid numeric configuration.
- Restored lockfile and suite-specific temporary data directories protect reproducibility and user evidence.
- Browser Web Locks permit one enabled tab to dispatch; offline browsers pause new entries and warn about exit limitations.
- Broker secrets/token use sessionStorage, not localStorage. Reconnect once after deployment. This is not protection against same-origin malicious JavaScript or server-side custody.
- Expired Black–Scholes contracts return intrinsic value and zero remaining decay; one-second calculation remains finite.
- Firestore retries retain originating user ownership. Unowned/legacy records remain local for explicit reconciliation, never silently adopted by the next account.
- Firebase waits for restored authentication; Google auth changes trigger eligible retries and continuity checks.

## Verification

Node 24 typecheck, all 27 scripted suites (zero failing suites), production build and diff whitespace check passed locally. Browser behavior, deployed Firebase, market evidence and Cloud Run durability remain unverified. Build still reports the existing large-chunk warning.

GitHub run 33299015678 passed install, typecheck and all 27 suites, but Linux build exposed missing native Rollup lock entries. Follow-up restores exact-version Linux x64/arm64 optional packages for Rollup, Tailwind, Lightning CSS and esbuild using registry integrity metadata, without changing existing versions. Inspect the follow-up Quality run for Linux proof.

Run 33299165123 then exposed missing nested esbuild entries; npm reconciled the lock in a clean temporary directory, adding 48 entries without changing existing package versions. The corrected lock passed a clean local `npm ci --ignore-scripts`; the final GitHub run must supply complete Linux build proof.

1. Pull the published commit, retaining package-lock.json; inspect GitHub Quality before deploying.
2. Configure a strong TERMINAL_PASSWORD or valid TERMINAL_MASTER_HASH as a server secret; preserve the matching TERMINAL_SALT for hash configurations. Never put values in Git or chat.
3. Verify unlock, invalid-password rejection and protected risk endpoints after deployment; missing credentials intentionally return 503.
4. Reconnect Zerodha and check fresh executable quotes during market hours without placing live orders.
5. Sign into the intended Google account; test persistence across refresh and a separate session. Review unowned outbox records before explicitly associating them; do not delete them.
6. Enable Shadow in two tabs and confirm one dispatcher, owner-close takeover, offline pause/warning and fresh-quote recovery.
7. Observe Shadow entry → close → persist → calibration intake exactly once, including after refresh/restart.

## Unfinished work — not represented as fixed

- GG-030: durable atomic server risk state across Cloud Run instances; local disk is insufficient for autonomous Live. No new datastore/dependency was added.
- GG-025: paired-leg exit behavior, including partial fills, failed leg exits and restart recovery.
- GG-020: canonical request pacing and measured 429 backoff.
- GG-023: IV solver and contract evaluator expiry fallbacks; the boundary utility fix does not prove actual instrument-master expiry wiring.
- GG-027: live master coverage and scanner integration verification.
- GG-033: mocked browser end-to-end and deployed smoke testing.
- Firestore hydration accumulates all pages in memory; outbox/durable retention policies remain needed without discarding evidence.
- Replay already caps 400 ticks per observation and 500 locally created observations; existing daily exports already have a focused test. Avoid duplicate implementations.

## Readiness

Final code commit `e8eb7ee63935b6905127acfc2436160d159376c8` passed GitHub Quality run **33299310791**: clean Linux installation, typecheck, all 27 suites and production build. Earlier failed runs are retained above as diagnostic history, not current status.

Continue controlled Shadow validation. Autonomous Live is NOT approved. No trades, learning-data deletion, infrastructure upgrade or deployment performed.
