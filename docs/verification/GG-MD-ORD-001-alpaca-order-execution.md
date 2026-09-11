# GG-MD-ORD-001 — Alpaca order execution (entry/exit/reconciliation)

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> Alpaca order execution is wired into `usePositionManager`/`useZerodhaKiteSync`
> (renamed for US context) and gated by `activeBrokerKind`. Entry, exit, and
> reconciliation flows use the Alpaca REST API. Server-side risk enforcement
> (`riskEnforcement.ts`) blocks new orders when kill switch is active or daily
> loss limit is hit; reduce-only is always allowed.

Key files: `server/routes/alpacaRoutes.ts`, `server/riskEnforcement.ts`,
`src/hooks/usePositionManager.ts`, `src/hooks/useZerodhaKiteSync.ts`.

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success (vite + server bundle)
- [x] `npm test` -> 93/93 suites pass
- [x] `test/alpacaOrderApi.ts` passes in isolation
- [x] `test/serverRiskEnforcement.ts` passes in isolation

Observed evidence:
```
lint (tsc --noEmit): 0 errors
build: both bundles, exit 0
npm test: Suite summary: 93/93 passed; 0 failed; 0 not run.
alpacaOrderApi: pass
serverRiskEnforcement: pass
```

## 2. Runtime / deployment checks (live Alpaca Paper session)

- [ ] Start the server with Alpaca Paper keys; confirm `/api/alpaca/order` is
      reachable and returns a valid response (not 500 or auth error).
- [ ] Submit a paper order via the UI; confirm it appears in Alpaca Paper
      dashboard with status `new` or `accepted`.
- [ ] Confirm the order is recorded in the trade journal with correct symbol,
      quantity, side, and `ALPACA_LIVE` quote source.
- [ ] Confirm exit flow: close a position via the UI; confirm the close order
      executes and the position is reconciled (no phantom/orphan remains).
- [ ] Negative guard: with kill switch active, confirm new order requests are
      rejected with a clear error message; reduce-only is still allowed.
- [ ] Negative guard: with daily loss limit hit, confirm new order requests are
      rejected; reduce-only is still allowed.

Observed runtime evidence:
```
<live Alpaca Paper session required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: run a live Paper order entry/exit round-trip and
  capture the order confirmation, journal record, and risk-gate rejection.
- Date / session: ____
