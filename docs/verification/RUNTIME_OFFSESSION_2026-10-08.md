# Runtime verification — off-session checks (2026-10-08)

Revision: `b3088ea`. Environment: local production daemon `com.marinedrive.terminal`
(`NODE_ENV=production`, `MARINEDRIVE_LOCAL_SINGLE_INSTANCE=true`, port 3002). US
regular session **closed** during inspection; no browser attached. No orders placed.

## R3 (partial) — browser-closed continuity

- **Scenario:** no MarineDrive browser session open; observe server-owned executor.
- **Method:** captured log line/executor-cycle counts, waited a bounded interval, recaptured.
- **Observed:** over 90s the out-log grew and the server executor emitted a new cycle
  (`Server Executor` lines 1516 → 1517); `/api/autotrader/status` returns **HTTP 401**
  (up + auth-gated); `/api/health` returns `{"status":"ok"}`.
- **Result:** PASS (partial) — server cycles continue with no browser.
- **Still pending:** sleep/wake `wakeRecovery` behaviour requires the operator to
  suspend/wake the laptop; requires a recorded hardware observation.

## R5 — broker HTTP 429

- **Scenario:** scan current logs for sustained rate-limit responses.
- **Observed:** the only `429` matches are LITE cycle counters (`cycle 1429`/`2429`),
  **not** HTTP 429. No `rate limit`/`too many requests` in out/err logs this window.
- **Result:** NOT REPRODUCED in this window (the transient R5 observation was not
  sustained). Requires a live Paper polling session to attribute endpoint/rate.
- **Note:** `/api/autotrader/status` 401 confirms protected endpoints behave correctly.

## DR — backup + restore (non-destructive)

- **Method:** `npm run backup`; then `npm run restore -- --restore-latest --data-dir <temp>`
  into an isolated temp directory (live data untouched).
- **Observed:** snapshot `20261007-234517-1-manual` written; verify OK
  (mismatches=0, missing=0, `sqlite=true`), 37 files, 10 snapshots retained. Restore
  into temp wrote 37 files; **no credential/token/lease/owner files restored** (as
  designed).
- **Result:** PASS. `docs/BACKUP_RESTORE.md` procedure honoured.
- **Caveat:** restoring the snapshot reproduces the SQLite/mirror divergence below.

## Not executed here (operator + market session required)

- **R1 / R2** — controlled Alpaca **Paper** option round-trip and evidence→learning
  chain. Needs the operator at the terminal during US RTH (R2 also runtime-validates
  the committed option sizing / partial-fill / exit-pricing fixes).
- **R4** — CAS coverage 15:00–15:55 ET.
- **R6** — forward evidence over a long horizon.
- **Alert delivery** — needs an authorised destination.
