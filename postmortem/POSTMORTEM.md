# MarineDriveOne — Postmortem

**Status:** closed
**Closed on:** 2026-11-18
**Operating period:** 2026-09-22 → 2026-11-17 (US equities/options, Alpaca, Shadow + paper)
**Final verdict:** the app was a working research and execution instrument with **no deployable edge**. It was shut down before any live capital was committed.

---

## 1. Summary

MarineDriveOne was a US/Alpaca remix of GoldenGate: a terminal that scanned US equities and options, generated strategy signals, executed them in SHADOW (and optionally paper/live through Alpaca), recorded verified trade evidence, and fed outcomes into a learning/calibration loop.

It worked as software. It did not work as a trading system.

Across **21,284 execution-verified SHADOW outcomes**:

| Metric | Value |
|---|---|
| Net simulated P&L | **−$177,912** |
| Average R per trade | **−0.262** |
| Win rate | 46.5% |
| Average winner | +$23.77 |
| Average loser | −$36.32 |
| Positive weeks | 1 of 9 (W38, +$916, 2.4% of the sample) |
| LIVE closed trades | **0** |

The loss was broad, persistent, and structural — not a bad week, a bad symbol, or a bug.

---

## 2. What was built

- **Signal layer:** 34 strategy versions across trend, mean-reversion, breakout, order-flow and options-flow families; 5m candle pipeline; regime classification (`BULLISH_TREND`, `BEARISH_TREND`, `CHOPPY_SIDEWAYS`, `HIGH_VOLATILITY`, `UNKNOWN`).
- **Execution layer:** server-owned executor (single-leader lease), SHADOW and LIVE arms, portfolio risk governor, kill switch, daily loss limits, reconciliation.
- **Two shadow books:** FULL (broad exploration) and LITE (isolated research book), both using real Alpaca quotes.
- **Evidence layer:** SQLite outcome store with execution-proof fields, `ALPACA_LIVE` quote-source verification, freshness/depth gates, trusted-learning eligibility, durable mirror, backups.
- **Learning layer:** probability calibration, shadow sample progress, champion/challenger evaluation, walk-forward and decision-grade research runners.
- **Operations:** EOD reports, learning scheduler, telemetry, diagnostics, launchd daemon with keep-alive, hourly backups, runtime verification recipes.

This was substantial, careful engineering. The failure was in the market, not the build.

---

## 3. Timeline

| Date | Event |
|---|---|
| 2026-09 | Fork from GoldenGate; US/Alpaca migration; evidence markers renamed to `ALPACA_LIVE` |
| 2026-09-22 | First verified SHADOW outcome |
| 2026-10-08 | Full-app edge/wiring audit; 246 tests green |
| 2026-10-15 | Exit-policy A/B flipped to `NO_TARGET` (fixed-target exits disabled) |
| 2026-10-16 | Decision-grade research runner: 18 PASS strategy×policy combos |
| 2026-11-06 | Shared-account ownership hardening (EXTERNAL positions excluded) |
| 2026-11-13 | Last full trading week; weekly net −$45,231 |
| 2026-11-16 | Operator-directed probe: 7 rank-boosted buckets; portfolio P&L strip |
| 2026-11-17 | Last recorded outcome |
| 2026-11-18 | App closed; services, backups and runtime state removed |

---

## 4. What the evidence showed

### 4.1 The loss is structural, not random

Lifetime by exit reason:

| Exit | n | Avg R | Net |
|---|---|---|---|
| TRAILING_STOP_HIT | 7,719 | **+0.536** | +$188,877 |
| TARGET_HIT | 225 | +1.170 | +$9,141 |
| TIME_STOP_EXPIRED | 4,672 | −0.007 | −$4,801 |
| STOP_LOSS_HIT | 7,699 | **−1.244** | **−$369,123** |

The system produced winners — about 46% of trades — but a winner returned **+0.54R** while a loser cost **−1.24R**. That is roughly **1 : 2.3 against**, and no amount of trade selection fixes a ratio like that.

### 4.2 The stop was leaking, not just losing

The hard stop was set at about 1R, but realized stop-outs averaged **−1.24R**, with a tail as bad as −74.97R. That 24% overshoot is slippage through the stop on wide option spreads, plus gap-through events. The stop was simultaneously too tight (triggering often) and not protective (filling worse than its level).

### 4.3 Options carried almost all of the damage

| Instrument | n | Avg R | Net | Win rate |
|---|---|---|---|---|
| OPTION | 15,988 | −0.201 | −$172,799 | 48.8% |
| EQUITY | 5,296 | −0.447 | −$5,113 | 39.4% |

