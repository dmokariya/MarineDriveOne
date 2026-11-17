# MarineDriveOne — Archive

This folder preserves the record of the MarineDriveOne trading terminal, which ran from 2026-09-22 to 2026-11-17 and was closed on 2026-11-18.

**Verdict in one line:** the software worked, the trading did not — 21,284 verified SHADOW outcomes, −$177,912, avg R −0.262, no positive week after the first, and zero live trades.

## Read in this order

1. **`POSTMORTEM.md`** — what was built, what the evidence showed, why it failed, and what would be done differently.
2. **`EVIDENCE.md`** — methodology, full tables, integrity rules, and commands to re-derive every number.
3. **`evidence/summary.json`** — machine-readable summary of the headline figures.
4. **`evidence/trade_outcomes.csv.gz`** — the primary record: all 21,405 outcome rows.
5. **`documents/`** — the surviving project documents (ledger, completed ledger, founder journey, readiness checklist, EOD digest).
6. **`artifacts/launchd/`** — the two launchd service definitions, archived and disabled.

## Evidence files

| File | Contents |
|---|---|
| `summary.json` | Overall, weekly, by-instrument, by-exit-reason, LITE summary, selection walk-forward, probe window |
| `trade_outcomes.csv.gz` | 21,405 rows: mode, verification, quote source, instrument, strategy, symbol, regime, prices, quantity, R, result, net/gross/costs, exit reason, timestamps |
| `decision_research.json` | The 18-combo rolling out-of-sample strategy×policy scoreboard |
| `historical_research.json` | Walk-forward strategy screener output |

## Documents

| File | Why it is kept |
|---|---|
| `PROJECT_LEDGER.md` | Full engineering history and every item's verification status |
| `COMPLETED_LEDGER.md` | Verified-work archive |
| `FOUNDER_JOURNEY.md` | The decisions and reasoning behind the product direction |
| `READINESS_CHECKLIST.md` | What was actually verified to work at runtime |
| `EOD_LEARNING_DIGEST.md` | The learning-loop output format |

## What it was (short version)

A US/Alpaca terminal for equities and options: 34 strategy versions, a server-owned SHADOW/LIVE executor, portfolio risk governor, kill switch, SQLite evidence store with execution-proof verification, two shadow books (FULL and LITE), and a learning/calibration loop.

## Why it was closed

The loss was structural, not incidental. Winners averaged **+0.54R**; losers averaged **−1.24R** (stop-outs filled 24% past their level on option spreads). At a 46% win rate that is mathematically negative before any question of strategy selection. Removing targets, changing exit policies, selecting out-of-sample survivors, and trading only prior winners were all tested; none produced positive expectancy, and stricter selection made it worse.

The full argument, with numbers, is in `POSTMORTEM.md`.

## Reuse

Anything useful here is the engineering, not the alpha:

- evidence-integrity gating (fresh quote + depth + lot metadata, fail closed)
- book separation and broker-ownership proof
- the disposition funnel / exit-reason decomposition as a first-class diagnostic
- the observation that **exit-reason decomposition should be the first dashboard, not the last**

The market conclusion should not be reused as a starting assumption for a new system; re-derive it for the instrument and mechanism you actually intend to trade.
