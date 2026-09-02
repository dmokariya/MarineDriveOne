# GG-049 — Phase 1 Strategy mandates (metadata)

- **Priority**: HIGH
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/config/strategyMandates.ts` attaches versioned
> COMPOUNDER/ASYMMETRIC/EXCEPTIONAL/RESEARCH metadata to future outcomes without
> changing formulas; focused test, lint and build passed locally.

Key files: `src/config/strategyMandates.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/mandateAwareLearning.ts` passes in isolation (mandate-metadata portion)

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Record a live-market Shadow outcome and confirm the new outcome carries its
      correct mandate metadata (COMPOUNDER/ASYMMETRIC/EXCEPTIONAL/RESEARCH) and
      version.
- [ ] Confirm entry/exit formulas are unchanged (mandate is metadata only,
      not logic).
- [ ] Confirm a mandated outcome appears in the learning/research views with its
      mandate tag.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
