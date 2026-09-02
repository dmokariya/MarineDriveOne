# GG-053 — Phase 7 Champion / Challenger (Shadow-only)

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/championEvaluation.ts` formalizes Shadow-only challenger evaluation with
> multi-day/OOS promotion rules and explicit approval; never auto-promotes to Live
> (`PROMOTE_CHALLENGER_TO_LIVE` forbidden). 9 focused tests + full suite, lint, build
> pass; runtime proof pending.

Key files: `src/utils/championEvaluation.ts`, `test/championEvaluation.ts`,
`test/championLifecycleIntegration.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/championEvaluation.ts` and `test/championLifecycleIntegration.ts` pass in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Confirm an unvalidated challenger does NOT replace the champion (champion
      retained) in a live Shadow session.
- [ ] Confirm promotion requires explicit approval and requires multiple
      days / out-of-sample evidence (no single-day auto-promotion).
- [ ] Confirm auto-trader never promotes to Live from challenger rankings; a
      `PROMOTE_CHALLENGER_TO_LIVE` path is forbidden and absent in runtime logs.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
