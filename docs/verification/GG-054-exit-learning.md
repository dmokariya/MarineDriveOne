# GG-054 — Phase 8 Exit learning (research-only)

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/exitLearningResearch.ts` classifies post-exit path research
> (premature/timely-save/near-optimal) and groups runner/time-stop/partial-exit study
> candidates by strategy; research-only, never changes live exits, falls back to
> NORMAL_DEFENSIVE. 7 focused tests + full suite, lint, build pass; runtime proof
> pending.

Key files: `src/utils/exitLearningResearch.ts`, `test/exitLearningResearch.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/exitLearningResearch.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Confirm the running app records real post-exit path research (premature /
      timely-save / near-optimal) in a log or research view.
- [ ] Confirm live exits are NEVER changed by this research (`mayChangeExits` false).
- [ ] Confirm fallback is NORMAL_DEFENSIVE when the research cannot classify.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
