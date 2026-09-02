# <ITEM_ID> — <Short Name>

- **Priority**: <HIGH | MEDIUM | LOW>
- **Status**: FIXED_UNVERIFIED (until the runtime/deployment evidence below is observed)

## What is claimed (FIXED_UNVERIFIED)

> <One line: what the code is supposed to do, from PROJECT_LEDGER.md. Not yet proven at runtime.>

Key files: `<path/to/file.ts>`

## 1. Automated checks (repo)

Run these and record the actual result.

- [ ] `npm ci` completes from the tracked lockfile
- [ ] `npm run lint` -> 0 errors (paste output)
- [ ] `npm run build` -> success (paste tail)
- [ ] `npm test` -> all suites pass (paste summary)
- [ ] Focused test file passes in isolation: `<test/file.ts>`

Observed evidence for automated checks:
```
<paste actual output here>
```

## 2. Runtime / deployment checks (click through in the live environment)

live Kite market data. Mark only what you actually observe.

- [ ] <Step 1: where to look, what command or UI to click>
- [ ] <Step 2>
- [ ] <Step 3 — the observed behavior that proves the item works>
- [ ] <Any negative guard: confirm a forbidden behavior does NOT happen>

Observed runtime evidence:
```
<paste real log line / screenshot note / observed values here>
```

## 3. Result

- Status after this run: `FIXED_UNVERIFIED` (default) | `VERIFIED` (only if all
  runtime evidence above passes)
- Next action if incomplete:
- Date / session: ____

> Do not change `PROJECT_LEDGER.md` status to `VERIFIED`/`COMPLETE` unless the
> runtime evidence block above shows the required behavior actually passing.
