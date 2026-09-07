# MarineDrive Project Ledger

Compact source of truth for unfinished development work. Completed history lives in `docs/COMPLETED_LEDGER.md`; environment/market checks live in `docs/READINESS_CHECKLIST.md`.

## Rules (5 lines)

- Keep exactly one item marked `NEXT`; all others use `NOT_STARTED`, `IN_PROGRESS`, `FIXED_UNVERIFIED`, `BLOCKED`, or `DEFERRED`.
- Never reuse or renumber an ID. Move completed items to `docs/COMPLETED_LEDGER.md` after their named evidence passes.
- Each item stays within seven fields: priority, owner, status, problem, fix, evidence, files/dependency.
- Do not store secrets, account identifiers, trade records, test logs, or long explanations here.
- During fork renames (e.g. `ZERODHA_KITE_LIVE`→`ALPACA_LIVE`), every setter and checker must be renamed atomically. A split rename silently breaks the learning gate; `isTrustedLearningOutcome` will reject all Shadow outcomes with no visible crash.

## Current state snapshot (5 lines)

- **Active priority:** GG-005 — representative verified Shadow sample (BLOCKED_MIGRATION)
- **GG-MD-WS-002:** Alpaca WebSocket protocol correction (FIXED_UNVERIFIED; single NEXT)
- **Touched TS errors:** 86 pre-existing, net −7 after batch, zero in changed files
- **Build:** 79/79 suites pass; `npm run build` green; `npm run lint` 0 errors
- **Next action:** GG-MD-WS-002 — Alpaca WebSocket protocol correction

## Active items (one line each)

| ID | Status | Problem summary |
|---|---|---|
| GG-005 | BLOCKED_MIGRATION | Small/regime-concentrated sample cannot establish repeatable edge |
| GG-MD-WS-002 | FIXED_UNVERIFIED | WS layer: array-frame parsing, auth FSM, monotonic gap detection, bounded coalescing |
| GG-MD-CLK-001 | FIXED_UNVERIFIED | Server clock: IST→ET seam, DST, US market hours, bounded 30-entry cache |
| GG-MD-OPT-001 | NOT_STARTED | No OCC option parser; no Alpaca contract endpoint; display-vs-ID separation missing |
| GG-MD-FEED-002 | FIXED_UNVERIFIED | Shared trust gate across HTTP/stream; INDICATIVE blocked on both transports |

## Deferred items (table)

| ID | Owner | Reason |
|---|---|---|

## Fixed-unverified items (list)

- GG-047: `tradingPhilosophy.ts` survival-first objective wired; runtime enforcement pending
- GG-049: `strategyMandates.ts` versioned metadata attached; no formula changes
- GG-053 Unit 1: champion/challenger lifecycle committed; runtime proof pending
- GG-054: exit-learning research; research-only, never changes live exits
- GG-055: shadow exploration buckets; allocates into CORE/EXPLORATION/CHALLENGER
- GG-056: observability expansion; funnel metrics monitoring-independent
- GG-026: session CSV/JSON export; research-only, summary over verified outcomes only
- GG-029: default-password fallback: `DEFERRED` pending Cloud secrets migration
- GG-007: static IPv4 broker egress IP: deferred during Shadow phase
- GG-008: live broker fills: blocked until ≥30 verified Shadow trades + pilot sign-off
- GG-FUT-01: futures execution: intentionally deferred; discovery/reporting remains

## Historical narrative moved to git commits

All detailed explanations, timestamps, and rationale are preserved in git history. This ledger tracks only current actionable items. Use `git log --oneline` or `git show <commit>` for full history.