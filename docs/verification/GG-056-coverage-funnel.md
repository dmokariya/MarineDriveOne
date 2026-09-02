# GG-056 — Phase 10 Coverage / funnel metrics (monitoring-independent)

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/coverageFunnelMetrics.ts` computes a monitoring-independent
> observed/rejected/executed/verified/learning-eligible funnel that never relabels
> unverified as verified and never narrows discovery. 8 focused tests + full suite,
> lint, build pass; runtime proof pending.

Key files: `src/utils/coverageFunnelMetrics.ts`, `test/coverageFunnelMetrics.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/coverageFunnelMetrics.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Load the coverage/funnel view and confirm it shows observed/rejected/executed/
      verified/learning-eligible stages from the live session.
- [ ] Confirm a missing/off-hours/unverified record is NOT counted as verified in the
      funnel.
- [ ] Confirm the funnel does not narrow exploration.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
