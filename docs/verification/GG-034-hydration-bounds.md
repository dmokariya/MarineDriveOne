# GG-034 — Bound Firestore hydration & outbox retention

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED (note: user reported 2026-09-01 **NOT done** beyond unverified)

## What is claimed (FIXED_UNVERIFIED)

> Bound Firestore hydration & outbox retention during initial sync so memory
> footprint stays bounded. `hydrateCollection` caps per-collection (1000) and
> global (5000) hydration; retry outbox capped at 300 with oldest-item eviction.

Key files: hydration + outbox in the durable store / persistence layer
(`test/durableBounds.ts` references the bounds).

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/durableBounds.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] In the app, trigger an initial Firestore hydration of a large collection and
      confirm hydration stops at the 1000/5000 caps (observe log or a counter) and
      memory does not grow unboundedly.
- [ ] Confirm the retry outbox stays at or below 300 and oldest items are evicted
      (observe outbox size / eviction log).
- [ ] Confirm this bounds behavior is active on Cloud Run (not just local).

Observed runtime evidence:
```
<paste real log line / observed value>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____

> Per the ledger, this item needs step-by-step re-verification in a live session
> before it can be marked done.
