# MarineDrive Runtime Readiness Checklist

**Current runtime snapshot (observed 2026-10-06, local dev):** Alpaca server credentials configured (`hasCredentials=true`, feed IEX, OPRA entitled); REST quotes trusted (`ALPACA_LIVE`) and hundreds of verified SHADOW outcomes recorded; market-data WS `WS_CONNECTED`/`STREAMING`; server executor looping; SHADOW book auto-entering and auto-exiting (incl. illiquid options via fresh OPRA NBBO). Matrix rows below remain as recorded formal status until their `docs/verification/` evidence is captured.

## Capability readiness matrix (split, never one merged flag)

Each capability has its own independent state. Status is one of: `PENDING` | `CODE_FIXED_UNVERIFIED` | `RUNTIME_VERIFIED` | `BLOCKED` (missing live prerequisite — see record for the exact reason) | `N/A`. Update rows only when their named runtime evidence is recorded (see record template below).

| Capability | Status | Owning item | Runtime evidence needed |
|---|---|---|---|
| Build / type safety | CODE_FIXED_UNVERIFIED | GG-MD-TS-001 | `tsc` 0 errors, `npm run build` both bundles, clean `npm ci` |
| Authentication (terminal + broker) | PENDING | GG-MD-SEC-004 | Google-only terminal auth + `MARINEDRIVE_OPERATOR_ALLOWLIST`; Alpaca auth success; terminal auth on every route. Local Google sign-in observed; needs recorded runtime evidence |
| Account inspection | BLOCKED | GG-ORD | No ALPACA_API_KEY/ALPACA_API_SECRET; `/api/alpaca/account` shows ACTIVE Paper, buying power, gates |
| US calendar / session (ET clock) | CODE_FIXED_UNVERIFIED | GG-MD-CLK-001 | Pure ET/DST/holiday/cache verified; live `/v2/clock` match still unobserved |
| Equity HTTP data | BLOCKED | FEED-001 | No Alpaca creds; snapshot quotes fresh, provenance correct, off-hours labelled |
| Equity WebSocket data | BLOCKED | GG-MD-WS-002 | No Alpaca creds; stream authenticates, acks symbols, timestamps advance |
| Option contracts (discovery) | CODE_FIXED_UNVERIFIED | GG-MD-OPT-001 | OCC parser verified; contract discovery live (creds configured, OPRA entitled) — recorded runtime evidence of a fresh contract fetch still pending |
| Option market data | BLOCKED | GG-MD-FEED-002 | No Alpaca creds; OPRA vs INDICATIVE distinguished; fail-closed when unentitled |
| Shadow execution | BLOCKED | GG-MD-WS-002 | Blocked by WS+HTTP gates (no creds); genuine entry/exit evidence only |
| Alpaca Paper orders | BLOCKED | GG-MD-ORD-001 | No Alpaca creds + operator action; controlled Paper round-trip, reconciled, flat exit |
| Reconciliation | BLOCKED | GG-MD-ORD-001 | No live order; no orphan/phantom/qty/fill mismatch across restart |
| Learning eligibility | CODE_FIXED_UNVERIFIED | GG-MD-DATA-002 | Trusted-counter purity verified (GGMD-05 auto-verified); fresh US generation + Firestore continuity need live session |
| Deployment | PENDING | GG-MD-RUN-001 | Local server restarted 2026-10-06 from current `main` (creds restored, WS connected, executor looping); a Cloud Run deployment verification record is still required |
| Live trading (real orders) | CODE_FIXED_UNVERIFIED | GG-MD-GATE-001 | The artificial policy block was removed (2026-09-18): live placement is enabled but **arm-gated** by the deliberate `ARM LIVE → CONFIRM LIVE` flow. The arm is in-memory + expiring (default 5 min) and is never persisted, so a restart always lands SHADOW-safe. `/api/alpaca/order` and `/api/alpaca/cancel` require an active arm and return `LIVE_NOT_ARMED` otherwise; every genuine gate (operator auth, account gate, server risk admission, quote trust, reconciliation, kill switch) is unchanged. Needs deployed proof: arm, place one controlled live order, confirm expiry auto-disarms. |

## Runtime evidence record (required per check)

