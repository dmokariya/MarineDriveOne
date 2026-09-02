# GG-026 — Session CSV/JSON export (research-only)

- **Priority**: LOW
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/utils/sessionExport.ts` derives an IST-date-scoped session and builds honest
> CSV/JSON payloads from signals/trades/verified-outcome rows; research-only
> (`monitoringIndependent:true`, `mayAlterTrading:false`), summary computed over
> verified outcomes only, never relabels unverified rows. 9 focused tests + full
> suite, lint, build pass; UI wiring/deployment proof pending.

Key files: `src/utils/sessionExport.ts`, `test/sessionExport.ts`.

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] `test/sessionExport.ts` passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] In the running app, trigger a session export (CSV and JSON) and confirm the
      output is scoped to an IST date and includes signals/trades/verified outcomes.
- [ ] Confirm summary stats are computed over verified outcomes only (unverified
      rows are excluded or clearly marked, never relabeled).
- [ ] Confirm the export surfaces in the UI where wired, and is read-only (never
      alters trading).

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
