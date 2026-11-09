# Pre-registered 10-session SHADOW run — starts 2026-11-06

> Written before the run starts. Pass/fail is fixed here; it is not renegotiated
> after seeing results. Nothing here enables Live capital. Owner: Dinesh.
> This is a decision instrument, not a claim that any edge exists.

## 1. Purpose

Answer one question with forward evidence: **does MarineDrive produce positive
expectancy after costs on trusted SHADOW outcomes, on a clean 10-session sample,
when the exit policy is frozen?** If not, the trading-product hypothesis is closed
or shelved.

## 2. Why the start date is 2026-11-06 (not today)

The `NO_TARGET` SHADOW exit-policy A/B (`MD-EXIT-AB-NO-TARGET-2026-10-15`) runs
through the **2026-11-02 close** and its pre-committed readout fires
**2026-11-05 16:30 ET** via `com.marinedrive.evidence-review`
(`scripts/runEvidenceReview.sh` → `~/Library/Logs/MarineDrive/evidence-review-2026-11-05.log`).
Starting the run before that readout would mix two exit policies into one sample.
**Gate: do not start until the Nov-05 readout log exists and the exit policy is
either kept or reverted by its own written rule.**

## 3. Frozen runtime

- Frozen commit at start: `b000287` (HEAD on 2026-11-02; `dist/` built from it).
- Local self-hosted only (Cloud Run not planned): launchd `com.marinedrive.terminal`
  + `caffeinate`, `NODE_ENV=production`, `PORT=3002`, AutoTrader `desiredMode=SHADOW`.
- Rebuild `dist/` from the frozen commit and reload the daemon **once** after the
  Nov-05 readout, before the first session. Record the new commit/binary time here.
- No mid-run code, flag, threshold, strategy, sizing, learning-math, or exit-policy
  changes. Evidence-unblocking fixes only, each logged in §8 with date + commit.

## 4. Baseline snapshot (2026-11-02, before the run)

Source of truth: `data/trade_evidence.sqlite` → `empirical_trade_outcomes`,
filter `quote_source='ALPACA_LIVE' AND is_execution_verified=1 AND archived=0`.
(`data/empirical_outcomes_durable_mirror.json` is maxed at its 2,000-row cap with a
newest row of 2026-10-08; do **not** use it for the baseline.)

| Metric | Baseline |
|---|---|
| Trusted outcomes | 11,729 |
| Net P&L (USD, modeled) | −78,509.81 |
| Avg net / trade | −6.6936 |
| Avg R | −0.2785 |
| Win rate | 33.73% |
| Losses | 4,744 (40.45%) |
| Breakeven | 3,029 (25.82%) |
| First → last outcome (UTC) | 2026-09-22 13:36 → 2026-11-02 12:30 |

Last 10 recorded days, all negative (net USD): Oct 19 −1,434.59 · Oct 20 −5,233.70 ·
Oct 21 −7,768.45 · Oct 22 −7,013.38 · Oct 23 −6,094.90 · Oct 26 −896.22 ·
Oct 27 −6,288.49 · Oct 28 −10,482.01 · Oct 29 −1,500.22 · Nov 02 −5,399.50.

Exit mix: `STOP_LOSS_HIT` 3,984 · `TRAILING_STOP_HIT` 3,825 · `TIME_STOP_EXPIRED`
2,729 · blank/NULL 858 · `TARGET_HIT` 225 · slipped variants 107 · `ADMIN_FORCE_SQUAREOFF` 1.
Regime mix: CHOPPY 6,339 · BULLISH 2,788 · BEARISH 2,528 · UNKNOWN 56 · HIGH_VOL 18.

Runtime at baseline: 19 open positions, `maxConcurrentTrades=100`,
`sessionTradesCount=0` (pre-market), executor cycling. Pre-market exit blocks are
`QUOTE_UNAVAILABLE_OR_UNTRUSTED` — expected outside RTH, **not** a pass/fail signal.

## 5. Pre-registered bar (10 US sessions, 2026-11-06 → ~2026-11-19)

**New sample** = trusted closed outcomes with `timestamp_ms` > 2026-11-06 00:00 ET.