Every runtime check record must capture: deployment version/commit · Paper vs Live endpoint · feed tier (IEX/SIP/OPRA) · test date + ET session · symbols tested · expected result · observed result · relevant sanitized diagnostic identifiers · pass/fail + remaining uncertainty. Records live under `docs/verification/` (one file per item) and are the only thing that moves a row above from `PENDING` to `RUNTIME_VERIFIED`.

## Full-auto Shadow

- [ ] Sign in with Google and confirm Firestore write → read → refresh/restart → read continuity.
- [ ] Connect Alpaca Paper during market hours and confirm `ALPACA_LIVE` with fresh timestamps.
- [ ] Confirm official instrument master is loaded and coverage report includes every configured category.
- [ ] Confirm selected contracts have genuine LTP, bid, ask, executable-side depth, lot size, volume and OI where required.
- [ ] Start Shadow autotrading and observe at least one genuine entry without synthetic execution data.
- [ ] Let the position close normally and confirm one exit record with bid/ask, costs, slippage and reason.
- [ ] Refresh/restart and confirm the outcome persists exactly once.
- [ ] Confirm Learning Health moves the record through executed → closed → verified → calibration eligible.
- [ ] Confirm rejected, stale, fallback, manual and incomplete observations remain excluded from calibration.
- [ ] Capture date, deployed revision and redacted evidence before marking GG-003/GG-004 verified.

## Learning maturity

- [ ] Preserve broad Shadow exploration across configured instruments, directions, expiries, strategies and regimes.
- [ ] Review coverage gaps rather than optimizing recent win rate.
- [ ] Reach 30 trusted AUTO outcomes before preliminary comparison.
- [ ] Reach approximately 100 representative trusted AUTO outcomes before a Live maturity decision.
- [ ] Review sample size, out-of-sample warnings, costs, slippage and exclusion counts.
- [ ] Archive or quarantine questionable legacy evidence; do not delete it before export.

## Cloud Run and Firebase

- [ ] Confirm Google sign-in uses the intended Firebase project and user-scoped rules.
- [ ] Confirm Firestore works after Google sign-in; Firebase Anonymous Auth is not required when Google sign-in is the intended private identity path.
- [ ] Confirm Firestore continuity and pending outbox flush after sign-in.
- [ ] Confirm required Cloud Run secret variable names without displaying their values.
- [ ] Confirm production refuses protected operations when terminal secrets are absent.
- [ ] Confirm risk state survives a Cloud Run restart and does not diverge across instances.
- [ ] Confirm one ET market-close EOD snapshot is produced and remains idempotent across refresh/restart.
- [ ] Confirm logs, collections and exports remain within retention limits.
- [ ] **REQUIRED when deploying to Cloud Run: run `--min-instances=1` with CPU always allocated (no scale-to-zero, no CPU throttling).** The server-owned AutoTrader executor runs inside the server process; scale-to-zero or a throttled CPU silently stops server-side cycles with the browser closed (verified failure mode 2026-09-30: cycles stopped, no new outcomes). The browser being open does NOT keep the executor alive.

## Local always-on (macOS)

- [x] Local run kept alive by a launchd agent `com.marinedrive.terminal` (KeepAlive, `RunAtLoad`, `ThrottleInterval 10s`) wrapping the server in `caffeinate -s -i` so idle system sleep cannot suspend the executor. Logs: `~/Library/Logs/MarineDrive/terminal.{out,err}.log`. Verified 2026-10-02: killing the node child respawned it healthy on `:3002`; `pmset -g assertions` shows `caffeinate` holding `PreventSystemSleep`/`PreventUserIdleSystemSleep`.
- [ ] Local reliability caveat: the agent survives crashes and idle sleep, but a full reboot requires the user to be logged in (LaunchAgents run per-user, not at the login window). `caffeinate -s` immunity depends on AC power.

## Before any Live autotrading

- [ ] GG-028 risk-route authentication is verified in deployment.
- [ ] GG-029 production secret fail-closed behavior is verified.
- [ ] GG-030 durable kill-switch/daily-loss state is verified across restart and multiple instances.
- [ ] Broker reconciliation reports no orphan, phantom, quantity, fill or status mismatch.
- [ ] Emergency stop cancels pending orders and squares off intended positions in a supervised drill.
- [x] N/A (US/Alpaca): there is no registered-IP allowlist — Alpaca REST requires no Cloud Run egress IP registration. (Legacy Zerodha/Kite item; no action.)
- [ ] Daily loss circuit breaker and restart recovery are observed in the deployed environment.
- [ ] Minimum-size supervised Live pilot is explicitly approved and compared against Alpaca fills + the canonical server LIVE book (`/api/alpaca/live-book`).
- [ ] **Alpaca asset metadata gate (MD-ASSET-01)**: wire `GET /v2/assets` fields as a hard LIVE gate — reject orders whose `status !== 'active'` or `tradable === false`; require `easy_to_borrow`/`shortable` before any short sell; validate `min_order_size`/`min_trade_increment` and `fractionable` before placing equity orders. (Shadow already uses `tradable` filtering via `server/serverAssetProvider.ts`; the live gate is not yet wired.)

