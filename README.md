# MarineDriveOne — US options terminal that measured its own negative edge

> An Alpaca-connected US equities and options terminal that ran 21,284 execution-verified Shadow trades, found no deployable edge, and shut itself down rather than buy more evidence.

**Status:** Closed — hypothesis disproven (2026-11-18) · zero live trades executed

## What it is

MarineDriveOne is the US half of a two-market experiment: a fork of an India-focused intraday terminal, retargeted to US equities and options on Alpaca. It scanned a liquid US universe, ranked candidates across 34 strategy versions, executed them in SHADOW against real quotes, and recorded only trades that could be proven — fresh quote, executable-side depth, valid contract quantity, complete entry and exit. Proven outcomes fed a probability calibration and champion/challenger loop; everything else was stored, tagged and excluded.

It ran two separate books (FULL for broad exploration, LITE for an isolated policy), a server-owned executor with a single-leader lease, a portfolio risk governor and kill switch, and a research layer of walk-forward, exit-policy A/B and cross-sectional studies that were never allowed to touch execution.

The verdict is in `postmortem/`: the software worked, the trading did not. The whole lifecycle — 2026-09-22 to 2026-11-17 of recorded outcomes — ended with no live fills and a loss that was structural, not incidental.

## Why I built it

I had already built the Indian version and had a hypothesis I could not test there cheaply: that a broad, verified Shadow sample plus honest exit instrumentation could tell me whether an intraday options mechanism had an edge, before risking capital. The US market gave a cleaner test — one broker, one currency, published fee schedules, OPRA quotes, and a paper environment that behaves like production.

The unknown territory was not "can I build a terminal". It was **how fast can evidence kill an idea, and what does the kill look like?** So the fork was deliberately instrumented for verdicts: pre-registered decision rules, exit-reason decomposition, an out-of-sample scoreboard, and a research runner whose output could not feed back into the thing it was measuring.

### What it proved

- **The loss was in the reward:risk mechanism, not the signals.** Over 21,284 verified SHADOW outcomes (2026-09-22 → 2026-11-17): net **−$177,912**, average **−0.262R**, 46.5% win rate, one positive week out of nine. Winners averaged **+0.54R**, losers **−1.24R** — roughly 1 : 2.3 against, which is negative expectancy before any question of selection.
- **The stop was leaking.** Stop-outs averaged 24% worse than their level, with a tail far beyond it. Options carried 97% of the dollar damage (15,988 trades, −$172,799); equities were also negative (−0.447R), so this was not only an options-spread problem.
- **Every fix that sounded obvious was tested and failed.** Removing fixed targets improved expectancy (−0.392R → −0.217R) while worsening net per trade (−$5.82 → −$8.58). Trading only prior winning buckets was no better than trading everything (−0.265R vs −0.262R) and concentration made it worse (−0.363R for the top 3). All 12 strategies that passed the out-of-sample scoreboard lost in execution (−0.304R, versus −0.171R for the ones that failed it).
- **A second book confirmed it independently.** LITE, with a different policy and its own store, closed 500 trades at −$10,206 and −0.412R, accelerating into the final days.

The reusable result is the method: a negative SHADOW result under executable-side pricing is decisive; a positive one would not have been.

## How it works

```text
Alpaca REST + WebSocket (quotes, bars, contracts, orders)
        │
        ▼
server/adapters/alpacaAdapter.ts ─► server/alpacaQuoteMapping.ts
        │                            server/alpacaProviderProtection.ts (liveness, entitlement)
        ▼
src/utils/quant/signalScanner.ts ─► 34 strategy versions + regime classifier
        │
        ▼
server/entryAdmissionGate.ts   (kill switch, daily loss, desired state — never blocks exits)
server/orderPlacementGuard.ts  (quote / depth / lot / spread gates)
        │
        ▼
executor lease:  server/executorLease.ts  (one leader; exits still run without it)
        │
        ├─ FULL shadow book ──┐
        └─ LITE shadow book ──┤  separately stored, separately reported
                              ▼
        trade evidence (SQLite via sql.js) ─► server/evidenceDurableMirror.ts (bounded Firestore mirror)
                              │
                              ├─► trusted gate: src/utils/shadowEvidence.ts
                              │        (ALPACA_LIVE quote source, freshness, depth, lot)
                              ▼
        calibration ─► champion/challenger ─► research reports (read-only)
```

The decision functions are pure and shared: `src/utils/` holds the strategy, gating, sizing and calibration logic; the server wraps them for unattended cycles and the browser wraps them for manual operation. The server owns the parts a tab cannot: the lease, reconciliation against the broker (`server/livePositionReconciler.ts`), the EOD scheduler, the durable evidence mirror, and the live exit monitor.

The research layer sits beside execution and never inside it: `scripts/edgeReport.ts` (expectancy with confidence intervals, concentration, exit efficiency), `scripts/decisionResearch.ts` (rolling out-of-sample strategy × exit-policy × regime grid), `scripts/exitAbReport.ts`, `scripts/historicalResearch.ts`. All of them are read-only and none can promote, size or gate a trade.

