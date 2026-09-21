# Flicker / Error Evidence Report — 2026-09-21

Local (US/Alpaca) run. Purpose: capture hard evidence for the reported "flickering"
and the Alpaca error storm, record the root causes, and list the fixes applied.

> Reporting only. This file contains no secrets, tokens, or account identifiers.

## 1. Where the evidence lives

| Artifact | Producer | Content |
|---|---|---|
| `data/regression_errors.jsonl` | `src/utils/regressionLogger.ts` → `POST /api/server/regression-errors`; server 5xx auto-captured in `server.ts:196`; store `server/regressionErrorStore.ts` | NDJSON, token-redacted, last 500 returned |
| `data/runtime_crashes.jsonl` | `server/routes/diagnosticRoutes.ts` (pre-mount / ErrorBoundary, sendBeacon) | Not present this run (no pre-mount crash) |
| `docs/FLICKER_EVIDENCE_2026-09-21.md` | this file | summarized findings |
| Data Logbook → **Regression Errors** tab | `src/components/RegressionErrorsPanel.tsx` | UI view of the last 100 |
| `PROJECT_LEDGER.md` | handoff | GG-MD-BOOT-001/002/003/004 |

New this phase: `src/utils/uiStability.ts` (wired in `src/main.tsx`) records a
bounded `BROWSER` WARNING when the page reloads ≥3 times in 15s, tagged with the
load reason (`self-heal-reload`, `cache-reset-reload`, `reload`, `navigate`).

## 2. Snapshot (as of 2026-09-21T13:10:56Z)

- Total records: **986** — `SERVER` 982, `BROWSER` 4.
- Window: first 2026-09-16T13:44Z → last 2026-09-21T13:10Z.
- Server 5xx by route:

  | Route | Count |
  |---|---|
  | `GET /api/alpaca/positions` | 387 |
  | `GET /api/alpaca/account` | 377 |
  | `GET /api/alpaca/orders` | 148 |
  | `GET /api/alpaca/quotes` | 66 |
  | `GET /api/alpaca/historical` | 4 |

  Mix of HTTP 502 (broker rejected) and 503 (credentials not configured). This is
  the poller storm described in §3; it is a **symptom of invalid/mismatched
  Alpaca keys**, not the flicker itself.

- Browser reload-loop warnings (4), all identical shape:

  ```
  2026-09-21T13:06:01Z  WARNING  UI reload loop detected: 3 page loads within 15s
  2026-09-21T13:06:37Z  WARNING  UI reload loop detected: 3 page loads within 15s
  2026-09-21T13:07:24Z  WARNING  UI reload loop detected: 3 page loads within 15s
  2026-09-21T13:08:46Z  WARNING  UI reload loop detected: 3 page loads within 15s
    reason: reload; path: /
  ```

- No `data/runtime_crashes.jsonl` → the ErrorBoundary did not record a render crash.

## 3. Root causes

### RC-1 — Reload flicker: Vite HMR full reloads (environment)
`vite.config.ts:45-51` only disables HMR/file-watching when `DISABLE_HMR=true`.
It was not set, so every source edit triggered a Vite full page reload. The
warnings above (`reason: reload`) match this exactly. **Fix:** run local dev with
`DISABLE_HMR=true`.

### RC-2 — Re-render/request churn: unstable callback in the header effect (code)
`AlpacaConnectionHeader` polls `/api/alpaca/config` + `/api/alpaca/account`. Its
`fetchStatus` was `useCallback(..., [onTriggerFeedback])` and the polling effect
depended on `[fetchStatus]`. `onTriggerFeedback` is an inline arrow from
`App.tsx` (`triggerUserFeedback`, `App.tsx:159`), so its identity changed on
**every App render**. Result: on every render the effect tore down, re-ran the
immediate `fetchStatus()`, and reset the 30s interval before it could elapse —
producing continuous fetch + `loading`/`account` state churn (visible flicker)
and the 5xx storm above. **Fix:** hold the callback in a ref
(`onTriggerFeedbackRef`) and make `fetchStatus` stable (`[]` deps), matching the
pattern already used in `TerminalSecurityLock`.

