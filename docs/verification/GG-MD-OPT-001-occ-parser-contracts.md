# GG-MD-OPT-001 — Alpaca option contracts (OCC parser + endpoints)

- **Priority**: MEDIUM
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `occOptionParser.ts` parses/builds OCC option symbols with ID vs display
> separation (`AAPL240920C00150000` ↔ `AAPL $150.00 Call Sep 20 2024`), validates
> tradability (expiry, strike increment, strike bounds), and the server exposes
> paginated contract, single-contract, quote, batch-quote, and chain endpoints.

Key files: `server/utils/occOptionParser.ts`, `server/routes/alpacaRoutes.ts`,
`test/occOptionParser.ts`.

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success
- [x] `npm test` -> 81/81 suites pass
- [x] `test/occOptionParser.ts` passes in isolation (22/22)

Observed evidence:
```
lint: 0 errors; build: exit 0; npm test: 81/81 passed.
occOptionParser: 22/22 pass.
```

## 2. Runtime / deployment checks

- [ ] Call `/api/alpaca/options/contracts` with a real underlying and confirm real
      OCC IDs, strikes, and expiries come back (not synthetic).
- [ ] Confirm `tradingsymbol` (display) differs from `id`/`symbol` (OCC ID) on a
      returned contract.
- [ ] Confirm pagination returns a `nextPageToken` and caps at 1000 total.
- [ ] Negative guard: a contract with no OPRA entitlement is marked
      `feedProvenance: INDICATIVE`, not trusted `OPRA`.

Observed runtime evidence:
```
<live Alpaca Paper options data required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: fetch a real chain and capture a sample OCC ID +
  display symbol pair.
- Date / session: ____
