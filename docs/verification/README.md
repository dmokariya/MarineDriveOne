# Self-Serve Verification Checklists (FIXED_UNVERIFIED)

This folder lets you (Dinesh) verify each `FIXED_UNVERIFIED` item **yourself** —
without waiting for a live agent session and without an agent fabricating runtime
evidence. Each checklist gives the exact test, lint/build, and runtime steps to
click through, plus a place to record the real evidence you observe.

## Why these exist

`FIXED_UNVERIFIED` means **code exists and (locally) passes tests, but no runtime or
deployment proof has been observed yet**. Per `ENGINEERING.md`, nothing becomes
`VERIFIED` / `COMPLETE` until the named evidence actually passes in the running
environment. These checklists make that evidence capture clickable and repeatable.

## The shared protocol (do for EVERY checklist)

Run these in a clean terminal inside the repo (`/tmp/marinedrive`), then the runtime
steps in the live environment:

```bash
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
npm ci                # reproducible install from the tracked lockfile
npm run lint          # tsc --noEmit -> expect 0 errors
npm run build         # vite + esbuild -> expect success
npm test              # full suite -> expect all pass
```

market session) and record what you actually see.

## How to record a result

- Mark each checkbox `[x]` (or `[ ]` if it did NOT pass).
- In the "Observed evidence" block, paste the actual output / screenshot / log line
  — do **not** write "should work" or describe intent. Only what you observed.
- An item moves to `VERIFIED` / `COMPLETE` in `PROJECT_LEDGER.md` ONLY when its
  checklist shows the required real evidence passing. Never mark it verified from a
  code read alone.
- If a check fails, record the exact error in `PROJECT_LEDGER.md` and file
  `FIXED_UNVERIFIED` — do not relabel it.

## Index

| ID | Owner | Priority | Checklist |
|---|---|---|---|
| GG-034 | SHARED | HIGH | [GG-034-hydration-bounds.md](GG-034-hydration-bounds.md) |
| GG-052 | SHARED | HIGH | [GG-052-portfolio-risk-governor.md](GG-052-portfolio-risk-governor.md) |
| GG-053 | SHARED | HIGH | [GG-053-champion-challenger.md](GG-053-champion-challenger.md) |
| GG-026 | SHARED | LOW | [GG-026-session-export.md](GG-026-session-export.md) |
| GG-MD-WS-002 | SHARED | HIGH | [GG-MD-WS-002-alpaca-websocket-protocol.md](GG-MD-WS-002-alpaca-websocket-protocol.md) |
| GG-MD-CLK-001 | SHARED | HIGH | [GG-MD-CLK-001-us-clock-calendar.md](GG-MD-CLK-001-us-clock-calendar.md) |
| GG-MD-FEED-002 | SHARED | HIGH | [GG-MD-FEED-002-shared-trust-gate.md](GG-MD-FEED-002-shared-trust-gate.md) |

There is also a blank [TEMPLATE.md](TEMPLATE.md) to reuse for any new or adopted item.
