# GG-055 — Phase 9 Shadow exploration buckets

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/shadowExplorationBuckets.ts` separates CORE/EXPLORATION/CHALLENGER
> evidence allocation conceptually; assigns every input to exactly one bucket, never
> narrows discovery, allocates no capital and never changes live sizing. 7 focused
> tests + full suite, lint, build pass; runtime proof pending.

Key files: `src/utils/shadowExplorationBuckets.ts`,
`test/shadowExplorationBuckets.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/shadowExplorationBuckets.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] In a Shadow session, confirm every explored input is assigned to exactly one
      bucket (CORE/EXPLORATION/CHALLENGER) in the logs/view.
- [ ] Confirm exploration is not narrowed (new instruments/strategies still enter
      Shadow).
- [ ] Confirm this allocates no capital and does not change live sizing.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