### RC-3 — Auth re-lock loop (code, previously fixed)
A pre-sign-in 401 from `/api/alpaca/account` (header mounts behind the lock
screen) unconditionally cleared the freshly-minted session, bouncing the operator
back to the lock screen. Fixed in GG-MD-BOOT-002 (`sentAuth` guard in
`apiClient.ts` + `AlpacaConnectionHeader`).

### RC-4 — Evidence-isolation bug (code, previously fixed)
`server/credentialStore.ts` hardcoded `process.cwd()/data` for
`alpaca_credentials.json`, ignoring `MARINEDRIVE_DATA_DIR`, so the repo's saved
creds leaked into isolated tests. Fixed to use canonical `getMarineDriveDataDir()`.

## 4. The "two different toggle looks" (red vs orange)

There are **two separate components** that label the active book, and they used
different rules:

- `src/components/TerminalHeader.tsx:87` — `brokerIsPaper ? '🟠 LIVE-API (PAPER)' : '🔴 LIVE ALPACA'` (account-aware).
- `src/components/WorkspaceNavBar.tsx:469` — `tradingMode === 'LIVE' ? '🔴 LIVE ALPACA' : '🟢 SHADOW PAPER'` (mode-only, ignored the paper account).

So while in LIVE mode on a **PAPER** Alpaca account, both were visible at once
and contradicted each other: header said "🟠 LIVE-API (PAPER)", the nav bar said
"🔴 LIVE ALPACA". This was not itself a flapping bug, but the contradiction became
obvious during the RC-1/RC-2 flicker. **Fix:** `WorkspaceNavBar` now takes
`brokerIsPaper` and renders "🟠 LIVE-API (PAPER)" for a paper account.

## 5. Fixes applied in this phase

| Fix | File |
|---|---|
| Header polling decoupled from unstable callback | `src/components/AlpacaConnectionHeader.tsx` |
| Paper-aware active-book label (consistency) | `src/components/WorkspaceNavBar.tsx`, `src/App.tsx` |
| Reload-burst evidence capture | `src/utils/uiStability.ts`, `src/main.tsx` |
| Local dev run with HMR/file-watch off | run with `DISABLE_HMR=true` |

## 6. How to re-collect / verify

1. Run: `DISABLE_HMR=true npm run dev` (this report's server ran on port 3002).
2. Reproduce the issue, then read `data/regression_errors.jsonl` or open
   Data Logbook → **Regression Errors**.
3. A persistent reload loop now emits `UI reload loop detected … reason: <x>`.
4. Server 5xx are captured automatically with route + status.

## 7. Open / caveats

- The 5xx storm stops only when valid, environment-matched Alpaca keys are saved
  (PAPER key with `ALPACA_ENV=PAPER`, LIVE key with `ALPACA_ENV=LIVE`). The code
  now pins `ALPACA_ENV` to the verified key (GG-MD-ALP-CRED-002), but the
  credentials themselves must still be correct.
- This report is evidence, not proof of correctness. Runtime confirmation of the
  flicker fix requires observing the local app after a hard refresh.

## 8. Shadow activation (2026-09-21T13:26Z)

Readiness confirmed against the running server (port 3002):

- Alpaca PAPER account `/v2/account` → **200**; market data IEX → **200**.
- Options entitlement probe `feed=opra` → **200** (OPRA entitled); server reports
  `optionEntitlement: OPRA`.
- Server `/api/alpaca/config`: `env=PAPER`, `paper=true`, `credentialSource=DURABLE`,
  `dataFeed=IEX`, `feedTier=IEX_FREE`.
- Market clock: `is_open=false`, next open 09:30 ET (13:30Z).

Action taken: set server AutoTrader desired-state to **RUNNING / SHADOW** via
`POST /api/autotrader/state` (terminal-authenticated, operator attributed).
Observed `actual=RUNNING`, `effectiveMode=SHADOW`, `cycleCount` advancing 1→4,
`positions=1`, `pendingOrders=12`, `reconciliationClean=true`, `liveArmActive=false`.

Errors since the 13:14Z restart: **1** transient `HTTP 502 GET /api/alpaca/account`
at 13:23:11Z; the same endpoint returned **200** immediately after. No reload-loop
warnings.

