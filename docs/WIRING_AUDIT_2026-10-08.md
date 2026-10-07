# MarineDrive wiring audit — 2026-10-08

Reviewed commit: `bc049e5`. Working tree was clean before this review.

Scope: bounded source-level tracing across server/browser execution, Shadow admission, entry/exit evidence, learning consumers, position reconciliation, and research-screen reachability. This is an app-wide wiring triage, not an exhaustive inspection of every file or a deployed-runtime certification. Prior audit fixes were treated as existing work rather than reported again as new defects.

The initial audit was read-only. The operator subsequently authorized sequential implementation of all listed remediation phases; progress is recorded below. No discretionary broker orders were submitted.

## Findings

### W1 — P1: advisory learning and reporting delay Shadow exit execution

- Evidence: `server/autoTraderExecutor.ts:1648` awaits `ensureBrainEvaluated`; selection recording is awaited at line 1782; `runServerExitCycle` runs only afterward at line 1796.
- `server/marineDriveBrainStore.ts:268` awaits selection-history loading, and line 277 awaits Brain persistence. `server/marineDriveSelectionStore.ts:53,71` loads/persists durable state.
- The cycle overlap guard (`server/autoTraderExecutor.ts:1434`) skips subsequent invocations until the current cycle completes. Error catching handles rejected promises; it does not make slow advisory work independent of execution.
- Impact: a slow advisory refresh or durable write delays server-owned Shadow exits and later cycles. No latency was measured, so an actual missed exit is not claimed. The separate LIVE exit monitor was not established to share this dependency.
- Smallest remediation phase: consume cached advisory state on the execution path, schedule bounded advisory refresh/reporting separately, and prove with a delayed-advisory regression that exit management proceeds.

### W2 — P2: closing-flow strategy coverage differs between browser and server

- Evidence: `src/hooks/useAutoTraderEngine.ts:231` invokes `evaluateCasClosingFlowPortfolio` and merges CAS candidates; `server/autoTraderExecutor.ts:1589-1604` takes signals directly from the common scanner. Targeted searches of the server executor and `signalScanner.ts` found no CAS invocation.
- `src/utils/casStrategy.ts:80-82` defines detection from 15:00 through 15:55 ET. `src/utils/autoTraderCandidatePolicy.ts:103` rejects all candidates after 15:30 ET before its Shadow branch.
- Impact: the server-owned path lacks the browser's closing-flow candidate producer, and the shared policy blocks the final 25 minutes of the strategy's designed detection window. Runtime emission also depends on genuine candles/levels/depth; adding a call alone would not prove coverage.
- The policy additionally restricts non-ORB/non-fallback strategies before 09:45 ET. These are documented policy restrictions, but they conflict with the repository's broad Shadow exploration objective.
- Smallest remediation phase: agree on Shadow coverage intent, wire a canonical CAS producer into server scanning, and test the permitted ET windows without weakening quote, depth, or risk requirements. Any timing-policy change requires explicit authorization.

### W3 — P2: learning badges overstate canonical eligibility

- Evidence: `src/components/positions/TradeBadges.tsx:47-51` derives closed-trade eligibility from verification label, origin, and entry regime. It does not check learning epoch, canonical outcome proof, or the LITE boundary checked by `src/utils/shadowEvidence.ts:94-112`.
- Local reproduction: a pre-epoch AUTO Shadow row marked `VERIFIED_SHADOW` with a known regime displays `Learning: Eligible`, while `isTrustedLearningOutcome` returns false.
- The reproduction is a synthetic in-memory input, not a claim about an observed stored trade. It demonstrates that the badge function can disagree with the trust gate.
- Open rows also display an eligibility label before exit proof exists; their tooltip qualifies this, but the visible label does not distinguish prospective eligibility from accepted learning.
- Smallest remediation phase: present canonical accepted/rejected status and exclusion reason for completed outcomes; use a prospective label for open entries. Preserve the learning gate.

### W4 — P2: scheduled/API exit-learning reports have no exit-path input

