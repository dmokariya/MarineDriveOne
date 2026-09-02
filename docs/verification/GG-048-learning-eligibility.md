# GG-048 — Phase 2 Learning eligibility (canonical gate)

- **Priority**: HIGH
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/learningEligibility.ts` is the canonical evidence/session/OOS/regime
> gate, and capital research reuses it; focused tests, lint and build passed locally.

Key files: `src/utils/learningEligibility.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/learningEligibilityCanonical.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Confirm research modules report the same eligibility source (no duplicated
      inline gates) in the running app.
- [ ] Confirm out-of-sample / regime / session eligibility is honored (e.g. OOS
      results are not admitted when in-sample).
- [ ] Confirm nothing loosens live risk gates automatically based on this eligibility.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
