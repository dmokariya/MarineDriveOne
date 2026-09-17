# Nine-batch local handoff — 2026-08-31

> **STATUS: HISTORICAL (superseded).** Frozen at 2026-08-31 wrap-up. The "Still required" column is no longer current; see **`PROJECT_LEDGER.md`** for live status.

User requested wrap-up: preserve implemented work; no further feature expansion, commit, push, deployment or broker actions. Status authority remains PROJECT_LEDGER.md. Tests are fixtures, not evidence of deployed trading or profitability.

| Batch | Saved implementation | Still required |
|---|---|---|
| 1 Automation | Stable entry/exit timers, separate manual/automatic Shadow capacity, corrected action levels, visible worker heartbeat and rejection summaries. | Connected-session proof that AUTO opens and closes once; inspect existing positions before repaired timers run. |
| 2 Learning intake | Verified manual Shadow inclusion with origin retained; bounded journal/outcome ID audit, gaps/duplicates and eligible counts. | Durable readback after refresh/restart; diagnose actual missing historical IDs rather than fabricate or delete evidence. |
| 3 Reconciliation | HTTP/content/schema errors surfaced, stale/unknown Live reconciliation blocked, signed short quantities, failed upstream responses rejected and API JSON 404 fallback. | Establish deployed revision and actual HTML-route failure cause; authenticated read-only broker reconciliation smoke. |
| 4 Metrics | Calculated payoff/profit factor/closed-P&L drawdown; unavailable Sharpe, qualified ranking/probability/audit badges and retrospective suggestions. | Review deployed report scope/values against retained records; no claim of independent audit or profitable edge. |
| 5 Trade consistency | Canonical quote lot size, instrument-neutral action labels, actual exchange on Shadow positions, unknown entry context instead of invented feature defaults. | Representative equity/future/CE/PE runtime preview checks; legacy records and other Greek fallbacks are not comprehensively migrated. |
| 6 Ribbon | Real quote/master metadata drives strike/expiry choices; fresh canonical spots and deduplicated ticker aliases. | Market-hours metadata/subscription coverage and reconnect proof for every configured category. |
| 7 Execution | Five-level quantity-weighted fills, insufficient-depth rejection, entry/exit depth proof, 250ms assumed entry delay with refreshed quote; corrected short-side cost ordering and no duplicated depth slippage charge. | This is simulation, not measured broker latency or queue/partial-fill proof; exit latency is not simulated; market examples remain pending. |
| 8 Improvement evidence | Versioned entry predictions; chronological held-out Brier comparison to frozen training baseline with overlap exclusion, sample/version/uncertainty warnings. | Collect sufficient newly versioned eligible data; prospective independent evaluation. Historical predictions are not backfilled. |
| 9 UI | Secondary broker diagnostics collapsed; duplicate toasts reduced; scenario position controls limited to unverified Shadow research; signal-card detail preserved. | Complete deployed desktop/mobile and keyboard smoke; refresh-control consolidation and broader scenario-control review remain partial. |

## Verification and boundaries

- Final local verification: 30/30 scripted suites passed, zero failed/not run; `npm run lint` (TypeScript) and `npm run build` passed. Added ten focused audit tests plus the prior seven automation tests. Existing bundle-size warning remains. Initial sandboxed rerun could not bind localhost; authorized rerun passed without a test bypass.
- Isolated UI fixtures render actual components without broker access. Full mobile interaction verification was not completed before wrap-up; do not mark responsive acceptance passed.
- New logic uses small modules; no new dependencies, strategies, paid infrastructure or services.
- Browser-owned timers still cannot promise unattended operation after browser closure or suspension.
- Do not enable Live based on these edits. Durable authoritative risk state (GG-030), broker/restart recovery and existing user/environment Live prerequisites remain open.

## After the user pushes and deploys

1. Confirm GitHub Quality passes on the exact pushed commit; identify deployed revision.
2. Review existing open positions and stored stop/target geometry before allowing repaired timers to evaluate them; old records were not silently repriced.
3. In Shadow mode with fresh Kite depth, verify an AUTO entry and closure, and a verified manual closure; compare IDs/origins across journal, outcomes and durable storage after refresh/restart.
4. Check reconciliation JSON/freshness, ribbon metadata, heartbeat, rejection reasons and evidence qualifiers; do not place Live orders for this smoke.
5. Complete mobile navigation/safety-control checks. Keep remaining items FIXED_UNVERIFIED or IN_PROGRESS until their actual acceptance evidence exists.
