# GG-MD-FEED-002 — Shared trust gate across HTTP/stream

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> A single `isQuoteTrusted` gate enforces the same trust rule on the HTTP snapshot
> path and the WebSocket stream path: TRADE provenance, non-stale, positive
> lastPrice, usable bid/ask cross, non-null timestamp, and non-INDICATIVE feed
> provenance. INDICATIVE option quotes are blocked on both transports.

Key files: `server/utils/alpacaStreamProtocol.ts` (`isQuoteTrusted`),
`server/routes/alpacaRoutes.ts`, `server/adapters/alpacaAdapter.ts`.

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success
- [x] `npm test` -> 81/81 suites pass
- [x] `test/alpacaQuoteFreshness.ts` passes in isolation

Observed evidence:
```
lint: 0 errors; build: exit 0; npm test: 81/81 passed.
```

## 2. Runtime / deployment checks

- [ ] Fetch an equity snapshot over HTTP and confirm a fresh TRADE quote is
      trusted while a stale one is not.
- [ ] Negative guard: with no OPRA entitlement, an option quote is classified
      `INDICATIVE` and fails `isQuoteTrusted` on both HTTP and stream paths.

Observed runtime evidence:
```
<live Alpaca Paper session required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: capture a trusted equity quote and a blocked
  INDICATIVE option quote in one session.
- Date / session: ____