## Evidence record template

```text
DATE/TIME ET:
DEPLOYED COMMIT:
ENVIRONMENT:
CHECK:
RESULT: PASS | FAIL | BLOCKED
REDACTED EVIDENCE LOCATION:
FOLLOW-UP LEDGER ID:
```

## Operational Cautions & Constraints (with Technical Reasons)

1. **Runtime Node >=22 Requirement**
   - **Caution**: The build and runtime environments MUST use Node.js >= 22 (as declared in `package.json` `"engines": { "node": ">=22" }`).
   - **Reason**: Dependencies including Tailwind CSS v4 (`@tailwindcss/oxide`) and modern Vite plugins compile against Node 20+ native C/Rust bindings; running under Node 18 results in native binding resolution failures.

2. **In-Memory Bounded Retention (Free-Tier Stability)**
   - **Caution**: All in-memory structures (sliding-window rate limiters, opportunity replay buffers, telemetry caches, offline retry outbox) must enforce explicit maximum capacity limits with oldest-entry eviction.
   - **Reason**: Container memory on the Cloud Run free tier is constrained (~512MB/1GB). Unbounded Maps keyed by client IP or unevicted trade ticks will cause progressive memory leaks and ungraceful container crashes.

3. **Execution Independence from Observability & Persistence**
   - **Caution**: Active order execution, risk gating, and position exit logic must NEVER await, block on, or fail due to errors in OpenTelemetry exporters, Firestore writes, learning pipeline generation, or UI telemetry logs.
   - **Reason**: Market orders and emergency stops must execute within millisecond budgets. External network timeouts or cloud quota exhaustion must not delay capital-protecting actions.

4. **Futures vs Equity/Option Execution Scope (US/Alpaca)**
   - **Caution**: US equities and OCC options (calls/puts) execute in Shadow/Live; futures are discovery/coverage-only.
   - **Reason**: Futures execution requires multi-leg contract specifications, distinct margin models, and settlement/rollover logic beyond the current equity/option safety boundary.

5. **Rate Limiting on Research & Observability Endpoints**
   - **Caution**: `/api/observability/health` (10 req/min) and `/api/evidence/regime-matrix` (30 req/min) must enforce sliding-window IP rate limiting.
   - **Reason**: Protects server resources from polling loops, script scraping, and denial-of-service exhaustion on public routes.

## Shadow-breadth + execution-independence (user action required)

- [ ] **GG-034 Hydration Bound Verification**: Confirm in browser DevTools / server logs that Firestore collection hydration caps at 1000 items per collection and 5000 items globally, with retry outbox capped at 300 entries.
- [ ] **GG-005 Shadow Sample Progress Verification**: Hit `/api/evidence/shadow-sample-progress` with terminal auth or check UI header counter; observe trusted AUTO count incrementing towards preliminary target (30) and maturity target (100) with honest exclusion categorization.
- [ ] In an isolated checkout run `npm ci` then `npm run build` under Node 22 (`/opt/homebrew/opt/node@22/bin/node`). RESOLVED 2026-09-01: build passes under Node 22 (verified, exit 0, both bundles).
- [ ] Shadow-run a fresh expiry signature; confirm the expired setup does not trade and does not re-fire every refresh cycle.
- [ ] While a Shadow position exits, watch the terminal log for `[ExecutionBoundary] Non-trading evidence failure` — confirms an evidence/journal failure was contained without blocking or delaying the exit.
- [ ] Confirm Shadow trades still require genuine verified quotes/depth and produce complete entry/exit proof (no synthetic-volume inflation of `VERIFIED_SHADOW`).
- [ ] Maintain futures decision: index/stock futures quote coverage reported as discovered in candidate universe, with execution intentionally deferred.
