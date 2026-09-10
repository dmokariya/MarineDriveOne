# GG-MD-CLK-001 — Server clock (ET calendar / US market hours)

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> The server exposes a US/ET calendar and session clock (IST→ET seam removed, DST
> and US market hours handled, bounded 30-entry cache) so market-session and
> freshness gates use Eastern time rather than IST.

Key files: `src/utils/etClock.ts`, `src/utils/marketCalendar.ts`,
`server/routes/alpacaRoutes.ts` (calendar/clock endpoints).

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success
- [x] `npm test` -> 81/81 suites pass

Observed evidence:
```
lint: 0 errors; build: exit 0; npm test: 82/82 passed.
fix (2026-09-10): ET session extracted to shared server/utils/usMarketSession.ts;
risk-state serves ET; getISTMarketSession now dead code (no callers).
```

## 2. Runtime / deployment checks

- [ ] Call the calendar/clock endpoint and confirm ET date keys and market hours
      (regular + early close + holiday) match the current US session.
- [ ] Confirm the 30-entry cache is bounded (no unbounded growth after repeated
      calls).
- [ ] Negative guard: no IST/India holiday or 09:15 IST session logic remains in
      the session gate.

Observed runtime evidence:
```
<live endpoint call required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: capture an ET calendar response during a US session.
- Date / session: ____