## Engineering log

**2026-09-02 → 2026-09-08** — Fork, classify, re-target
- Classified every market-dependent module before editing (GG-MD-001: 38 proposed phases compressed into 13), with a data quarantine for the Indian seed set.
- Built the Alpaca adapter with credential custody, OCC option-contract parsing, pagination and tradability, then removed the Zerodha execution path entirely.
- Re-targeted the universe (NIFTY → SPY, BANKNIFTY → QQQ, FINNIFTY → DIA, SENSEX → IWM) across 116 files, with a rupee → dollar and `en-IN` → `en-US` sweep in numbered chunks.
- Replaced Indian statutory costs with a US per-leg fee engine, gated order execution on broker kind, and got a green TypeScript baseline (86 → 0 errors) with a deterministic suite.
- Alpaca streaming and protocol work: WebSocket engine, then server-side hardening (auth state machine, array frames, isolation), feed entitlement handling, ET session calendar.

**2026-09-10 → 2026-09-18** — Honesty batch and operator tooling
- Honesty batch: Alpaca-sourced option chains, measured-only execution metrics, US per-leg strangle costs, insufficient-data regime guard; Google-only terminal auth with a shared ET session gate.
- Runtime verification framework with typed recipes, a crash-safe engine and a read-only evidence panel.
- Durable credential vault (Firestore admin + Secret Manager), real live arming, server-owned AutoTrader continuity, Telegram/email alerts, off-hours heartbeat.
- Build work: isolated firebase/react/vendor chunks — entry chunk 370 → 137 kB gzip.

**2026-09-19 → 2026-09-25** — Strategy breadth, then the instrument to judge it
- Strategy universe 3 → 12 → 37 with indicator primitives, coverage rotation, and evidence-based preference in ranking; then pruning of what never qualified.
- Edge measurement suite: expectancy confidence intervals, concentration, exit efficiency, a pre-registered promotion gate, exact exit counterfactuals, walk-forward.
- Server-owned LIVE core (S1 lease, S2 canonical reconciliation, S3 entry, S4 management) plus verified Firebase identity as the single private-route authority.
- Firestore isolation proven by evaluating the real rules in an emulator, not by trusting a config file.

**2026-09-29 → 2026-10-08** — Broad exploration and durability
- 100-slot broad exploration capacity, OPRA NBBO exits for illiquid SHADOW options, point-in-time cross-sectional peer ranking gated on out-of-sample proof.
- Real-data walk-forward screener with an after-cost model and multi-window train/test; strategy walk-forward dashboard.
- Server-side EOD scheduler, compiled local single-instance runtime, automatic disaster-recovery snapshots, bounded evidence-mirror retention.
- Wiring audit W1–W8 for edge, wiring and learning integrity; the E1 hydration divergence was documented as an open operator decision rather than smoothed over.

**2026-10-09 → 2026-10-20** — The exit-policy experiment
- `NO_TARGET` SHADOW-only A/B (opt-in, default off) — fixed-target exits switched off on 2026-10-15 — with exit-path capture and an exact exit counterfactual to make the comparison auditable.
- Risk-relative win/loss/breakeven labels, per-session trade ceiling, capital-normalized equity sizing, bounded stale-position restore.
- Live-execution hardening: acceptance is not closure, broker-signed side and size, expired-position reaping, Leave Safe stop-or-flatten decision.
- Observability the screens had been hiding: the previously dead audit log and signal telemetry wired and surfaced.

**2026-10-27 → 2026-11-18** — Pre-registered run, verdict, shutdown
- Pre-registered a 10-session Shadow run (2026-11-02) with a decision rule written before evidence, launchd checkpoints, and no mid-run rule changes.
- Shared-account ownership hardening (2026-11-06): broker positions proven to belong to this app before any desk action, EXTERNAL positions excluded from exits and learning.
- Readouts recorded as they came: `NO_TARGET` (2026-11-09), the operator-directed 7-bucket rank probe — 43 trades at −0.133R versus −0.325R for the rest, better and still negative (2026-11-16).
- Closed 2026-11-18: evidence exported, runtime state and services removed, postmortem and artifacts archived in `postmortem/`.

## Hard problems and how I solved them

