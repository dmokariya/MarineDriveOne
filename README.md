# MarineDriveOne — 21,284 paper trades, zero live fills, and one clear answer

> A US equities and options terminal built to find out whether an intraday options mechanism had an edge, and to stop when the answer was no.

**Status:** Closed — no deployable edge, shut down 2026-11-18; zero live trades executed

## The problem

Buying US options intraday means paying the spread on entry, the spread again on exit, commission per contract, and theta for every hour the position is held. The broker's P&L screen folds those costs and the strategy result into one number, which is how a losing system can look like a timing problem for months. A spreadsheet built from fills is better, but it usually answers the wrong question: it counts wins, when survival is decided by the ratio between average win and average loss after costs. The person funding the account pays for both mistakes, and the second one — not knowing when to stop — is the expensive one.

## What it is

The US half of a two-market experiment: a fork of an India-focused intraday terminal, retargeted to US equities and options on Alpaca. It scanned a liquid US universe, ranked candidates across 34 strategy versions, executed them in SHADOW against real quotes, and recorded only trades with complete, executable proof. Proven outcomes fed a probability calibration and champion/challenger loop; everything else was stored, tagged and excluded. Two books ran side by side — FULL for exploration, LITE for one isolated policy — plus a server-owned executor, a portfolio risk governor and a kill switch.

The number that matters: **21,284 verified SHADOW outcomes, net −$177,912 simulated, average −0.262R, 46.5% win rate**. Winners averaged +0.54R; losers averaged −1.24R.

### What it proved

- **The loss was in the reward:risk mechanism, not the signals.** At a 46.5% hit rate, a +0.54R winner against a −1.24R loser is negative expectancy before any question of selection. One week in nine was positive; a second book with a different policy (LITE, 500 trades) finished at −$10,206 and −0.412R, accelerating into the final days.
- **The stop was leaking.** Stop-outs averaged **24% worse than their level**, with a tail far beyond it. Options carried 97% of the dollar damage (15,988 trades, −$172,799); equities were also negative at −0.447R, so this was not only a spread problem. The stop was nominally 1R and filled at −1.24R on average, which is a generous reading of one.
- **Every fix that sounded obvious was tested and failed.** Removing fixed targets improved expectancy (−0.392R → −0.217R) while worsening net per trade (−$5.82 → −$8.58). Trading only prior winning buckets was no better than trading everything (−0.265R vs −0.262R), and concentrating made it worse (−0.363R for the top 3). All 12 strategies that passed the out-of-sample scoreboard lost in execution (−0.304R, against −0.171R for the ones that failed it).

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

The decision functions are pure and shared: `src/utils/` holds strategy, gating, sizing and calibration, the server wraps them for unattended cycles and the browser wraps them for manual operation. The server owns the parts a tab cannot: the lease, reconciliation against the broker (`server/livePositionReconciler.ts`), the EOD scheduler, the durable evidence mirror, and the live exit monitor.

The research layer sits beside execution and never inside it: `scripts/edgeReport.ts`, `scripts/decisionResearch.ts`, `scripts/exitAbReport.ts` and `scripts/historicalResearch.ts` are read-only, and none can promote, size or gate a trade.

## Engineering log

**2026-09-02 → 2026-09-08** — Fork, classify, re-target
- Classified every market-dependent module before editing (GG-MD-001: 38 proposed phases compressed into 13), with a data quarantine for the Indian seed set.
- Built the Alpaca adapter with credential custody, OCC option-contract parsing, pagination and tradability, then removed the Zerodha execution path entirely.
- Re-targeted the universe (NIFTY → SPY, BANKNIFTY → QQQ, FINNIFTY → DIA, SENSEX → IWM) across 116 files, with a rupee → dollar and `en-IN` → `en-US` sweep in numbered chunks; replaced Indian statutory costs with a US per-leg fee engine and got TypeScript from 86 errors to 0.

**2026-09-10 → 2026-09-18** — Honesty batch and operator tooling
- Honesty batch: Alpaca-sourced option chains, measured-only execution metrics, US per-leg strangle costs, insufficient-data regime guard; Google-only terminal auth with a shared ET session gate.
- Runtime verification framework with typed recipes, a crash-safe engine and a read-only evidence panel; durable credential vault (Firestore admin + Secret Manager), real live arming, server-owned AutoTrader continuity, alerts, off-hours heartbeat; entry chunk 370 → 137 kB gzip.

