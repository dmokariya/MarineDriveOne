# GG-050 — Phase 4 Exceptional / event foundation

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> Opportunities now carry NORMAL/STRONG/EXCEPTIONAL_CANDIDATE, event state, and
> bounded runner-policy provenance into positions/evidence without changing normal
> entries/exits; focused tests added, runtime market proof pending.

Key files: `test/exceptionalOpportunity.ts` (event-state + runner-policy provenance).

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/exceptionalOpportunity.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] During a live/Shadow session, observe that new entries record
      NORMAL/STRONG/EXCEPTIONAL_CANDIDATE classification and event state.
- [ ] Confirm normal entries/exits are byte-identical to before the change.
- [ ] Confirm runner-policy provenance is bounded (values are from a closed
      enumeration, never arbitrary) for exceptional candidates.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
