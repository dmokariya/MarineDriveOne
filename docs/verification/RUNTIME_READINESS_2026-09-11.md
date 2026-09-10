# Runtime-Readiness Pass — US Shadow (Paper) Unblock Attempt

- **Date / session**: 2026-09-11 (ET)
- **Deployed commit**: `f8658bf`
- **Environment**: local dev, macOS, Node v22.23.2. **No `.env` file present; no server-side secrets set.**
- **Result**: **BLOCKED** — no live Alpaca Paper session is possible in this environment because
  `ALPACA_API_KEY` / `ALPACA_API_SECRET` (and `TERMINAL_MASTER_HASH`/`TERMINAL_PASSWORD`,
  `MARINEDRIVE_OPERATOR_ALLOWLIST`, `FIREBASE_PROJECT_ID`) are all UNSET.

Nothing in this pass was fabricated. Every live gate is recorded BLOCKED with the exact reason;
only automatic/pure checks that the code can prove without a broker are marked PASS.

## Environment findings (blockers)

1. **No credentials** — `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_ENV`, `ALPACA_DATA_FEED`,
   `TERMINAL_MASTER_HASH`, `TERMINAL_PASSWORD`, `MARINEDRIVE_OPERATOR_ALLOWLIST`,
   `FIREBASE_PROJECT_ID` are all unset. No `.env` file exists.
2. **Stale running server** — a server on `:3000` responds `{"status":"ok","mode":"full-stack"}`
   to `/api/health`, but `/api/auth/status` and `/api/alpaca/config` return
   `404 {"success":false,"message":"API route not found on this deployment."}` — the running
   process predates the current routes and must be **rebuilt + restarted** before any live check.

## Gate-by-gate status (in dependency order)

| # | Gate | Result | Reason |
|---|---|---|---|
| 1 | Account + auth (GG-MD-SEC-004) | **BLOCKED** | No `TERMINAL_MASTER_HASH`/`TERMINAL_PASSWORD` → terminal auth fail-closed (503); no `MARINEDRIVE_OPERATOR_ALLOWLIST` → no operator can mint a session. Fail-closed behavior is unit-verified, but a live Google sign-in + `/api/alpaca/account` ACTIVE check is impossible. |
| 2 | Market session/clock (GG-MD-CLK-001) | **CODE_FIXED_UNVERIFIED** | Pure ET logic PASSES (DST 60m offset, weekend/Christmas CLOSED, 30-entry cache bound). Live `/v2/clock` match is not yet observed (no Alpaca). |
| 3 | Equity feed (GG-MD-WS-002, GG-MD-FEED-002) | **BLOCKED** | No Alpaca creds → no live stream. Pure protocol (array-frame parse, auth FSM, monotonic, coalesce) and trust-gate (INDICATIVE/stale/crossed rejected) PASSES; live auth/acks/timestamps unobserved. |
| 4 | Option contracts + market data (GG-MD-OPT-001, GG-MD-FEED-002) | **BLOCKED** | No Alpaca creds. OCC parse/build round-trip + display-vs-ID separation PASS; live contract fetch unobserved. |
| 5 | Paper order round-trip (GG-MD-ORD-001) | **BLOCKED** | No Alpaca creds + requires operator action. Paper-only assertion and idempotent attempt-id PASS; live order/reconcile/restart unobserved. |
| 6 | Learning integrity (GG-MD-DATA-002) | **BLOCKED** | No `FIREBASE_PROJECT_ID`/Google sign-in. Trusted-counter purity (`isTrustedLearningOutcome`) PASSES at unit level (GGMD-05 auto-verified); a fresh US generation with zero India rows + Firestore continuity requires the live session. |

## Automatic verification results (GG-VERIFY, run 2026-09-11, no credentials)

| Item | Status | Notes |
|---|---|---|
| GG-MD-CLK-001 | FIXED_UNVERIFIED | 3/3 pure checks PASS (ET DST, weekend/holiday, cache bound); live clock match needs operator. |
| GG-029 (auth) | WAITING | fail-closed PASS; deploy-secret + allowlist WAITING (unset). |
| GG-MD-FEED-002 | WAITING | 3/3 trust-gate checks PASS; entitlement-resolved WAITING (no creds). |
| GG-MD-OPT-001 | WAITING | 3/3 OCC checks PASS; contracts-live WAITING (no creds). |
| GG-MD-WS-002 | FIXED_UNVERIFIED | 4/4 protocol checks PASS; live stream needs operator. |
| GG-MD-ORD-001 | WAITING | paper-only + attempt-id PASS; account-active WAITING (no creds). |
| GGMD-05 (shadow exit truth) | **VERIFIED** | 3/3 auto checks PASS — fully automatic. |
| GGMD-07 (basket durability) | **VERIFIED** | 2/2 auto checks PASS — fully automatic. |
| GGMD-03 (risk admission) | FIXED_UNVERIFIED | clean-state + reduce-only PASS; halt-at-boundary needs runtime. |

## Operator unblock steps (to re-run this pass for real)

1. Create `.env` from `.env.example` with real values:
   - `ALPACA_API_KEY`, `ALPACA_API_SECRET` (Paper), `ALPACA_ENV=PAPER`, `ALPACA_DATA_FEED=IEX`
   - `TERMINAL_MASTER_HASH` (or `TERMINAL_PASSWORD`) + `MARINEDRIVE_OPERATOR_ALLOWLIST=<your google email>`
   - `FIREBASE_PROJECT_ID` (match the Firebase project for Google ID-token audience)
2. `npm run build` then restart the server from the fresh `dist/server.cjs` (kills the stale `:3000` process).
3. During US market hours, sign in with the allowlisted Google account and re-run this checklist against
   the live endpoints — then move each row in `docs/READINESS_CHECKLIST.md` from BLOCKED to RUNTIME_VERIFIED
   only when its named evidence actually passes.

## Hard invariants held

- Live trading stays DISABLED (paper-only, `ALPACA_ENV` unset → `isPaper`); no gate weakened to force a pass.
- No fills/timestamps/depth fabricated; missing data reported BLOCKED, not synthetic.