Options were 97% of the dollar loss. Entries filled at the ask and exits at the bid, so every round trip started underwater by part of the spread. Options also drove the tail: the largest single loss was a stop-out that filled far past its level.

### 4.4 Every week except the first was negative

| Week | n | Net | Avg R |
|---|---|---|---|
| W38 | 229 | +$916 | −0.230 |
| W39 | 626 | −$3,088 | −0.475 |
| W40 | 2,389 | −$11,504 | −0.319 |
| W41 | 1,750 | −$12,721 | −0.430 |
| W42 | 4,046 | −$27,545 | −0.175 |
| W43 | 2,673 | −$19,167 | −0.242 |
| W44 | 2,970 | −$35,128 | −0.227 |
| W45 | 4,881 | −$45,231 | −0.233 |
| W46 | 1,720 | −$24,443 | −0.320 |

Note that average R was *slightly* better in the later weeks (−0.23 vs −0.32) while dollar losses grew, because volume and option premium at risk grew. The engine was becoming better at losing the same percentage on more money.

### 4.5 The LITE book confirmed it independently

LITE (separate policy, separate store, 500-trade rolling cap):

| Metric | Value |
|---|---|
| Closed trades | 500 |
| Net | −$10,206 |
| Avg R | −0.412 |
| Win rate | 41.4% |
| Daily: Nov 13 / 16 / 17 | −$1,764 / −$3,322 / −$5,120 |

A different policy, a different book, the same result — and accelerating.

### 4.6 Zero live proof

The LIVE book never closed a single trade. There is no live fill, no live slippage measurement, and no live P&L. Every conclusion here is from SHADOW simulation with executable-side pricing. That is enough to reject an edge; it would not have been enough to confirm one.

---

## 5. Everything that was tried

| Attempt | Hypothesis | Result |
|---|---|---|
| Fixed 1R/2R targets | Let winners run to a target | Target reached in only 225 of 21,284 trades; caps winners early |
| `NO_TARGET` exit policy | Removing targets would improve expectancy | Avg R improved −0.392 → −0.217, but net per trade worsened −$5.82 → −$8.58; still negative |
| `TIME_STOP` / `TRAIL_MFE` variants | Study-best policy on real bars | Implemented and tested; the bar-study edge did not transfer to option execution |
| Decision-grade OOS scoreboard | 18 PASS strategy×policy combos would carry forward | All 12 survivor strategies **lost in execution**: −0.304R vs −0.171R for non-survivors |
| Learning / calibration | Feed outcomes back to improve selection | Calibration worked mechanically; there was no edge for it to sharpen |
| `+8 GS` probe on 7 pre-declared buckets | Rank concentration would improve expectancy | 43 trades, −0.133R vs −0.325R for the rest — better, still negative, too small to conclude |
| "Only trade the winners" | Select prior net-positive buckets | Walk-forward: **−0.265R vs −0.262R baseline**. Stricter selection was *worse* (−0.280, −0.331, −0.363R) |
| Bucket stability filter | Find a durable edge | Exactly one bucket passed n≥100 + net>0 + avgR>0: `VWAP_PULLBACK_V1 × BEARISH_TREND × options`, +0.015R — statistically zero |

### The selection test in detail

Each week, trade only the buckets that were net-positive on all prior data, then measure the following week:

| Rule | Trades | Net | Avg R |
|---|---|---|---|
| Trade everything (baseline) | 21,055 | −$178,828 | −0.262 |
| Prior winners, n≥20, net>0 | 1,815 | −$25,690 | **−0.265** |
| Prior winners, n≥40, net>0 and avgR>0 | 1,176 | −$14,100 | **−0.280** |
| Top 5 buckets by prior net | 768 | −$17,788 | **−0.331** |
| Top 3 buckets by prior avg R | 840 | −$9,424 | **−0.363** |

Selecting winners did not improve expectancy at all, and concentrating made it worse. Weekly bucket P&L is dominated by noise; "today's winners" are the buckets that just had a good coin-flip run.

---

## 6. Root causes

1. **Inverted reward:risk at the execution layer.** Winners were cut at ~0.5R by trailing stops while losers ran to ~1.24R. At a 46% hit rate, that is a guaranteed negative expectancy regardless of signal quality.
2. **Stop slippage on options.** Stop-outs averaged 24% worse than the stop level, with a long tail. The risk model assumed the stop price was achievable.
3. **Options are the wrong expression for this signal timing.** Buying premium at the ask, exiting at the bid, over 15-minute horizons, means the spread plus theta must be overcome before any directional edge counts. The signals were not strong enough to clear that.
4. **Equity signals had no edge either.** 39.4% win rate, −0.45R. This was not only an options problem.
5. **Strategy breadth came before mechanism validation.** 34 strategies were built and explored before establishing that a single mechanism had positive expectancy after costs. Volume of strategies produced volume of evidence, not edge.
6. **Research-to-execution transfer was never validated.** Walk-forward results on underlying 5m bars were treated as evidence for option execution. They are different instruments with different costs.

