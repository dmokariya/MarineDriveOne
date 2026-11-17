# Evidence — MarineDriveOne

This file records how the numbers in `POSTMORTEM.md` were produced, so the conclusion can be audited without the original database.

**Primary record:** `evidence/trade_outcomes.csv.gz` — 21,404 outcome rows (header + 21,405 lines), exported from `data/trade_evidence.sqlite` on 2026-11-18 before deletion.

---

## 1. Dataset

| Field | Value |
|---|---|
| Source | `empirical_trade_outcomes` table, `data/trade_evidence.sqlite` |
| Mode | `SHADOW` only |
| Verified | `is_execution_verified = 1` |
| Quote source | `ALPACA_LIVE` (all verified rows; 0 verified rows from any other source) |
| Period | 2026-09-22T13:36:57Z → 2026-11-17T21:21:08Z |
| Rows | 21,284 verified (21,405 total incl. 121 unverified legacy rows) |
| Books | FULL (LITE lives in `data/marinedrive_lite_book.json`, summarized below) |
| Live trades | 0 closed |

**Integrity notes**

- Every verified row passed the trusted-evidence gate: fresh `ALPACA_LIVE` quote, executable-side depth, valid quantity/lot metadata, complete entry/exit proof.
- 121 unverified rows exist (2026-10-02 → 2026-10-07, net +$2,495.86) and are **excluded** from every figure. They were never eligible for trusted learning.
- LITE is a separate store with a 500-trade rolling cap; its lifetime is therefore the last ~4 days, not the full period.

**Columns in `trade_outcomes.csv.gz`**

```
id, trading_mode, is_execution_verified, quote_source, instrument_type,
strategy_version, symbol, underlying, option_type, position_side,
expiry_class, market_regime, time_bucket, entry_price, exit_price,
quantity, r_multiple, result, gross_pnl_usd, costs_usd, net_pnl_usd,
exit_reason, origin, book, is_paper, timestamp_ms
```

`evidence_proof` (the per-trade quote/depth audit blob) was not exported to keep the archive small; the gate that consumed it is described in §5.

---

## 2. Headline figures

| Metric | Value |
|---|---|
| Verified outcomes | 21,284 |
| Net simulated P&L | −$177,912.46 |
| Average R | −0.2621 |
| Win rate | 46.50% |
| Average winner | +$23.77 |
| Average loser | −$36.32 |
| Positive weeks | 1 of 9 |

By instrument:

| Instrument | n | Avg R | Net | Win rate |
|---|---|---|---|---|
| OPTION | 15,988 | −0.2010 | −$172,799.28 | 48.84% |
| EQUITY | 5,296 | −0.4465 | −$5,113.18 | 39.44% |

By exit reason (lifetime):

| Exit reason | n | Avg R | Net |
|---|---|---|---|
| TRAILING_STOP_HIT | 7,719 | +0.5360 | +$188,877.49 |
| STOP_LOSS_HIT | 7,699 | −1.2440 | −$369,122.57 |
| TIME_STOP_EXPIRED | 4,672 | −0.0068 | −$4,800.95 |
| TARGET_HIT | 225 | +1.1698 | +$9,141.03 |
| TIME_STOP_EXPIRED_SLIPPED_PRICE | 95 | +0.1798 | +$222.22 |
| (none recorded) | 858 | −0.4092 | −$2,185.90 |

By week:

| Week | n | Net | Avg R |
|---|---|---|---|
| 2026-W38 | 229 | +$915.51 | −0.2303 |
| 2026-W39 | 626 | −$3,088.48 | −0.4753 |
| 2026-W40 | 2,389 | −$11,504.03 | −0.3192 |
| 2026-W41 | 1,750 | −$12,721.35 | −0.4296 |
| 2026-W42 | 4,046 | −$27,545.02 | −0.1746 |
| 2026-W43 | 2,673 | −$19,166.94 | −0.2418 |
| 2026-W44 | 2,970 | −$35,128.45 | −0.2268 |
| 2026-W45 | 4,881 | −$45,230.90 | −0.2330 |
| 2026-W46 | 1,720 | −$24,442.80 | −0.3199 |

LITE book (`marinedrive_lite_book.json`, 500-trade cap):

| Metric | Value |
|---|---|
| Closed trades | 500 |
| Net | −$10,205.94 |
| Wins | 207 (41.4%) |
| Avg R | −0.4125 |
| Period | 2026-11-13 → 2026-11-17 |
| By day | −$1,764.20 / −$3,322.22 / −$5,119.52 |

---

## 3. The exit-policy A/B

The `NO_TARGET` variant (fixed-target exits suppressed) was active from 2026-10-15T20:13:01Z. Readout via `npm run exit-ab-report` before shutdown:

| Arm | n | Avg R | Win% | Avg net/trade |
|---|---|---|---|---|
| PRE (fixed targets active) | 4,482 | −0.3923 | 44.4% | −$5.82 |
| POST (`NO_TARGET`) | 14,919 | −0.2165 | 47.5% | −$8.58 |

Removing the fixed target improved expectancy by **+0.176R** and still lost money. The improvement came from eliminating early profit caps, but per-trade dollar loss grew because option premium at risk grew.

---

## 4. The selection walk-forward

Rule tested: for each week *W*, trade only the buckets that were net-positive using data strictly before *W*. Bucket key = `strategy_version | market_regime | instrument_type`.

| Rule | Trades | Net | Avg R |
|---|---|---|---|
| Baseline — trade every bucket | 21,055 | −$178,828 | −0.262 |
| Prior winners (n≥20, net>0) | 1,815 | −$25,690 | −0.265 |
| Prior winners (n≥40, net>0, avgR>0) | 1,176 | −$14,100 | −0.280 |
| Top 5 prior buckets by net | 768 | −$17,788 | −0.331 |
| Top 3 prior buckets by prior avg R | 840 | −$9,424 | −0.363 |

Conclusion: selecting prior winners produced the same expectancy as trading everything, and concentration degraded it. Weekly bucket P&L is dominated by noise.

The only bucket passing a lifetime stability filter (n≥100, net>0, avgR>0) was:

`VWAP_PULLBACK_V1 × BEARISH_TREND × OPTION` — 136 trades, +$353.03, **+0.015R**, 64.0% win rate.

No strategy×instrument pair with n≥100 had positive avg R at all.

---

## 5. Evidence gate (why these rows are trustworthy)

A row enters the verified set only when all of the following hold:

1. `quoteSource === 'ALPACA_LIVE'` at entry and exit.
2. Exit quote is fresh relative to the exit timestamp (stale quotes fail closed; the position stays open rather than inventing a fill).
3. Executable-side depth covered the quantity on both legs.
4. Quantity and lot-size metadata are valid for the instrument.
5. Entry and exit timestamps/prices are complete and correctly ordered.

Rows that fail any condition are stored but never marked verified, and are excluded from calibration and from every figure above.

---

## 6. Reproducing the analysis

The raw database was deleted after export. To re-derive the tables from the archive:

```bash
gzip -dc postmortem/evidence/trade_outcomes.csv.gz > /tmp/outcomes.csv

# Load into SQLite
sqlite3 /tmp/audit.db <<'SQL'
.mode csv
.import /tmp/outcomes.csv outcomes
SQL

# Headline
sqlite3 /tmp/audit.db "
SELECT COUNT(*), ROUND(SUM(net_pnl_usd),2), ROUND(AVG(r_multiple),4),
       ROUND(100.0*SUM(net_pnl_usd>0)/COUNT(*),2)
FROM outcomes WHERE trading_mode='SHADOW' AND is_execution_verified=1;"

# Exit-reason decomposition (the decisive table)
sqlite3 /tmp/audit.db "
SELECT exit_reason, COUNT(*), ROUND(AVG(r_multiple),3), ROUND(SUM(net_pnl_usd),2)
FROM outcomes WHERE trading_mode='SHADOW' AND is_execution_verified=1
GROUP BY exit_reason ORDER BY COUNT(*) DESC;"

# Weekly
sqlite3 /tmp/audit.db "
SELECT strftime('%Y-W%W', timestamp_ms/1000, 'unixepoch') wk,
       COUNT(*), ROUND(SUM(net_pnl_usd),2), ROUND(AVG(r_multiple),3)
FROM outcomes WHERE trading_mode='SHADOW' AND is_execution_verified=1
GROUP BY wk ORDER BY wk;"
```

The selection walk-forward rewrites the per-week bucket table and applies the prior-winners rule in any language; the reference implementation used the grouped query

```sql
SELECT strategy_version, market_regime, instrument_type,
       strftime('%Y-%W', timestamp_ms/1000, 'unixepoch') wk,
       COUNT(*) n, SUM(net_pnl_usd) net, SUM(r_multiple) rsum
FROM empirical_trade_outcomes
WHERE trading_mode='SHADOW' AND is_execution_verified=1
GROUP BY 1,2,3,4;
```

then, for each week, selected keys with cumulative `n≥20 AND net>0` and summed the following week.

---

## 7. Caveats

1. **All figures are SHADOW simulation.** Fills used executable-side prices from real quotes, but no live order ever executed. This is sufficient to reject an edge; it is not a measurement of live slippage.
2. **LITE's 500-trade cap** means its "lifetime" is the last four days, not the full period.
3. **`r_multiple` depends on the stop basis recorded at entry.** Stop slippage is visible as realized R below −1.0 on stop-outs, which is the signal, not an artifact.
4. **Unverified rows are excluded everywhere.** Their inclusion would have improved the headline (net +$2,495.86), which is exactly why they are excluded.
