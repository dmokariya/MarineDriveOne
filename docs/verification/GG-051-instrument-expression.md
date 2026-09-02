# GG-051 — Phase 5 Instrument-expression research

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/instrumentExpressionResearch.ts` compares equity/future/weekly/monthly
> option expressions as research-only (never auto-switches; explicit approval
> required). 6 focused tests + full suite, lint, build pass; runtime proof pending.

Key files: `src/utils/instrumentExpressionResearch.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/instrumentExpressionResearch.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Run the research view and confirm expression comparison results appear for
      equity/future/weekly/monthly.
- [ ] Confirm the app never auto-switches instruments based on this research —
      switching requires explicit approval.
- [ ] Confirm live/shadow behavior is unchanged by the research module.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