**2026-09-19 → 2026-09-25** — Strategy breadth, then the instrument to judge it
- Strategy universe 3 → 12 → 37 with indicator primitives, coverage rotation and evidence-based preference in ranking, then pruning of what never qualified.
- Edge measurement suite: expectancy confidence intervals, concentration, exit efficiency, a pre-registered promotion gate, exact exit counterfactuals, walk-forward.
- Server-owned LIVE core (S1 lease, S2 canonical reconciliation, S3 entry, S4 management), verified Firebase identity as the single private-route authority, and Firestore isolation proven by evaluating the real rules in an emulator.

**2026-09-29 → 2026-10-08** — Broad exploration and durability
- 100-slot broad exploration capacity, OPRA NBBO exits for illiquid SHADOW options, point-in-time cross-sectional peer ranking gated on out-of-sample proof.
- Real-data walk-forward screener with an after-cost model and multi-window train/test; server-side EOD scheduler, compiled local runtime, automatic disaster-recovery snapshots, bounded evidence-mirror retention.
- Wiring audit W1–W8 for edge, wiring and learning integrity; the E1 hydration divergence was documented as an open operator decision rather than smoothed over.

**2026-10-09 → 2026-10-20** — The exit-policy experiment
- `NO_TARGET` SHADOW-only A/B (opt-in, default off), with fixed-target exits switched off on 2026-10-15, exit-path capture, and an exact exit counterfactual to make the comparison auditable.
- Risk-relative win/loss/breakeven labels, per-session trade ceiling, capital-normalized equity sizing, bounded stale-position restore, and live-execution hardening (acceptance is not closure, broker-signed side and size, expired-position reaping, Leave Safe stop-or-flatten); the previously dead audit log and signal telemetry wired and surfaced.

**2026-10-27 → 2026-11-18** — Pre-registered run, verdict, shutdown
- Pre-registered a 10-session SHADOW run (2026-11-02) with a decision rule written before evidence, launchd checkpoints, and no mid-run rule changes.
- Shared-account ownership hardening (2026-11-06): broker positions proven to belong to this app before any desk action, EXTERNAL positions excluded from exits and learning.
- Readouts recorded as they came: `NO_TARGET` (2026-11-09), then the operator-directed 7-bucket rank probe — 43 trades at −0.133R against −0.325R for the rest, better and still negative (2026-11-16). Closed 2026-11-18 with evidence exported, runtime state and services removed.

## Hard problems and how I solved them

- **The fork could have silently broken learning.** The trusted-evidence gate keyed on a literal broker quote-source string; a partial rename would have made it reject every outcome while the app still ran and looked healthy. I renamed it atomically across producers, checkers and tests, then wrote the invariant and the search procedure into `ENGINEERING.md`. Result: the gate kept working through the migration, and the failure mode is documented instead of rediscovered.
- **Two instances, one executor.** On Cloud Run, process-local guards duplicate SHADOW cycles and evidence. `server/executorLease.ts` establishes one leader with an atomic compare-and-set over the durable backend, and fails closed for new entries only — exits and reconciliation keep working when ownership cannot be established. Result: no duplicate cycles, and a halt can always flatten exposure.
- **A shared broker account.** Positions existed in the account that this app did not open. Before any desk action, ownership is now proven and EXTERNAL positions are excluded from exits, reporting and learning. Result: no accidental exit of someone else's position, and no foreign fills counted as evidence.
- **Missing quotes at exit.** The tempting fix is a fallback price, which would fabricate the exact data the experiment depended on. Instead the exit blocks, records why, and the position stays open. Result: 21,284 rows that survived audit, and 121 unverified rows kept out of every figure even though including them would have improved the headline.

## What it cost and what it returned

| | |
|---|---|
| Elapsed | 2026-09-02 → 2026-11-18, 77 days, 358 commits |
| Cash spent | **unknown** — no billing figure in the repo; the postmortem records "the data feed and time" |
| Infrastructure | free tier: no paid database, queue or always-on worker; one Alpaca market-data subscription |
| Live capital and revenue | **$0 committed, $0 returned** — the LIVE book never closed a trade |
| Simulated result | **−$177,912** on 21,284 verified SHADOW outcomes (not cash) |

The −$177,912 is a simulation with executable-side pricing; no dollar left the account. That was the bargain: it bought a measured answer with 77 days and a data subscription instead of buying it with capital. The same ratio applied to a funded account is the loss that did not happen, and the repo does not pretend otherwise about what the number is.