---

## 7. What genuinely worked

- **Evidence integrity.** Verified outcomes required genuine fresh Alpaca quotes, executable-side depth, valid quantity/lot metadata, and complete entry/exit proof. Nothing was fabricated to inflate the trade count.
- **Book separation.** FULL, LITE, SHADOW and LIVE were kept distinct through execution, persistence, reporting, and learning. The P&L statement could not silently merge them.
- **Ownership safety.** After the shared-account incident, broker positions were proven to belong to this app before any desk action, with EXTERNAL positions excluded from exits and learning.
- **Honest failure modes.** When quotes were missing, the system blocked the exit and said why rather than inventing a fill. When learning evidence was untrusted, it was excluded rather than counted.
- **Observability.** The reason a cycle did nothing was always recoverable: funnel counts, disposition vocabulary, exit-block reasons, and per-trade exit reasons.
- **Operational discipline.** Single-leader executor lease, kill switch, backups, bounded retention, and no paid infrastructure beyond the Alpaca data feed.

The most valuable thing this system produced is a **defensible negative result**. It did not lose money quietly.

---

## 8. Lessons

1. **A negative SHADOW result is decisive; a positive one is not.** Losing in simulation with executable-side pricing and real quotes is strong evidence of no edge. Winning in simulation is weak evidence of anything.
2. **Decompose P&L by exit reason on day one.** `STOP_LOSS_HIT −1.24R` vs `TRAILING +0.54R` explained the entire system in one table. That table should have been the first dashboard, not the last.
3. **Fix the reward:risk mechanism before adding strategies.** Strategy count multiplies evidence, not edge.
4. **Validate on the instrument you will trade.** Bar-study OOS on equities is not OOS for option execution.
5. **Treat "only trade the winners" as a hypothesis to test, not an obvious improvement.** It was tested and it did not work; the stricter the selection, the worse it got.
6. **Measure slippage against the stop, not just the entry.** A stop that fills 24% beyond its level is not the risk control it appears to be.
7. **Free-tier discipline held.** No Redis, no queues, no paid database, no high-frequency cloud writes. The cost of the experiment was the data feed and time.

---

## 9. If this were rebuilt

Do not start with a terminal, 34 strategies, or a learning loop. Start with one mechanism and one number:

1. Pick one instrument expression (e.g., SPY/QQQ options, 0DTE–7DTE) and one entry rule.
2. Measure **median winner R vs median loser R** and **realized stop slippage** on 200+ trades before anything else.
3. Require `win_rate × avg_win > loss_rate × avg_loss` after real costs, with the stop filling within a defined tolerance, before adding a second strategy.
4. Cap the strategy universe until one mechanism clears that bar.
5. Only then build learning, and only on verified execution evidence.

---

## 10. Final decision

The app was closed on **2026-11-18**. The reason is not that it was unfinished. It is that it was finished enough to answer the question, and the answer was no.

- No deployable edge in 21,284 verified outcomes.
- No live trades to justify further spend.
- Every selection and exit variant tested made no positive difference.
- The remaining loss channel is structural (reward:risk and stop slippage), and fixing it would be a new system, not a tuning change.

Continuing would have purchased more evidence of the same negative result.

---

## 11. Artifacts

Everything needed to audit this conclusion is in this folder:

- `EVIDENCE.md` — methodology, full tables, reproduction commands.
- `evidence/summary.json` — machine-readable summary of every number above.
- `evidence/trade_outcomes.csv.gz` — all 21,405 outcome rows (21,284 verified + 121 unverified), the primary record.
- `evidence/decision_research.json` — the 18-combo OOS scoreboard.
- `evidence/historical_research.json` — walk-forward strategy screener output.
- `documents/` — project ledger, completed ledger, founder journey, readiness checklist, EOD learning digest.
- `artifacts/launchd/` — the two launchd agent definitions, archived and disabled.

### What was shut down

- `com.marinedrive.terminal` launchd agent — booted out, plist archived and removed.
- `com.marinedrive.evidence-review` launchd agent — booted out, plist archived and removed.
- Server process and port 3002 — stopped and confirmed free.
- Backups at `~/Documents/TradingBackups/MarineDriveOne` — removed.
- Runtime state in `data/` (evidence DB, books, credentials, leases, snapshots, EOD archives) — removed after the evidence export above.
