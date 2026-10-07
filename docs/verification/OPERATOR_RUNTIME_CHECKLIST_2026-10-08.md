# Operator runtime checklist — R1/R2/R4/R6 (+ alert, sleep/wake)

> For the actions only you can perform (real Alpaca Paper + US market session +
> hardware). Record each result as a sanitized file under `docs/verification/`
> (audit ID, ET date/time, revision, Paper vs real, feed tier, scenario, expected,
> observed, proof, PASS/FAIL/INSUFFICIENT, uncertainty). Keep secrets and account
> IDs out. Nothing here enables Live capital.

## A. Preconditions (one-time, ~5 min)
1. Confirm Alpaca endpoint is **Paper**: Settings → Connection shows env `PAPER`; Alpaca dashboard is the Paper account.
2. Confirm data feed tier (IEX/SIP) and OPRA entitlement are visible in the header.
3. Sign in with the intended Google operator; confirm terminal auth active.
4. AutoTrader mode = SHADOW. Live arm OFF.

## B. R2 + R1 — one controlled Paper session (needs US regular hours)
*(R2 validates the committed money-path fixes; R1 validates the learning chain.)*

1. Confirm broker + app agree on the test symbol's share/lot representation **before** ordering.
2. Submit **one** controlled Paper **option** entry (manual or via AutoTrader SHADOW → Paper order).
   - **Expect:** the broker order quantity equals the app's **contracts** (NOT 100× the shares). This is the runtime proof for the server option-sizing fix.
3. Watch the fill: confirm order status/filled qty/average price and that the app position quantity is the share-equivalent (contracts × 100).
4. If Alpaca fills partially (or you cancel a resting order): confirm the filled portion is **booked once** and the remainder stays tracked — proof for the partial-fill fix.
5. Close the test position through the normal reduce-only exit.
   - **Expect:** option exit priced at the **executable side**; no duplicate closing order; position flat once.
6. In Evidence Lab / Learning Health, inspect the closed outcome:
   - entry+exit quotes/timestamps, executable-side prices + depth, lot metadata, origin, regime, costs, strategy/prediction versions, `ALPACA_LIVE` provenance;
   - canonical eligibility; the same outcome appears in the closed book, `/api/trade-evidence/outcomes`, and the learning consumer (a green badge alone is insufficient).
7. Refresh and then restart the daemon; confirm **exactly one** persisted outcome (no duplicate/orphan), then gather genuine post-exit quotes and verify R1/W4/W6/W7 together.
8. Record rejected/off-hours/LITE/legacy observations separately with their reasons.

**Acceptance:** broker and app agree for the lifecycle, costs/fills correct, position closes once; a genuine eligible outcome persists once and reaches the correct learning consumer; exclusions stay honest.

## C. R4 — CAS coverage (needs US 15:00–15:55 ET)
1. Observe server SHADOW across 15:00–15:55 ET (before and after 15:30).
2. For eligible contracts, record whether CAS evaluated/emitted/rejected each setup, with genuine candle/level provenance + fresh quotes + required depth.
3. Confirm the shared producer is reached and dispositions show reasons.
**Acceptance:** a qualifying setup emits a correctly-attributed CAS candidate; missing-data/no-pattern setups are explicitly classified. Wiring reachability may be observable even if no valid pattern occurs.

## D. R6 — evidence of edge (long horizon)
1. Collect broad forward Shadow evidence (losses/rejections included) across strategies/instruments/directions/expiries/regimes.
2. Report against the existing targets (**30** preliminary / **100** maturity; `effectiveSampleSize`), unique trading days, OOS windows, costs, drawdown; show INSUFFICIENT/OVERFIT/NO_EDGE honestly.
**Acceptance:** documented out-of-sample results under existing thresholds; research may rank, never auto-promote or upsize.

## E. Alert delivery (needs an authorised destination)
1. Trigger one deduplicated incident locally; confirm dedupe/failure paths.
2. Send one authorised test notification to your configured destination; record receipt/failure. A successful enqueue is not delivery.

## F. R3 full — sleep/wake + browser-closed
1. With SHADOW running, close every browser; confirm server cycles continue (partial PASS already recorded).
2. Suspend/wake the laptop; confirm `wakeRecovery` pauses **new** exposure until fresh quotes reconcile, while exits/protection stay enabled.
3. Reopen and confirm consistent state; review (do not clear) stale positions.

## G. MD-RUNTIME-429 (needs live polling)
1. In a bounded window, capture endpoint/status/timestamp/frequency/retry + any Retry-After for a broker 429; separate it from the 5-min research-pipeline throttle.
2. Only after attribution, consider a bounded backoff reusing existing polling ownership.