### Machinery validity (checked first; if this fails, there is no edge verdict)

- M1: ≥30 new trusted AUTO outcomes (the repo's `GG005_PRELIMINARY_TARGET`).
- M2: ≥95% of new trusted outcomes carry complete entry+exit proof (executable-side
  prices, timestamps, depth where required, costs).
- M3: exclusions (rejected/stale/fallback/off-hours/LITE/incomplete) are counted and
  categorized, not silently dropped; no `VERIFIED_SHADOW` inflation.
- M4: evidence-chain tests still pass: `test/evidenceChainEndToEnd.ts`,
  `test/shadowQuoteSourcePropagation.ts`, `test/verifiedVsTotalCounting.ts`,
  `test/shadowSampleProgress.ts`, `test/shadowEntryVerification.ts`.

If M1 fails → **INSUFFICIENT (coverage/machinery failure)**, not "no edge". Fix the
coverage cause or stop; do not extend the clock by default.

### Edge verdict (only if M1–M4 pass)

- **PASS** → new-sample `avg net USD > 0` after modeled costs, AND win rate ≥
  baseline (33.73%, counted as `result='WIN'` with BREAKEVEN separate — this is not
  the same metric as `exitAbReport`'s positive-R `winPct`, currently 46.8%), AND
  regime breadth not narrowed to one bucket. This is the
  first real proof anything works; it earns exactly one bounded, minimum-size
  supervised Paper/Live evaluation — not Live sizing.
- **PROMISING-BUT-NEGATIVE** → `avg net USD` improves by ≥33% vs −6.69 but is still
  ≤0. Does not justify Live. One extension is allowed only by an explicit decision.
- **FAIL** → `avg net USD ≤ −6.69` or worse, or win rate below baseline. Per the
  operator's stated intent, this closes or shelves the trading-product hypothesis.

Do not reinterpret a low sample size as success.

## 6. Measurement (read-only)

```bash
# frozen baseline re-check + new-sample split
sqlite3 data/trade_evidence.sqlite "
select count(*), round(sum(net_pnl_usd),2), round(avg(net_pnl_usd),4),
       round(avg(r_multiple),4),
       round(100.0*sum(case when result='WIN' then 1 else 0 end)/count(*),2)
from empirical_trade_outcomes
where quote_source='ALPACA_LIVE' and is_execution_verified=1 and archived=0
  and timestamp_ms > strftime('%s','2026-11-06')*1000;"

npm run exit-ab-report      # exit mix / avgR read-only
npm run edge-diagnosis      # stop follow-through, CE/PE/equity × regime
```

Authenticated endpoints (Google operator token, not curl-able without it):
`/api/evidence/shadow-sample-progress`, `/api/evidence/regime-matrix`,
`/api/trade-evidence/outcomes`, `/api/evidence/learning-pipeline`.

## 7. Daily 5-minute checklist (once per US session)

- [ ] `launchctl list | grep marinedrive` shows `com.marinedrive.terminal` alive; port 3002 up.
- [ ] Last 100 lines of `~/Library/Logs/MarineDrive/terminal.out.log`: executor cycling.
- [ ] During RTH: WS `STREAMING`, quotes trusted; no persistent `QUOTE_UNAVAILABLE_OR_UNTRUSTED` exit blocks.
- [ ] New trusted outcome count increased vs yesterday; note the delta.
- [ ] New exclusion reasons recorded; no unexplained drop in trusted flow.
- [ ] No LIVE orders; mode still SHADOW; open-position count ≤ 90 of 100.
- [ ] Grep for `[ExecutionBoundary] Non-trading evidence failure` (contained, not blocking).

## 8. Change log during the window

| Date (ET) | Commit | Change | Why it was evidence-blocking |
|---|---|---|---|
| — | — | none yet | — |

## 9. Abort / stop conditions

Stop and record, rather than silently continuing:

- daemon down >30 consecutive minutes during RTH, or WS not `STREAMING` for a whole session;
- zero new trusted outcomes for 2 consecutive sessions (coverage failure);
- persistent exit blocks past the first 15 minutes of RTH for a whole session;
- exclusions >20% of new outcomes for 2 sessions;
- any LIVE order, any safety-gate bypass, or capacity ≥90/100;
- mirror/sqlite divergence that makes the trusted count ambiguous.

## 10. Non-goals

This run does not test Live execution, futures, multi-leg combos, promo/upsize logic,
or profitability claims beyond the trusted-SHADOW sample. It does not authorize
loosening any live risk gate.

---

## Addendum A — pre-start corrections (written 2026-11-09 06:15 IST, before session 1)

This addendum supersedes §2/§3 start details. It was written **before the first
counted session**, not during the window.

### A1. Readout gate satisfied (late)

The `NO_TARGET` readout was scheduled for 2026-11-05 16:30 ET via
`com.marinedrive.evidence-review`, but the job never produced a log. Manual run
`bash scripts/runEvidenceReview.sh` on 2026-11-09 06:03 IST returned `status=0`:

- log: `~/Library/Logs/MarineDrive/evidence-review-2026-11-05.log`
- marker: `~/.marinedrive_evidence_review_2026-11-05.done`

**Decision (per the pre-committed rule, not operator discretion):** keep
`NO_TARGET`. Rule = keep if avgR improves ≥0.10R with no win-rate/regime-breadth
regression.

| Metric | PRE-flip (default) | POST-flip (NO_TARGET) | Rule check |
|---|---|---|---|
| n | 4,482 | 10,038 | — |
| avgR | −0.3923 | −0.2085 | **+0.1838R ≥ +0.10R ✓** |
| win % | 44.4 | 47.7 | no regression ✓ |
| avg net USD | −5.82 | −8.25 | **worse — flagged, not part of the rule** |
| breadth | options CE/PE + equity; 3 regimes | same breadth, 10 strategies | no regression ✓ |

Neither policy is profitable; the pass bar (`avg net USD > 0`) fails for both.
The absolute-USD regression is recorded so it cannot be discovered later as if
it were new.

### A2. Timing correction — Nov-06 ran before the readout

The daemon was already `desiredRunning=true, desiredMode=SHADOW`, so it traded
on 2026-11-06 (1,001 trusted outcomes) even though the readout had not run. Those
outcomes are **excluded from the counted window by timestamp**, not deleted:

- counted-window start: **2026-11-09 09:30 ET = 2026-11-09T14:30Z = 1794234600000 ms**
- trusted outcomes at/after that instant at write time: **0**

### A3. Frozen deployment (deviation from §3 `b000287`, logged)

Deployed commit: **`e303ceb`**, `dist/server.cjs` built **2026-11-09 06:03 IST**,
daemon restarted and verified `:3002` healthy, sole MarineDrive instance.

Deviation reason: `a832b3d`/`e303ceb` add **shared-broker ownership lineage** —
positions/evidence opened by another app on the same Alpaca account are marked
EXTERNAL, refused by the desk, and rejected from the journal/learning gate. This
is an evidence-integrity fix (this document's §8 category), not an entry, exit,
sizing, risk-threshold, strategy or learning-math change. Without it, foreign
positions can enter or clear this book and invalidate the sample.

### A4. Baseline recomputed at the start instant

Same filter as §4 (`quote_source='ALPACA_LIVE' AND is_execution_verified=1 AND archived=0`),
queried 2026-11-09 06:12 IST:

| Metric | Value |
|---|---|
| Trusted outcomes | 14,683 |
| Net P&L (USD, modeled) | −108,238.76 |
| Avg net / trade | −7.37 |
| Avg R | −0.2650 |
| Win rate | 46.8% |
| First → last (UTC) | 2026-09-22 13:36 → 2026-11-06 20:55 |

### A5. Clean-session operations

- AutoTrader `desiredRunning=true`, `desiredMode=SHADOW`, `maxConcurrentTrades=100`.
- Session quota reset for `2026-11-09` (`sessionTradesCount=0`, cap 1000).
- 8 stale SHADOW rows (>24h, opened 2026-11-06) were **not restored** by recovery
  and were **not** closed with invented exits; expiry reaper handles them.
- No LIVE orders; no safety gate changed.

Pass bar in §5 is unchanged.