- **The fork could have silently broken learning.** The trusted-evidence gate keyed on a literal broker quote-source string; a partial rename would have made the gate reject every outcome while the app still ran and looked healthy. I renamed it atomically across producers, checkers and tests, then wrote the invariant into `ENGINEERING.md` with the exact search-and-verify procedure. Result: the gate kept working through the migration, and the failure mode is documented instead of rediscovered.
- **Two instances, one executor.** On Cloud Run, process-local guards duplicate SHADOW cycles and evidence. `server/executorLease.ts` establishes one leader with an atomic compare-and-set over the existing durable backend, and fails closed for *new entries only* — exits and reconciliation keep working when ownership cannot be established. Result: no duplicate cycles, and a halt can always flatten exposure.
- **A shared broker account.** Positions existed in the account that this app did not open. Before any desk action, ownership is now proven and EXTERNAL positions are excluded from exits, reporting and learning. Result: no accidental exit of someone else's position, and no foreign fills counted as evidence.
- **Missing quotes at exit.** The tempting fix is a fallback price; that would have fabricated the exact data the experiment depended on. Instead the exit blocks, records why, and the position stays open. Result: 21,284 rows that survived audit, and 121 unverified rows kept out of every figure even though including them would have improved the headline.

## What I would do next

- **Start from one mechanism and two numbers:** median winner R versus median loser R, and realized stop slippage, measured on 200+ trades before a second strategy exists.
- **Validate on the instrument actually traded.** A walk-forward on 5-minute equity bars is not out-of-sample evidence for option execution with spread and theta.
- **Make exit-reason decomposition the first dashboard.** `STOP_LOSS −1.24R` against `TRAILING +0.54R` explained this entire system in one table; it arrived last.
- **Keep the harness, not the hypothesis.** The trust gate, book separation, ownership proof and disposition funnel are reusable. The market conclusion is not a prior for the next system — it has to be re-derived.

## Stack

- **Frontend:** React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, lucide-react, motion
- **Server:** Node 22+, Express 4, tsx in development, esbuild-bundled CJS for `npm start`
- **Broker and data:** Alpaca trading + market data (REST and WebSocket), OPRA options feed
- **State and storage:** SQLite via sql.js, Firestore (web + admin SDK), Google Cloud Secret Manager, local JSON durable stores
- **Observability:** OpenTelemetry SDK with OTLP exporters
- **Tests:** `node:test` suites driven by `scripts/run-tests.mjs` (284 suites registered at close), `tsc --noEmit` typecheck, GitHub Actions running typecheck → tests → production build on push to `main`
- **Scale at close:** 366 commits, ~135k lines of TS/TSX, 839 tracked files

## Running it

This is an archived private project. It runs, but it has no broker connection, no services and no data — those were removed at shutdown. The evidence archive is the part that still matters.

```bash
npm install
npm run dev                # http://localhost:3002
npm run build              # vite build + esbuild bundle -> dist/server.cjs
npm start                  # node dist/server.cjs
npm run start:local        # compiled single-instance runtime (scripts/start-local-prod.sh)
npm test                   # node scripts/run-tests.mjs
npm run lint               # tsc --noEmit
npm run edge-report        # read-only expectancy + concentration report
npm run exit-ab-report     # read-only exit-policy A/B readout
npm run decision-research  # read-only OOS strategy x policy x regime grid
npm run backup
npm run restore
```

Configuration comes from the environment; `.env.example` lists every variable with no values. The ones that matter:

- **Broker:** `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_ENV` (paper first), `ALPACA_DATA_FEED`, `ALPACA_SERVER_LIVE_EXITS`.
- **Operator:** `MARINEDRIVE_OPERATOR_ALLOWLIST` (Google accounts allowed to sign in), `TERMINAL_PASSWORD` or `TERMINAL_MASTER_HASH`.
- **Credentials at rest:** `ALPACA_CREDENTIALS_PROJECT`, `ALPACA_CREDENTIALS_SECRET`, `MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY`, `FIREBASE_PROJECT_ID`.
- **Bounds:** `MARINEDRIVE_EVIDENCE_MIRROR_LIMIT`, `MARINEDRIVE_MAX_SESSION_TRADES`, `MARINEDRIVE_SHADOW_EXIT_POLICY`.
- **Alerts:** `ALERTS_ENABLED`, `TELEGRAM_BOT_TOKEN`, `RESEND_API_KEY`, `ALERT_EMAIL_TO`, `ALERT_COOLDOWN_MS`.

The remaining optional channel and telemetry variables (`OTEL_*`, webhook addresses, `PORT`) are documented in the same file.

### Reproducing the numbers

The database was deleted after export; every figure in the postmortem can be re-derived from the archive:

```bash
gzip -dc postmortem/evidence/trade_outcomes.csv.gz > /tmp/outcomes.csv

sqlite3 /tmp/audit.db <<'SQL'
.mode csv
.import /tmp/outcomes.csv outcomes
SQL

sqlite3 /tmp/audit.db "
SELECT exit_reason, COUNT(*), ROUND(AVG(r_multiple),3), ROUND(SUM(net_pnl_usd),2)
FROM outcomes WHERE trading_mode='SHADOW' AND is_execution_verified=1
GROUP BY exit_reason ORDER BY COUNT(*) DESC;"
```

Start with `postmortem/README.md`, then `POSTMORTEM.md`, then `EVIDENCE.md` (methodology, integrity rules, full tables).


