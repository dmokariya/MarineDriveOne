# GG-052 — Phase 6 Portfolio risk governor

- **Priority**: HIGH
- **Owner**: SHARED
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `evaluatePortfolioRiskGovernor` measures heat, concentration, duplication, Greeks,
> and event exposure before execution, and emits `NET_GREEK_EXPOSURE_HIGH` /
> `GREEKS_EXPOSURE_TOO_LARGE` when cumulative delta or exposure-to-equity is
> excessive. 7 focused governor tests + full suite, lint, build pass; live runtime
> proof pending.

Key files: portfolio risk governor module (`evaluatePortfolioRiskGovernor`).

## 1. Automated checks (repo)

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success
- [ ] `npm test` -> all suites pass
- [ ] Governor focused test file passes in isolation

Observed evidence:
```
<paste output>
```

## 2. Runtime / deployment checks

- [ ] Pre-trade, confirm governor evaluates heat, concentration, duplication, Greeks,
      and event exposure for the current portfolio.
- [ ] Force (or observe) an over-delta / over-exposure state and confirm
      `NET_GREEK_EXPOSURE_HIGH` / `GREEKS_EXPOSURE_TOO_LARGE` are emitted and block
      the trade.
- [ ] Confirm this is a pre-execution gate and is not weakened by learning.

Observed runtime evidence:
```
<paste real output>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` | `VERIFIED`
- Next action if incomplete:
- Date / session: ____
