# GG-MD-WS-002 — Alpaca WebSocket protocol correction

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> The Alpaca stream layer parses real `['T':…]` array frames, runs an auth/ack
> finite-state machine, enforces monotonic gap detection per-symbol, and coalesces
> bursts under a bounded pending map. `isQuoteTrusted` is shared across HTTP and
> stream so an un-entitled (INDICATIVE) option quote can never be trusted on either
> transport.

Key files: `server/utils/alpacaStreamProtocol.ts`, `server/utils/alpacaStream.ts`,
`src/utils/alpacaStreamManager.ts`, `src/hooks/useAlpacaStreamSync.ts`.

## 1. Automated checks (repo)

- [x] `npm run lint` -> 0 errors
- [x] `npm run build` -> success (vite + server bundle)
- [x] `npm test` -> 81/81 suites pass
- [x] `test/alpacaStream.ts` passes in isolation

Observed evidence:
```
lint (tsc --noEmit): 0 errors
build: both bundles, exit 0
npm test: Suite summary: 81/81 passed; 0 failed; 0 not run.
alpacaStream: pass
```

## 2. Runtime / deployment checks (live Alpaca Paper session)

- [ ] Start the server with Alpaca Paper keys and open the app during US market
      hours; the WS hub authenticates and the transport shows `WS_CONNECTED`.
- [ ] Subscribe a symbol set and confirm the subscription ack acks the requested
      symbols (no silent `SUB_PARTIAL` with zero acked).
- [ ] Confirm stream timestamps advance (monotonic) and no stale replay is
      relabelled as fresh (`isNewerStreamData` drops out-of-order frames).
- [ ] Confirm a burst coalesces under `PENDING_BATCH_CAP` (512) without unbounded
      memory growth.
- [ ] Negative guard: without an OPRA entitlement, option quotes stay
      `INDICATIVE` and never appear as trusted `ALPACA_LIVE` evidence.

Observed runtime evidence:
```
<live Alpaca Paper session required>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: run a live stream session and capture the WS status,
  ack list, and an INDICATIVE quote being blocked.
- Date / session: ____
