# E1 — durable evidence hydration blocked by legacy rows (new finding, 2026-10-08)

Revision: `b3088ea`. Severity: **HIGH (latent evidence/learning loss).** Status:
`NOT_STARTED` — recorded, not fixed (evidence-lifecycle semantics need operator sign-off).

## Observation

The DR restore of the live state (isolated temp dir, non-destructive) shows:

- `data/trade_evidence.sqlite`: **2 rows** — `TRADE_A_001`, `TRADE_B_001`
  (`quote_source=UNKNOWN`, `execution_quality=UNVERIFIED_LTP`) — with a large freelist
  (`page_count=2041`, `freelist_count=2033`), i.e. ~2000 rows were deleted leaving only
  the legacy India fixtures.
- `data/empirical_outcomes_durable_mirror.json`: **1000 rows**, 994 `ALPACA_LIVE`,
  **zero** suspicious legacy/backtest ids.

## Why it matters

`server/evidenceDurableMirror.ts:105`:

    if (getOutcomesFromDb({ limit: 1 }).length > 0) return 0;

Durable mirror hydration is skipped if **any** row exists. Because the SQLite holds 2
legacy `UNKNOWN` rows, a fresh boot with this SQLite will **not** restore the 1000
genuine outcomes from the mirror — the app would start with only the legacy rows. This
is consistent with the audit's "no canonically trusted samples in inspected runtime
inputs" observation and is a plausible cause.

## Open questions (need decision before a fix)

1. Which store is authoritative on a fresh boot — the on-disk SQLite, the durable
   mirror, or Firestore? The running instance reported 1000 outcomes, so the operative
   path is not yet clear.
2. Should the emptiness guard ignore **quarantined-legacy** rows (e.g. `quote_source`
   `UNKNOWN` / archived) so genuine evidence hydrates?
3. Does an intentional evidence **reset** clear the durable mirror? If not, widening the
   guard could resurrect deliberately-reset evidence.

## Recommended next step (small, evidence-backed)

Add a bounded `countForwardOutcomesFromDb()` (excludes quarantined-legacy rows) and use
it for the emptiness guard, **and** confirm the reset path clears the durable mirror;
add a focused test that a store containing only legacy rows hydrates the mirror, while
a deliberately-reset (empty) store + cleared mirror does not resurrect evidence.
Do not change evidence eligibility or learning gates.

## Evidence

Reproduce: `npm run backup` → `npm run restore -- --restore-latest --data-dir <temp>` →
`sqlite3 <temp>/trade_evidence.sqlite "select count(*) from empirical_trade_outcomes;"`
vs count of `<temp>/empirical_outcomes_durable_mirror.json`.

## Fix (implemented) and verification

`countForwardOutcomesFromDb()` / `countArchivedOutcomesFromDb()` added; the guard now
hydrates when there is no genuine forward evidence AND no archived history, so legacy
rows no longer block restoration and a reset is not undone. `test/evidenceDurableHydration.ts`
proves both. Full suite 255/255, tsc 0, build green. Commit `6944d8b`.

## Live runtime observation after the fix (needs operator decision)

On restart the guard now runs hydration, but the **hydration source is itself wrong**:

- `data/trade_evidence_snapshot.json` (the REF hydration reads) = **1419 bytes / 2 rows**
  (the legacy `TRADE_A_001`/`TRADE_B_001`), freshly re-written by `mirrorEvidenceToDurable()`
  from the 2-row SQLite. Boot log: `Hydrated 2 outcomes from durable store (total now: 2)`.
- `data/empirical_outcomes_durable_mirror.json` (a **different** file, written by the
  `recordOutcomeToDb` mirror cache) = **1000 genuine `ALPACA_LIVE` rows**, never loaded
  into the live SQLite.

So the genuine 1000 are orphaned and the snapshot has been overwritten with the legacy
2. **Decision required:** are the 1000 rows wanted history (restore/reconcile from the
mirror into the active store) or intentionally-reset stale data (leave)? Do not
auto-restore them; the two durable files must be reconciled deliberately, and
`mirrorEvidenceToDurable()` should not overwrite a good snapshot with a legacy-only store.