- Evidence: `server/learningScheduler.ts:38-40` and `server/routes/learningPipelineRoutes.ts:37-39` pass `counterfactualExits: []` and no replays.
- `src/utils/exitLearningResearch.ts:202-224` creates exit hypotheses from those counterfactual paths, and entry-edge research from replays. Closed trusted outcomes alone do not create either path dataset.
- Impact: these two pipeline entry points cannot generate entry/exit path hypotheses even when the independent browser research view has observations. The scheduler computes its report, logs counts, and retains run status rather than the report itself.
- This does not establish that probability calibration or the separate Brain is broken. It establishes an incomplete research pipeline despite its successful completion status.
- Smallest remediation phase: connect bounded, correctly attributed durable path observations to the reporting consumer and expose path counts/absence reasons. Do not invent paths or alter eligibility math.

### W5 — P2: automatic LIVE reconciliation leaves existing positions stale

- Evidence: `src/hooks/useAlpacaHttpSync.ts:698-740` maps fresh broker positions but uses them only to remove missing symbols or add absent symbols. It does not merge updated quantity/direction/entry price into a position already present under that symbol.
- Manual Sync does merge tracked positions and applies `reconcileBrowserWithServerAuthority` (`src/hooks/useAlpacaHttpSync.ts:817-851`). The automatic path does not apply that overlay.
- Impact: an external partial close or same-symbol position change can leave the main positions table/local position state stale until manual Sync. `LiveBookStrip` independently displays server truth, so the two views can disagree.
- Economic order sizing remains subject to separate server/broker controls; this review does not claim that stale display quantity necessarily causes an oversized broker order.
- Smallest remediation phase: apply canonical authority/merge behavior in automatic reconciliation and test an external partial close plus a direction change.

### W6 — P2: counterfactual research may use another trade's stop

- Evidence: `src/components/research/EvidenceResearchLab.tsx:230` selects the first replay with the same symbol and a finite stop, then passes that stop as the counterfactual trade's initial risk basis at line 236.
- `CounterfactualExitObservation` has a trade ID (`src/utils/opportunityReplay.ts:91`), but this join uses neither that identity nor entry time/direction/entry price.
- Impact: two observations for the same symbol with different stops can produce incorrect 1R/2R benchmark results. A positive `hasRiskBasis` value only proves that some matching-symbol stop exists.
- Smallest remediation phase: require stable trade attribution or explicit exact-match provenance; otherwise show missing risk basis. Research-only outputs must remain research-only.

### W7 — P3: research snapshots do not refresh while the screen stays mounted

- Evidence: opportunity history, exit replay, and counterfactual benchmark computations in `src/components/research/EvidenceResearchLab.tsx:192-246` use `useMemo(..., [])` around mutable-store getters.
- Impact: new observed paths do not update these panels during normal rerenders. An initially empty panel can remain empty until remount, hiding work the code is performing.
- Smallest remediation phase: use an existing bounded observation revision/subscription or an explicit refresh action and verify that a newly completed path becomes visible without remount.

### W8 — P3/design risk: learning sees a shared latest-1,000-row window

- Evidence: `server/tradeEvidenceStore.ts:1130-1138` sorts descending and caps default queries at 1,000 active rows; the scheduler uses that default. `server/marineDriveBrainStore.ts:42,234` explicitly uses the same size, before trusted-evidence filtering.
- Impact: recent unverified/other-mode rows can displace older trusted samples before analysis. Strategy/session diversity can disappear from consumer inputs despite records remaining stored. Whether this is happening now was not measured.
- A bounded query is necessary for free-tier operation; replacing it with an unbounded scan is not an appropriate fix.
- Smallest next step: expose scanned-versus-stored/trusted counts and measure displacement. If material, design bounded pagination or a representative evidence window without changing protected eligibility rules.

## Checks and limits

- Two local reproductions executed successfully using `node --import tsx --input-type=module`: pre-epoch learning-badge disagreement and a quote-approved Shadow CAS candidate rejected at 15:45 ET.
- No app test files were added or modified. Full tests, lint, build, broker calls, production endpoints, generated datasets, and databases were not run/read for this audit.
- The ledger's earlier 248/248 suite and build results are historical claims, not checks rerun here.
- An R-multiple concern was investigated and excluded from confirmed findings: normal trailing updates the separate `trailingStopLossPrice`, so the inspected path did not prove that trailing changes the original stop denominator.
- Technical Chart, Evidence Lab, Brain, historical research, Shadow book, and LIVE book have visible routing/component wiring in the inspected source. Their presence is not proof of successful rendering or usable runtime data.
- Correct actual fills, option unit conversion through a real entry/exit round-trip, deployment/restart durability, feed entitlement, background continuity, and visual behavior still require named runtime evidence.
- Nothing in this audit proves a trading edge or profitability. Reliable execution evidence, correct attribution, representative coverage, and out-of-sample results remain prerequisites for an edge claim.

