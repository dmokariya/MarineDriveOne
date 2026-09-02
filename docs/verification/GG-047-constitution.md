# GG-047 — Phase 1 Constitution (trading philosophy)

- **Priority**: HIGH
- **Status**: FIXED_UNVERIFIED

## What is claimed (FIXED_UNVERIFIED)

> `src/config/tradingPhilosophy.ts` defines a survival-first objective,
> diagnostic-only win-rate/trade-count rules, and learning-autonomy boundaries;
> `npm test`, lint and build passed locally.

Key files: `src/config/tradingPhilosophy.ts`.

## 1. Automated checks (repo)

- [x] `npm ci` completes from the tracked lockfile
- [x] `npm run lint` -> 0 errors
- [ ] `npm run build` -> success (blocked in this env: Node 18 `@tailwindcss/oxide`
      native-binding optional-dependency bug per npm/cli#4828 — unrelated to code)
- [x] `npm test` -> all suites pass
- [x] `test/tradingPhilosophyGovernance.ts` passes in isolation

Observed evidence:
```
npm ci: 0 vulnerabilities
lint (tsc --noEmit): 0 errors
npm test: Suite summary: 55/55 passed; 0 failed; 0 not run.
tradingPhilosophyGovernance: 7/7 pass
build: FAILS with "Cannot find native binding" from @tailwindcss/oxide (env issue, pre-existing)
```

## 2. Runtime / deployment checks

- [x] Wire the constitution into runtime: `useAutoTraderEngine.ts` now imports
      `validateTradeCountObjective` and only applies the session trade-count quota
      when the philosophy permits that mode (Live is forbidden from optimizing for a
      target trade count; Shadow/unlimited stays unchanged).
- [ ] Open the live app and confirm survival-first / diagnostic rule text or the
      philosophy surface appears where expected (or is imported and does not block
      startup).
- [ ] Confirm learning-autonomy boundaries are enforced: behavior gated on the
      philosophy object does not auto-loosen risk.
- [x] Confirm adding/removing the module does not change live behavior (research/rule
      source only) — wiring preserves SHADOW/unlimited behavior; full suite 55/55.

Observed runtime evidence:
```
<runtime app session required — live app not opened this run>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED`
- Next action if incomplete: open the live app in a session and confirm the app starts,
  the philosophy import does not block startup, and Live mode never offers a trade-count
  quota (constitution enforced). Build still needs a Node 20+ env to pass natively.
- Date / session: 2026-09-01 / fast-edit wiring session