What it returned is decision quality. The answer is not "the strategies needed tuning" or "the market was choppy"; it is that winners at +0.54R cannot pay for losers at −1.24R at a 46% hit rate, and that the 12 strategies which survived out-of-sample screening lost more in execution than the ones that failed. That is a reusable prior about bar-study research and option execution, and it was learned for the price of a data subscription and 77 days. The harness — trust gate, book separation, ownership proof, exit-reason decomposition — is the asset that survives; the P&L conclusion is not a prior for the next system and has to be re-derived.

## What I would do differently

- **Fork first, ask the mechanism question third.** I spent the first three weeks migrating a terminal and the next three adding strategies — 34 of them — when the decisive table, stop-outs at −1.24R against winners at +0.54R, could have been built from 200 trades on one instrument.
- **I put the exit-reason decomposition last.** Four rows explained the entire system, and they should have been the first screen on day one, not the closing exhibit.
- **I treated walk-forward on 5-minute equity bars as out-of-sample evidence for option execution.** They are different instruments with different costs. Twelve "survivors" then losing −0.304R in execution is what that assumption cost.

## Stack

- **Frontend:** React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, lucide-react, motion
- **Server:** Node 22+, Express 4, tsx in development, esbuild-bundled CJS for `npm start`, OpenTelemetry SDK with OTLP exporters
- **Broker and data:** Alpaca trading + market data (REST and WebSocket), OPRA options feed
- **State and storage:** SQLite via sql.js, Firestore (web + admin SDK), Google Cloud Secret Manager, local JSON durable stores
- **Tests:** `node:test` suites driven by `scripts/run-tests.mjs` (284 suites registered at close), `tsc --noEmit` typecheck, GitHub Actions running typecheck → tests → production build on push to `main`
- **Scale at close:** 358 commits, ~135k lines of TS/TSX, 830 tracked files

## Running it

This is an archived private project. It runs, but it has no broker connection, no services and no data — those were removed at shutdown. The evidence archive is the part that still matters.

```bash
npm install
npm run dev                # http://localhost:3002
npm run build              # vite build + esbuild bundle -> dist/server.cjs
npm start                  # node dist/server.cjs
npm test                   # node scripts/run-tests.mjs
npm run lint               # tsc --noEmit
npm run edge-report        # read-only expectancy + concentration report
npm run exit-ab-report     # read-only exit-policy A/B readout
npm run decision-research  # read-only OOS strategy x policy x regime grid
npm run backup             # checksummed durable-state snapshot
npm run restore
```

Configuration comes from the environment; `.env.example` lists every variable with no values. The ones that matter:

- **Broker:** `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_ENV` (paper first), `ALPACA_DATA_FEED`, `ALPACA_SERVER_LIVE_EXITS`.
- **Operator:** `MARINEDRIVE_OPERATOR_ALLOWLIST` (Google accounts allowed to sign in), `TERMINAL_PASSWORD` or `TERMINAL_MASTER_HASH`.
- **Credentials at rest:** `ALPACA_CREDENTIALS_PROJECT`, `ALPACA_CREDENTIALS_SECRET`, `MARINEDRIVE_CREDENTIAL_ENCRYPTION_KEY`, `FIREBASE_PROJECT_ID`.
- **Bounds:** `MARINEDRIVE_EVIDENCE_MIRROR_LIMIT`, `MARINEDRIVE_MAX_SESSION_TRADES`, `MARINEDRIVE_SHADOW_EXIT_POLICY`.
- **Alerts:** `ALERTS_ENABLED`, `TELEGRAM_BOT_TOKEN`, `RESEND_API_KEY`, `ALERT_EMAIL_TO`, `ALERT_COOLDOWN_MS`.

### Reproducing the numbers

`postmortem/evidence/trade_outcomes.csv.gz` holds all 21,405 rows. `postmortem/README.md`, `POSTMORTEM.md` and `EVIDENCE.md` document the method, schema and full tables, and every headline figure reduces to this query:

```bash
gzip -dc postmortem/evidence/trade_outcomes.csv.gz > /tmp/outcomes.csv
sqlite3 /tmp/audit.db -cmd ".mode csv" ".import /tmp/outcomes.csv outcomes" "
SELECT exit_reason, COUNT(*), ROUND(AVG(r_multiple),3), ROUND(SUM(net_pnl_usd),2)
FROM outcomes WHERE trading_mode='SHADOW' AND is_execution_verified=1
GROUP BY exit_reason ORDER BY COUNT(*) DESC;"
```