## Ordered follow-up phases

1. Execution independence (W1), with a focused delayed-advisory regression.
2. Research truthfulness (W3, W6, W7), retaining all canonical learning gates.
3. Server strategy coverage and Shadow timing intent (W2), explicitly authorized before policy edits.
4. Automatic LIVE reconciliation (W5), broker-snapshot scenario tests.
5. Durable exit-research inputs and representative learning visibility (W4, W8), bounded resource use.
6. Deployed end-to-end and visual proof; then expand into uninspected auth, alerts, backups, performance, and strategy-formula scenarios as separately scoped audits.

## Authorized implementation progress

Changes were implemented in sequential bounded phases, preserving the protected learning formulas, eligibility gates, live risk limits, and research-only invariants.

| Finding | Implemented solution | Focused evidence |
|---|---|---|
| W1 | Exits run immediately after quote retrieval; Brain and selection reporting run through a bounded deferred scheduler. | `test/executorAdvisory.ts`; `test/marineDriveBrainResponsibility.ts` |
| W2 | Shared CAS candidate producer wired into browser and server Shadow scanning; genuine fetched candles carry broker dataset provenance; regular-session Shadow exploration no longer inherits live opening/closing restrictions. | `test/casCandidateProducer.ts`; `test/autoTraderCandidatePolicy.ts` |
| W3 | Open entries display pending closure; closed badges use the matching canonical outcome and show unknown/excluded reasons when proof is absent. Both position views use the same badge model. | `test/tradeBadges.ts` |
| W4 | Scheduler, API and research screen receive bounded durable, identity-matched observed paths. New paths require fresh broker observations; legacy unproven paths remain excluded. Missing hypothetical fill/P&L values are not fabricated. | `test/exitResearchInputs.ts` |
| W5 | Automatic reconciliation merges updated broker positions and the canonical server book while preserving Shadow state and lineage. | `test/liveAuthorityReconciliation.ts` |
| W6 | Counterfactual stop attribution requires matching trade identity, symbol, direction and entry price; ambiguous/missing risk remains unavailable. | `test/counterfactualRiskBasis.ts` |
| W7 | The existing Refresh action invalidates research snapshots and retrieves bounded server paths without a new polling loop. | lint/build; research screen rendered after restart |
| W8 | Bounded diagnostics expose stored/scanned/trusted/excluded counts, strategy/session coverage and verified flags outside the window; outside-window canonical eligibility is explicitly unscanned. | `test/evidenceWindowDiagnostics.ts`; authenticated research screen |

W8 measurement found no displaced records in the current runtime dataset. No evidence-window architecture change was justified or implemented. This does not prove that displacement cannot occur as the dataset grows.

### Verification and runtime limits

- Focused tests listed above passed. `npm run lint`, `npm run build`, and `git diff --check` passed.
- The first executable full suite passed 252/253; its sole failure was an old source assertion expecting inline awaited Brain error handling. The assertion was updated to verify deferred error handling; all five checks in that suite passed. The final `npm test` run passed **253/253**, with zero failed or unrun suites.
- The sandbox-only full-suite attempt could not initialize tsx IPC (`EPERM`); those initialization failures were not application test failures. The executable full suite ran with the required local-process permission.
- Restarted the existing local production daemon after the successful build: `/api/health` returned 200 with production status; the new research endpoint returned 401 without authentication.
- Browser session restored, the server restored its open Shadow book, cycles resumed, and the new pending-learning labels rendered. After transient post-restart 401 responses, authenticated Evidence Lab loaded path/window diagnostics successfully.
- Current runtime inputs contain no canonically trusted samples or qualifying new observed exit paths. Historical unproven paths are not promoted. The new observed-path chain still needs a real completed eligible trade followed by genuine post-exit quotes.
- Paper connection and OPRA entitlement were visible, but the US market was closed. Fresh Paper entry/exit fills, option quantity conversion, a complete trusted learning outcome, CAS emission, and whole-browser-closed continuity remain unverified. No safety gate was bypassed to manufacture that proof.
- Broker-order polling previously surfaced HTTP 429; recurrence and request attribution require a separate measured investigation.

These are code-level remediations with partial local runtime evidence, not a full-app certification or evidence of a profitable trading edge.
