# Runtime verification plan (R1–R6) — amendments

> Companion to `1staudit.md` (the consolidated audit + R1–R6). This file records the
> operator-approved amendments to that plan and the execution order. Runtime checks
> produce sanitized records under `docs/verification/` per `docs/READINESS_CHECKLIST.md`.
> Until a named runtime acceptance passes, items stay `FIXED_UNVERIFIED`.

## Amendments adopted

1. **W8 elevated (was P3/design-risk).** The live durable evidence store is **already
   at the 1000-row window cap** (mirror: 1000 entries, 877 `executionVerified`,
   873 `VERIFIED_SHADOW`), so displacement of older trusted samples is imminent, not
   hypothetical. Implemented: `getLearningEvidenceWindow()` in
   `server/tradeEvidenceStore.ts` reads the newest N rows **plus** up to N OLDER rows
   that pass the canonical `isTrustedLearningOutcome` gate (bounded by `maxPages`,
   measured latency), and the research/reporting consumers
   (`learningScheduler`, `learningPipelineRoutes`, `shadowSampleRoutes`,
   `eodLearningDigest`) now use it. Protected math modules are unchanged.
   Diagnostic: `GET /api/evidence/learning-pipeline` now returns
   `representativeWindow` (newest/older-trusted/pages/measuredReadMs).
   Test: `test/learningEvidenceWindow.ts`.
   **Observe:** displacement before/after, `measuredReadMs`, and that trusted counts
   do not drop as the store grows.

2. **R2 first, merged with R1, and explicitly re-validates the committed critical
   fixes.** Run one controlled **Alpaca Paper** session that:
   - confirms the endpoint is Paper;
   - executes a controlled option round-trip and compares **submitted broker
     contract count vs the app's share/lot representation** — this is the runtime
     proof for the committed *server LIVE option 100× sizing* fix;
   - where feasible forces a partial fill/close and confirms it is **booked once**
     with the remainder tracked — proof for the committed *partial-fill* fix;
   - confirms the option exit used the **executable side** and that a still-working
     order was cancelled before any retry — proof for the committed *exit pricing /
     cancel-before-retry* fix.
   These committed criticals were **not** re-audited by the W1–W8 work; R2 is their
   runtime acceptance.

3. **R6 quantified to existing targets.** Use the repo's existing thresholds
   (`GG005_PRELIMINARY_TARGET = 30`, `GG005_MATURITY_TARGET = 100`,
   `effectiveSampleSize`) instead of "adequate representative" — report trusted
   sample size, unique trading days, OOS windows, costs, drawdown, and honest
   INSUFFICIENT/OVERFIT/NO_EDGE verdicts.

4. **Backup-restore and alert delivery promoted to must-run** (not just "other
   criticisms"): existing `test/backupRestore.ts` and `test/alertPipeline.ts` +
   `test/clientAlertBridge.ts` must be exercised against a real destination per
   `docs/BACKUP_RESTORE.md`; a successful enqueue is not delivery.

## Execution order

- **Off-session (any time):** R3 (browser-closed continuity + sleep/wake), R5 (bounded
  read-only broker-HTTP-429 investigation), backup-restore, alert-delivery.
- **US RTH window required:** R1+R2 (one controlled Paper/Shadow session),
  R4 (CAS 15:00–15:55 ET).
- **Long horizon:** R6 (forward evidence collection) — only after R1 proves the chain.

## Coverage notes

- **On-disk SQLite vs durable mirror:** the mirror
  (`data/empirical_outcomes_durable_mirror.json`) holds 1000 entries while the
  on-disk `data/trade_evidence.sqlite` can lag (deferred flush/snapshot). Recovery
  hydrates from the mirror when the SQLite is empty, so the mirror is the durable
  source of truth. **Verify** on the next restart that the in-memory/DB count matches
  the mirror and that a crash before flush does not lose trusted rows.
- **Badge model:** W3 `TradeBadges.tsx` and the committed `OrderHistoryTable.tsx`
  tightening both derive from the canonical gate; no divergent model remains.
- **Multi-instance / Cloud Run:** not near-term; `ALPACA_SERVER_LIVE_EXITS` defaults
  ON (documented in `.env.example`).
