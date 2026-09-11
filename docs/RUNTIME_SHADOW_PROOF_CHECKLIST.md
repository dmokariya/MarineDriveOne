# Runtime Shadow Proof Checklist

## Required environment proof

1. Open the deployed MarineDrive app.
2. Confirm the deployed Git commit SHA matches the commit that passed CI, if a version label/endpoint is available.
3. Confirm Cloud Run is using Node 22+ in the build/deploy settings.
4. Sign in with Google.
5. Confirm the app shows the intended Google account.
6. Do not enable Firebase Anonymous Auth unless the app is intentionally running without Google sign-in. For Dinesh's private terminal, Google sign-in is the preferred identity path.
7. Confirm terminal authentication works.
8. Confirm protected diagnostics routes return 401 without terminal credentials and 200 with valid terminal credentials.
9. Confirm Firestore writes, reads and retry outbox behavior in the deployed project.
10. Confirm failures show in the regression/error viewer without blocking execution.

## Required market-data proof

For each configured executable class, capture whether the app has:

- fresh LTP;
- bid and ask;
- top-of-book or depth;
- volume;
- open interest where required;
- broker timestamp;
- instrument token;
- correct expiry classification.

Classes to inspect: major US equity indices (SPY, QQQ, DIA, IWM), US equities, US index/equity options (OCC symbols), and any explicitly enabled futures.

Suggested method:

1. Connect Alpaca during US market hours.
2. Fetch/refresh live quotes.
3. Open AutoTrader diagnostics/capacity.
4. For each class, record `PASS`, `FAIL` or `NOT ENABLED`.
5. If one class is blocked, copy the exact rejection reason instead of loosening safety gates.

## Required AutoTrader proof

1. Start with Live mode OFF.
2. Clear or review stale Shadow positions before starting the session.
3. Start Shadow AutoTrader.
4. Confirm AutoTrader diagnostics show observed, eligible and blocked counts.
5. Confirm rejection reasons are visible and not repeated as noisy popups.
6. Confirm Shadow broadness is intact: score/EV/delta preferences do not block Shadow when execution evidence is valid.
7. Confirm the capacity panel separates manual Shadow, automated Shadow and Live limits.
8. Confirm no expired setup is repeatedly attempted without refresh/recalibration.
9. Let at least one Shadow position close normally if market conditions produce one.
10. Confirm every opened Shadow position eventually closes or is marked `NEEDS_REVIEW` / `UNVERIFIED_CLOSED` without fabricated exit data.

## Required learning proof

1. Open the Shadow sample / learning-health view.
2. Record total Shadow records.
3. Record trusted AUTO Shadow count.
4. Record exclusion reasons.
5. Confirm verified-versus-total Shadow count increases only for complete trusted AUTO Shadow outcomes.
6. Confirm manual Shadow records remain tagged with manual provenance.
7. Confirm unverified, stale, off-hours, incomplete or synthetic records remain excluded from trusted calibration.
8. Confirm Learning Health shows observed -> executed -> closed -> verified -> calibration eligible -> excluded.
9. Confirm rejected/counterfactual alternatives remain research-only and are not treated as executed trades.

## CAS_CLOSE_FLOW_V1 proof

1. Test only during the intended late-session window.
2. Confirm the strategy is Shadow-only.
3. Confirm missing verified candles, key levels, LTP, depth or expiry context fails closed.
4. Confirm any entered trade has the planned late-session exit behavior recorded.

## Suggested session log

```text
DATE:
MARKET SESSION: OPEN / MIDDAY / AFTERNOON / CLOSE
DEPLOYED COMMIT:
GOOGLE SIGN-IN: PASS / FAIL
TERMINAL AUTH: PASS / FAIL
ALPACA CONNECTED: PASS / FAIL
WEBSOCKET/QUOTE HEALTH:
FIRESTORE CONTINUITY:
AUTOTRADER MODE: SHADOW ONLY
OBSERVED CANDIDATES:
ELIGIBLE CANDIDATES:
BLOCKED CANDIDATES:
TOP BLOCK REASONS:
SHADOW ENTRIES:
SHADOW EXITS:
TRUSTED AUTO OUTCOMES ADDED:
EXCLUDED OUTCOMES:
ANY STALE/EXPIRED SETUP LOOP:
ANY UNVERIFIED LTP/DEPTH/OI ISSUE:
FINAL RESULT: PASS / FAIL / BLOCKED
FOLLOW-UP NEEDED:
```

## Final local decision after a session

Record the session as one of:

- `RUNTIME_VERIFIED_FOR_SHADOW`: deployed build, market data, Shadow entries/exits and learning evidence all behaved as designed.
- `FIXED_UNVERIFIED`: code exists, but market-session evidence is incomplete.
- `BLOCKED`: a specific environment, broker, data, persistence or UI issue prevents reliable Shadow operation.

Do not use runtime proof as live-profit proof. It only proves the app can collect honest Shadow evidence.
