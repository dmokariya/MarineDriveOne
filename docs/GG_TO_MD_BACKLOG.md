# GoldenGate → MarineDrive: gathered change backlog

> **STATUS: FROZEN / SUPERSEDED (2026-09-17).** This is a read-only gathering document from 08 September. The per-task "Work status:" / "Adoption:" lines below are frozen at that date and are **NOT current**. The single source of truth for current status is **`PROJECT_LEDGER.md`** (and `docs/COMPLETED_LEDGER.md`). See the "2026-09-17 implementation update" section for the net result; do not rely on any individual task's stale status below.

Prepared 8 September 2026. **Gathering only. No repository files edited, no commits, no pushes, no deployment and no trading actions.** GoldenGate is always read-only. All implementation recommendations below are proposals for later approval, not instructions to execute now.

## Read this first

GoldenGate is the India source application; MarineDrive is its US/Alpaca derivative. A generic bug fix can be transferable while its broker calls, symbols, fees, timezone and policy thresholds are not. Preserve MarineDrive's existing live-order block, US feed trust, OCC identity and quarantined India evidence. Never bulk-copy or merge GoldenGate into MarineDrive.

The critical findings are operator-token claim decoding without signature verification (GGMD-01), absent server risk admission at the Alpaca order route (03), incomplete emergency recovery (04), fabricated-price Shadow closure (05), and invented strangle fill state on timeout (06). These are source-level findings, not observed production incidents. MarineDrive currently rejects live Alpaca orders; preserve that restriction.

## Frozen source revisions and baseline

- GoldenGate: `dmokariya/GoldenGateTwo` at `ce2659484b2d687e687e40a109f6da4167e65e72`.
- MarineDrive: `dmokariya/MarineDriveOne` at `3d0595b96081d0cbe6728ad206e1852a69af55c4`.
- MarineDrive starts with a README-only root `62379b4`, then imports its application in `58a4a3be0bbec314ab8cfd0fc5db5173a46d0e80` on 2 September.
- Histories have no shared commit. Comparing the imported tree with every one of GoldenGate's 333 reachable commit trees found the closest baseline `003fb7c21f4d15ed04fe352efe6b21c2dce83ef2` (1 September): **313 of 341 imported files exactly match**. The baseline has 334 files; 21 common paths differ and 7 paths exist only in the import. This is a defensible inferred baseline, not proof of the exact remix point. Some adjacent GoldenGate changes may already have been included in the import; current-tree comparison determines adoption.
- Review window: **109 reachable GoldenGate commits after that baseline**, including merge/documentation/superseded changes; **280 net changed paths**. Current trees have **99 byte-identical shared files, 242 differing shared files, 133 GoldenGate-only paths and 36 MarineDrive-only paths**. Counts include tests/docs/config/data filenames; no runtime/seed data contents were opened.
- `GG_TO_MD_CHANGE_REGISTER.md` lists every commit, touched paths, mapped tasks and the inferred-import exceptions. `GG_TO_MD_BACKLOG.json` is the machine-readable task list. File-level identity classifications are mechanical and are not assertions of behavioral equivalence.

## Evidence and limits

Inspected Git history, tracked-file identities, relevant diff hunks, owning modules, call sites, test definitions and existing ledger/audit documents. No dependency installation, application launch, test execution, production access or external broker/rules lookup was performed. This avoids spending credits on runtime work during gathering. Tests named below are **future acceptance requirements**, not tests claimed to have passed.

GoldenGate's `docs/verification/2026-09-08-verification-audit.md` records a different source revision (`90bb476`) and explicitly reports 134/140 suites passed, six missing-dependency load failures, lint failures and missing runtime proof. It also contains later verification annotations. None establishes that the frozen latest GoldenGate HEAD is fully verified. Newer code is a reference, not an automatic gold standard. Specific source caveats include revocation-file test isolation, unbounded permanent outbox retention, diagnostic write acknowledgments and latest dist-serving behavior.

MarineDrive's `2e6a4b8` commit says eight parity modules are complete, but several claimed files are absent (opening dampener, counterfactual benchmark helper, learning dashboards/provenance/routes). Its later security commit includes helpers whose integrations remain incomplete. This report trusts current code over commit prose, cached test counts or ledger labels.

## How a future engineer should use this document

1. Wait for the user's separate Step 2 publishing instruction. Publishing documentation does not authorize implementing every proposal.
2. After approval, place the backlog/register/JSON under MarineDrive documentation and link them from its existing ledger/workflow. Revalidate both HEADs and any changed task areas first; retain this frozen record.
3. Select one explicitly approved task and a small coherent phase. A task is a work package, not one bulk patch: follow MarineDrive’s existing limits (normally at most five files / about 250 changed lines per phase), and separate structural extraction from behavioral changes. Read only its source/target files, named commits and tests. Do not restart a repository-wide audit.
4. Preserve existing MD ownership. `src/utils/strangle/*` is a divergent implementation of upstream `src/utils/strategies/*`; `istClock` is an ET compatibility facade; top-level `services/firestoreDurableStore.ts` must not become a second active owner. Names containing Zerodha may still be compatibility names: inspect call sites before replacing them.
5. Record status as NOT_STARTED → IN_PROGRESS → FIXED_UNVERIFIED → VERIFIED only for the named evidence actually obtained. Record commit, changed paths, tests, runtime gaps and next action. Current adoption classification is separate from implementation status.
6. The existing `ENGINEERING.md` protects learning math/eligibility files and defers some research features. Gathering is permitted; future implementation touching those files needs explicit scope approval. Do not silently rewrite that policy to make a port easier.
7. Keep broker execution independent of reporting/persistence failures. Preserve verified entry/exit evidence, ALPACA_LIVE, source/origin separation, free-tier limits and bounded work. Never manufacture missing prices, Greeks, OI, fill state or evidence of durability.

## Suggested order

Start with 01–08 for identity, admission, exits and recovery. Address 09–12 for evidence continuity and 13–18 for data/execution consistency. **17 is an early dependency for time-sensitive work**, despite its later number. Complete strangle safety before considering lifecycle expansion (20–21). Tasks 19 and 22–26 include policy/research scope decisions. 29 is independently useful for reliability; 34 applies throughout. 32 is preservation, 33 is exclusion, and 35 holds smaller owner-specific UI changes. No item is implicitly approved for implementation.

## 2026-09-17 implementation update

Since this gathering document was written (08 Sep), the following tasks have been implemented in MarineDrive (see `PROJECT_LEDGER.md` / `docs/COMPLETED_LEDGER.md` for evidence): **GGMD-01** (operator token verified), **GGMD-02** (revocation/logout-all), **GGMD-03** (server risk admission), **GGMD-04** (honest kill-switch reporting), **GGMD-05** (no fabricated Shadow exit), **GGMD-06/07** (strangle recovery + durable basket), **GGMD-09/10/11/12** (durability/provenance/lifecycle/EOD), **GGMD-13** (candidate evidence + capacity observation), **GGMD-14** (canonical spread gate), **GGMD-15** (acknowledged-trade accounting), **GGMD-16** (honest microstructure), **GGMD-17/18** (US session + frozen decision snapshot), **GGMD-22** (candidate/opportunity evidence), **GGMD-23** (entryExitReplay + giveback/exit-retention), **GGMD-24/25/26/27** (reporting/dashboard/regime/option-chain), **GGMD-29/30/31** (bootstrap/alerts/resume), **GGMD-34** (verification framework). Remaining: **GGMD-08** (user scope, deferred), **GGMD-19/20/21** (opening-burst/strangle-lifecycle, deferred), **GGMD-28/043-fees** (INR→USD rename, blocked pending approval), and runtime proof (Phase 4). The detailed sections below retain their original wording for reference; statuses may be stale.

## Task index

| Task | Change | Current adoption |
|---|---|---|
| [GGMD-01](#ggmd-01) | Verify operator identity cryptographically | PARTIAL — CORRECTION REQUIRED |
| [GGMD-02](#ggmd-02) | Remove default terminal credentials and introduce revocable sessions | MISSING / DIVERGED |
| [GGMD-03](#ggmd-03) | Enforce kill switch and risk controls at the Alpaca order boundary | MISSING AT ALPACA ROUTE |
| [GGMD-04](#ggmd-04) | Complete emergency-stop latching and broker-confirmed recovery | PARTIAL — CORRECTION REQUIRED |
| [GGMD-05](#ggmd-05) | Never fabricate a Shadow exit when executable evidence is unavailable | MISSING — CONFIRMED CODE GAP |
| [GGMD-06](#ggmd-06) | Replace simplified strangle recovery with observed-state safety | PARTIAL — CORRECTION REQUIRED |
| [GGMD-07](#ggmd-07) | Persist in-flight baskets and gate restart recovery | MISSING |
| [GGMD-08](#ggmd-08) | User-scoped browser state and exclusive dispatch ownership | PARTIAL / MISSING USER SCOPE |
| [GGMD-09](#ggmd-09) | Preserve evidence through reset, restart and bounded caches | PARTIAL — NEW DURABILITY DESIGN MISSING |
| [GGMD-10](#ggmd-10) | Persist complete decision and provenance records | PARTIAL — FIELDS/WIRING MISSING |
| [GGMD-11](#ggmd-11) | Append order lifecycle events and reconcile restored state | PARTIAL — LIFECYCLE EVENTS MISSING |
| [GGMD-12](#ggmd-12) | Canonical EOD report, revisions, exports and honest health | PARTIAL — CANONICAL REPORT MISSING |
| [GGMD-13](#ggmd-13) | Make Shadow broad exploration consistent end to end | PARTIAL — POLICY PRESENT, FULL PIPELINE UNPROVEN |
| [GGMD-14](#ggmd-14) | Unify spread calculation and explicit quote contracts | PARTIAL — DIFFERENT CONTRACTS |
| [GGMD-15](#ggmd-15) | Correct entry capacity and acknowledged-trade accounting | PARTIAL — NEW ACCOUNTING MISSING |
| [GGMD-16](#ggmd-16) | Honest microstructure and actual-versus-expected execution metrics | MISSING |
| [GGMD-17](#ggmd-17) | Adapt all new time-sensitive features to one valid US session source | ADAPTATION DEPENDENCY — EXISTING MD DEFECTS |
| [GGMD-18](#ggmd-18) | Capture immutable decision-time and multi-timeframe context | MISSING / PARTIAL TYPES |
| [GGMD-19](#ggmd-19) | Opening-burst replay policy without phantom execution | MISSING — POLICY ADAPTATION REQUIRED |
| [GGMD-20](#ggmd-20) | Complete rolling-strangle Shadow lifecycle and typed preflight | PARTIAL — UI/HELPERS NOT EQUIVALENT |
| [GGMD-21](#ggmd-21) | Strangle structure evidence, risk divergence and earned promotion | PARTIAL — SIMPLIFIED PROMOTION |
| [GGMD-22](#ggmd-22) | Permanent candidate decisions and opportunity-expression history | MISSING |
| [GGMD-23](#ggmd-23) | Counterfactual exits, giveback and sampled replay research | MISSING — RESEARCH EXTENSION |
| [GGMD-24](#ggmd-24) | Independent-sample, spread and session evidence reporting | PARTIAL — NEW METRICS MISSING |
| [GGMD-25](#ggmd-25) | Learning endpoints, dashboard and real-sample funnel | MISSING DESPITE PARITY CLAIM |
| [GGMD-26](#ggmd-26) | Honest regime discovery and per-symbol classification state | MISSING / DIVERGED |
| [GGMD-27](#ggmd-27) | Option-chain honesty and null-safe rendering | PARTIAL — UPSTREAM FIXES MISSING |
| [GGMD-28](#ggmd-28) | Accurate net P&L, audit badges and fee attribution | PARTIAL — REVIEW REMAINING CONSUMERS |
| [GGMD-29](#ggmd-29) | Bootstrap crash recovery, diagnostics and deployment packaging | PARTIAL — BASIC ERROR BOUNDARY ONLY |
| [GGMD-30](#ggmd-30) | Operational alerts and bounded user feedback | MISSING / PARTIAL UI |
| [GGMD-31](#ggmd-31) | Operator readiness, safe resume and clearer action feedback | PARTIAL — ADAPT UI BEHAVIOR |
| [GGMD-32](#ggmd-32) | Preserve MarineDrive broker/feed/contract improvements and quarantine | ALREADY PRESENT IN MD — PRESERVE |
| [GGMD-33](#ggmd-33) | Exclude India-only futures and Live-strangle policy from automatic sync | NOT APPLICABLE AS A DIRECT PORT |
| [GGMD-34](#ggmd-34) | Verification workflow, dependency reproducibility and build-cache honesty | PARTIAL — STALE/DIVERGENT CLAIMS |
| [GGMD-35](#ggmd-35) | Smaller UI fixes and compatibility changes without a bulk overwrite | MIXED — REVIEW BY OWNER |

<a id="ggmd-01"></a>
## GGMD-01 — Verify operator identity cryptographically

**Adoption:** PARTIAL — CORRECTION REQUIRED. **Work status:** NOT_STARTED. **Dependencies:** None.

**GoldenGate changes:** GoldenGate added independent operator proof for high-consequence actions and later support for verified Google and Firebase identities, in addition to the terminal session.

**MarineDrive now:** MarineDrive requireOperatorAuth parses the middle JWT segment with Buffer/JSON and trusts its email. It reads aud without validating it, does not verify the signature, and skips the check when NODE_ENV=test. Thus its dual-layer label does not establish a verified second layer. The decoded claim should not authorize an action.

**What MarineDrive should do:** 1. Replace claim decoding with an injectable server verification function. 2. Validate signature or provider verification response, issuer, intended audience/project, expiry, verified identity and MarineDrive allowlist. 3. Keep terminal authentication AND verified operator proof on kill/disarm/reset actions. 4. Replace environment-wide test bypass with deterministic verifier injection; test the actual middleware composition.

**US adaptation / boundaries:** Use MarineDrive identity configuration, not upstream default emails, Firebase project/key, session namespace or broker credentials. Inspect the upstream fallback-verification contract before reuse; mere network success is not sufficient.

**Acceptance evidence required:** Adapt GG test/operatorAuth.ts and test/terminalAuthentication.ts: forged payload rejected; wrong audience/project, expiry, unverified email, missing terminal session and provider outage rejected; valid configured identity accepted. No credentials in responses/logs.

**GoldenGate reference files:** `server/operatorAuth.ts`, `server/routes/riskRoutes.ts`.

**MarineDrive owning files:** `server/operatorAuth.ts`, `server/routes/riskRoutes.ts`.

**Source commits:** [67b48d5](https://github.com/dmokariya/GoldenGateTwo/commit/67b48d523b63d556df3266ac7af0f8d1429b3461), [3fa997e](https://github.com/dmokariya/GoldenGateTwo/commit/3fa997efc7d70e0373503af5d6a00036c60d7356), [8537316](https://github.com/dmokariya/GoldenGateTwo/commit/8537316e331bf738efd4fc06aedc29b12cadf526).

<a id="ggmd-02"></a>
## GGMD-02 — Remove default terminal credentials and introduce revocable sessions

**Adoption:** DIVERGED (password removed; full upstream identity/role/revocation contract NOT ported). **Work status:** FIXED_UNVERIFIED (2026-09-10, MarineDrive GG-029).

**GoldenGate changes:** Upstream removed the built-in password, introduced identity/role-bearing signed sessions and Google login, added admin logout-all using an issuance cutoff, and hardened the loopback-only development login. Later commits revise the earlier auth approach.

**MarineDrive now:** MarineDrive has no built-in password and mints terminal sessions only from a Google-verified ID token for an allowlisted operator (`server/terminalAuth.ts`, `server/utils/googleIdToken.ts`); it still uses the older expiry/signature session token without the upstream identity, role or revocation contract.

**What MarineDrive should do:** 1. Configure required server secret/identity settings and fail closed when absent. 2. Port the final session schema and validation coherently across server and client; expire old sessions deliberately. 3. Add identity-based authorization and explicit logout-all semantics. 4. Store revocation state under the isolated configured data directory and make persistence failure visible. 5. Verify production dev-login denial independently of how assets are served.

**US adaptation / boundaries:** Never copy upstream credentials/default operator identities. A local file cutoff does not prove cross-instance revocation: document deployment scope and require consistent durable revocation before claiming global logout. Do not blindly port upstream process.cwd()/data writes, which the audit identifies as a test side effect.

**Acceptance evidence required:** Adapt test/terminalAuthentication.ts: missing config, tampering, legacy token, expired/revoked token, non-admin logout-all and remote/proxy dev login denied; isolated restart retains cutoff. Browser lock/login/logout flow tested.

**GoldenGate reference files:** `server/terminalAuth.ts`, `src/utils/authSession.ts`, `src/components/TerminalSecurityLock.tsx`.

**MarineDrive owning files:** `server/terminalAuth.ts`, `src/utils/authSession.ts`, `src/components/TerminalSecurityLock.tsx`.

**Source commits:** [7aff9a3](https://github.com/dmokariya/GoldenGateTwo/commit/7aff9a33cd1e749734268e25e957a9231849dbcc), [4b7ee63](https://github.com/dmokariya/GoldenGateTwo/commit/4b7ee63e5511145c02bad51288560795f2db343a), [66ab3ef](https://github.com/dmokariya/GoldenGateTwo/commit/66ab3ef6b609fb8e18e55b85f9a080f0c7bee196), [90bb476](https://github.com/dmokariya/GoldenGateTwo/commit/90bb476d5afa44286af953d58710d4a468fc66be), [eb033f9](https://github.com/dmokariya/GoldenGateTwo/commit/eb033f986681a3e0fa48ad52863a32afa010c74f), [bac72f5](https://github.com/dmokariya/GoldenGateTwo/commit/bac72f51cc3e65bc8a32498ba709fd8c258b0299), [8537316](https://github.com/dmokariya/GoldenGateTwo/commit/8537316e331bf738efd4fc06aedc29b12cadf526).

<a id="ggmd-03"></a>
## GGMD-03 — Enforce kill switch and risk controls at the Alpaca order boundary

**Adoption:** ADOPTED — SERVER RISK ADMISSION. **Work status:** FIXED_UNVERIFIED (2026-09-11: `server/riskEnforcement.ts` runs before placeOrder; kill-switch/loss/consecutive-loss blocks new exposure, reduce-only flattening always allowed; `test/serverRiskEnforcement.ts` green. Runtime deploy proof still required).

**GoldenGate changes:** GoldenGate checks persistent risk immediately before order routing, including kill state and live daily/consecutive-loss limits; later fixes improve risk-state semantics and avoid double-counting orders on trade completion.

**MarineDrive now:** MarineDrive /api/alpaca/order has terminal auth, a paper-only guard, credential validation, body validation, accountGate and stable client-order-id handling, but no imported enforceServerTradeRisk or persisted kill-switch check before placeOrder. Browser gating is not equivalent to server enforcement.

**What MarineDrive should do:** 1. Add a broker-neutral server admission function using authenticated account/mode and persistent risk state. 2. Run it immediately before adapter.placeOrder and cover every order entry route. 3. Distinguish new exposure from authorized risk-reducing cancel/close recovery so a halt cannot make flattening impossible. 4. Correct counter ownership and preserve per-user/global latch separation. 5. Keep idempotent attempt IDs and accountGate.

**US adaptation / boundaries:** Keep !adapter.isPaper rejection intact; this task does not enable Live. Translate currency/account context to USD and US session boundaries. Do not subject broad local Shadow research to live profitability filters. Define local Shadow versus Alpaca paper explicitly.

**Acceptance evidence required:** Adapt test/serverRiskEnforcement.ts, test/durableRiskStore.ts and MD test/alpacaOrderIdempotency.ts: direct HTTP entry under halt blocked with zero broker calls; separate accounts isolated; loss limits and rollover correct; retries do not double-count; approved close/cancel can reduce exposure.

**GoldenGate reference files:** `server/riskEnforcement.ts`, `server/riskStore.ts`, `server/routes/zerodhaRoutes.ts`.

**MarineDrive owning files:** `server/routes/alpacaRoutes.ts`, `server/riskStore.ts`, `server/adapters/alpacaAdapter.ts`.

**Source commits:** [b8767a7](https://github.com/dmokariya/GoldenGateTwo/commit/b8767a73216cd290a564648f515da0ada0593a04), [4fe14c9](https://github.com/dmokariya/GoldenGateTwo/commit/4fe14c96218b0cd809aff34346dcff726c70e615), [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0), [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24).

<a id="ggmd-04"></a>
## GGMD-04 — Complete emergency-stop latching and broker-confirmed recovery

**Adoption:** PARTIAL — CORRECTION REQUIRED. **Work status:** NOT_STARTED. **Dependencies:** GGMD-01, GGMD-03, GGMD-05.

**GoldenGate changes:** Upstream adds persistent emergency latches, explicit operator disarm, pending disconnected square-off records and recovery handling rather than assuming immediate flattening.

**MarineDrive now:** MarineDrive has latch and server manifest helpers, but App.handleExecuteEmergencyKillSwitch invokes async exits without awaiting them and announces all positions squared off immediately. pendingSquareOffDispatch imports a server module directly into client code, clears entries on a boolean acknowledgment and constructs NFO/CE-PE legacy payloads. Hook dispatch is tied to a dirty-to-clean reconciliation transition.

**What MarineDrive should do:** 1. Trace modal -> handler -> server latch -> browser latch as one integration. 2. Report halted, exit requested, pending and confirmed-flat separately. 3. Replace direct server imports with authenticated manifest API access. 4. Recover using broker position/order state, residual quantity and idempotent close commands, not a new-entry signal. 5. Retain unresolved records through reload and partial fills; only broker proof clears them. 6. Handle startup already-clean and unavailable reconciliation explicitly.

**US adaptation / boundaries:** Use Alpaca instrument IDs/OCC parsing and account identity. Never reintroduce NFO or classify US options by CE/PE substring. User-level disarm cannot release global/other-user halts.

**Acceptance evidence required:** Adapt GG test/emergencyLatch.ts, test/pendingSquareOffManifest.ts and MD kill-switch/restart suites: offline stop, reload, already-clean startup, late/partial/rejected close, wrong account, double click and unknown broker state. No false flat message.

**GoldenGate reference files:** `src/App.tsx`, `src/utils/emergencyLatch.ts`, `src/utils/pendingSquareOffManifest.ts`, `server/riskStore.ts`.

**MarineDrive owning files:** `src/App.tsx`, `src/utils/emergencyLatch.ts`, `src/utils/pendingSquareOffDispatch.ts`, `server/pendingSquareOffManifest.ts`, `src/hooks/useAutoTraderEngine.ts`.

**Source commits:** [67b48d5](https://github.com/dmokariya/GoldenGateTwo/commit/67b48d523b63d556df3266ac7af0f8d1429b3461), [3fa997e](https://github.com/dmokariya/GoldenGateTwo/commit/3fa997efc7d70e0373503af5d6a00036c60d7356), [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24).

<a id="ggmd-05"></a>
## GGMD-05 — Never fabricate a Shadow exit when executable evidence is unavailable

**Adoption:** ADOPTED — DEFERRED EXIT CONTRACT. **Work status:** FIXED_UNVERIFIED (2026-09-11: unverified Shadow exit returns approved=false with price 0; caller keeps position open with pending reason + bounded retry, no P&L/journal/EXITED; OCC option detection via parser. `test/shadowExitUnverified.ts` green).

**GoldenGate changes:** Upstream uses a non-fill sentinel for unverified exits and makes the position manager defer closure until a fresh executable quote exists; entry/exit metadata remains honest.

**MarineDrive now:** MarineDrive prepareShadowPositionExit falls back to pos.currentPrice. Its caller proceeds to journal, counterfactual registration and EXITED order state even when hasVerifiedExitEvidence=false, downgrading the source to ESTIMATED_TICK. Excluding it from trusted learning does not make the fill real.

**What MarineDrive should do:** 1. Return an explicit blocked/deferred exit result (or carefully handled sentinel). 2. Stop all close, realized-P&L, journal-outcome and EXITED mutations on that result. 3. Keep the position open with a visible pending-exit reason and bounded retry on fresh quotes. 4. Reuse executable opposite-side depth for successful exits. 5. Audit emergency and automated callers for the same result contract.

**US adaptation / boundaries:** Preserve ALPACA_LIVE and feed-entitlement checks. Identify US options via instrument metadata/OCC parser rather than CE/PE suffix. Do not invent OI or depth to make an exit eligible.

**Acceptance evidence required:** Port test/shadowExitUnverified.ts; add OCC option cases: missing/stale/crossed/wrong-contract quote keeps position open, no realized outcome, fresh matching quote closes once at executable side. Existing shadowEvidence tests still pass.

**GoldenGate reference files:** `src/utils/shadowExecutionPreparation.ts`, `src/hooks/usePositionManager.ts`.

**MarineDrive owning files:** `src/utils/shadowExecutionPreparation.ts`, `src/hooks/usePositionManager.ts`.

**Source commits:** [19d0bdb](https://github.com/dmokariya/GoldenGateTwo/commit/19d0bdbb9c97fdd991bba7756f527dbc780b2cbe), [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf).

<a id="ggmd-06"></a>
## GGMD-06 — Replace simplified strangle recovery with observed-state safety

**Adoption:** ADOPTED — NO INVENTED FILLS. **Work status:** FIXED_UNVERIFIED (2026-09-11: `checkRollOrphanTimeout` sets TIMEOUT not FILLED; added `normalizeBrokerLegState` + `resolveRollRecoveryFromBrokerState` (COMPLETE/UNWIND/ESCALATE); `test/strangleBrokerStateScenarios.ts` green).

**GoldenGate changes:** GoldenGate evolves basket states into quantity-aware broker reconciliation, cancel-before-flatten, bounded latency-aware deadlines and sequential close-confirm-open-confirm rolling. Unknown or partial status is not a completed fill.

**MarineDrive now:** MarineDrive checkRollOrphanTimeout explicitly changes a SUBMITTED leg to FILLED to trigger unwind after a fixed three seconds. That invents broker state. Its strangle modules are separate implementations under src/utils/strangle, not copies of the richer upstream strategies modules; inspect actual wiring before treating any helper as active.

**What MarineDrive should do:** 1. Remove invented state transitions. 2. Normalize Alpaca status/fill quantities into a typed broker result. 3. On deadline, request cancel/probe; only confirmed sibling cancellation/rejection allows measured residual flattening. A sibling fill reconciles the pair; unknown state escalates. 4. Roll sequentially with closure confirmed before replacement. 5. Keep operation locks, unique attempt IDs and recovery state until confirmed flat.

**US adaptation / boundaries:** Keep ROLL_LIVE_ARMED=false and the server paper-only guard. Do not copy Zerodha statuses or order shapes; use the MD adapter contract. Preserve US quantity units and contract multipliers.

**Acceptance evidence required:** Adapt test/strangleOrphanRecovery.ts, test/sequentialStrangleRoll.ts, test/strangleBrokerStateScenarios.ts: late sibling fill, cancel/fill race, partial close, rejected unwind, unknown response and duplicate action. Timeout alone never yields FILLED.

**GoldenGate reference files:** `src/utils/strategies/strangleOrphanRecovery.ts`, `src/utils/strategies/strangleRollExit.ts`, `src/utils/strategies/strangleReconciliation.ts`, `src/utils/strategies/strangleBasketState.ts`.

**MarineDrive owning files:** `src/utils/strangle/strangleRollExit.ts`, `src/utils/strangle/strangleReconciliation.ts`, `src/utils/strangle/strangleBasketState.ts`.

**Source commits:** [7d36222](https://github.com/dmokariya/GoldenGateTwo/commit/7d362228c4bafae88cb6f832f39e061218b09140), [ed9ef1d](https://github.com/dmokariya/GoldenGateTwo/commit/ed9ef1d26f982d525a51a3f37bb4880811dfd7f0), [13308d0](https://github.com/dmokariya/GoldenGateTwo/commit/13308d0050a0eb747f267113629817a66a434cff), [bcec0b2](https://github.com/dmokariya/GoldenGateTwo/commit/bcec0b254ca513abd84693e4afb260723dcb8dc9), [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861), [ff3cc07](https://github.com/dmokariya/GoldenGateTwo/commit/ff3cc0704c3453c6a9071483cd4d4b1d210a3a12), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24).

<a id="ggmd-07"></a>
## GGMD-07 — Persist in-flight baskets and gate restart recovery

**Adoption:** ADOPTED — DURABLE BASKET JOURNAL. **Work status:** FIXED_UNVERIFIED (2026-09-11: `server/inFlightBasketStore.ts` account/mode-scoped durable journal, restart-surviving, resolved-only retention bound, conflict-exposure guard; `test/inFlightBasketJournal.ts` green).

**GoldenGate changes:** Upstream adds a durable basket journal, unresolved-basket reads, explicit state/resolve endpoints and a separate execution-audit journal. Startup blocks new concurrent opens on an unresolved underlying; resolved history has bounded retention.

**MarineDrive now:** MarineDrive lacks the inFlightBasketStore, inFlightBasketJournal and orphanUnwindAudit modules and their routes. Its station keeps deployment status in component state, so that status is not restart evidence.

**What MarineDrive should do:** 1. Add account/mode-scoped durable basket records containing leg IDs, submitted/filled quantities, states and timestamps. 2. Restore unresolved records at startup and reconcile with broker truth. 3. Block only conflicting new exposure while recovery remains unresolved. 4. Persist audit events without making audit outages block exits. 5. Bound reads/retention without discarding unresolved risk; validate all state transitions and resolution authority.

**US adaptation / boundaries:** Use MarineDrive data-directory settings and Alpaca IDs. Do not equate a journal row with an actual fill. Distinguish working-disk persistence from permanent cloud durability.

**Acceptance evidence required:** Adapt test/inFlightBasketJournal.ts and test/orphanUnwindAuditPersistence.ts in isolated temporary directories: process restart after first-leg fill, duplicate writes, unknown state and retention pressure preserve unresolved exposure.

**GoldenGate reference files:** `server/inFlightBasketStore.ts`, `src/utils/inFlightBasketJournal.ts`, `src/utils/orphanUnwindAudit.ts`, `server/routes/tradeEvidenceRoutes.ts`.

**MarineDrive owning files:** `server/routes/tradeEvidenceRoutes.ts`, `src/components/signals/RollingStrangleStation.tsx`.

**Source commits:** [2f5d76f](https://github.com/dmokariya/GoldenGateTwo/commit/2f5d76fc94052451b20d7b61604b2068f68ae705), [10af494](https://github.com/dmokariya/GoldenGateTwo/commit/10af494b65d42a75f64bd5d8dd983c640f28b569), [b88e28b](https://github.com/dmokariya/GoldenGateTwo/commit/b88e28b09ca3bd0281d770b9a16a012608fc6ee6).

<a id="ggmd-08"></a>
## GGMD-08 — User-scoped browser state and exclusive dispatch ownership

**Adoption:** PARTIAL / MISSING USER SCOPE. **Work status:** NOT_STARTED. **Dependencies:** GGMD-02.

**GoldenGate changes:** Upstream scopes browser account state and execution locks by signed-in identity, adds fallback leader coordination and an explicit monitor-mode state.

**MarineDrive now:** MarineDrive still uses global marinedrive_positions and marinedrive_order_history keys in App; userScopedStorage and crossTabCoordinator are absent. It has an existing Web Locks owner helper and outbox ownership rules, so these should be extended rather than replaced wholesale.

**What MarineDrive should do:** 1. Introduce canonical account/user-scoped keys with a deliberate legacy migration policy. 2. Scope positions, orders, broker metadata and latches; clear in-memory state on account changes. 3. Scope dispatch ownership to the actual broker account, not only browser email. 4. If adding fallback leadership, prove exclusive dispatch during startup, disconnect and takeover; fail closed until ownership is known. 5. Keep outbox owner checks.

**US adaptation / boundaries:** Two operators sharing one Alpaca account must not acquire independent permission to trade it just because their emails differ. Never migrate India credentials into new namespaces.

**Acceptance evidence required:** Adapt test/multiUserClientStorage.ts, test/crossTabLeadership.ts and MD ownership suites: A/B account switch, shared broker account, two tabs, no Web Locks, reload and crash takeover. No shared positions or duplicate orders.

**GoldenGate reference files:** `src/utils/userScopedStorage.ts`, `src/utils/crossTabCoordinator.ts`, `src/utils/autoTraderOwnership.ts`, `src/hooks/useAutoTraderOwnership.ts`.

**MarineDrive owning files:** `src/App.tsx`, `src/utils/autoTraderOwnership.ts`, `src/hooks/useAutoTraderOwnership.ts`, `src/utils/outboxOwnership.ts`.

**Source commits:** [d959f0c](https://github.com/dmokariya/GoldenGateTwo/commit/d959f0c5c0b3173e66b1906805526526085fa4a8), [1d52503](https://github.com/dmokariya/GoldenGateTwo/commit/1d52503272db9d028ba15672f9cd4d9fe27f7807), [3fa997e](https://github.com/dmokariya/GoldenGateTwo/commit/3fa997efc7d70e0373503af5d6a00036c60d7356), [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861).

<a id="ggmd-09"></a>
## GGMD-09 — Preserve evidence through reset, restart and bounded caches

**Adoption:** PARTIAL — NEW DURABILITY DESIGN MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-08; storage-policy decision before cloud activation.

**GoldenGate changes:** GoldenGate adds bounded outcome-sync retry/error capture, non-destructive session epochs, archive-aware outbox retention and restored durable outcome writes. Permanent history is distinguished from bounded working caches.

**MarineDrive now:** MarineDrive outcome persistence logs a failed HTTP write but has no upstream bounded-retry helper. Its calibrator explicitly omits Firestore writes and App marks durability checks SKIPPED. It also has two firestoreDurableStore.ts paths (src/services and top-level services), which must not become competing owners.

**What MarineDrive should do:** 1. Trace the active persistence import graph. 2. Port bounded retry with visible failure state and stable IDs. 3. Reset session/risk counters without deleting historical evidence; introduce session versioning. 4. Separate bounded caches from acknowledged permanent storage and unresolved outbox records. 5. Choose an explicit quota-safe archival policy before enabling additional cloud writes; document behavior on local quota exhaustion.

**US adaptation / boundaries:** Do not blindly copy upstream unbounded permanent-evidence outbox exemption: it can outgrow browser storage. Do not restore quarantined India seeds or auto-enable cloud writes simply for parity. Preserve account isolation and free-tier constraints.

**Acceptance evidence required:** Adapt test/outcomeSyncPersistence.ts, test/historyPersistenceGuard.ts, test/durableBounds.ts: HTTP failure/retry, restart, reset, storage quota and owner switch retain or explicitly report undelivered evidence. No claim of durability without readback.

**GoldenGate reference files:** `src/utils/probabilityCalibrator.ts`, `src/utils/durableBounds.ts`, `src/services/firestoreDurableStore.ts`, `server/tradeEvidenceStore.ts`, `server/riskStore.ts`.

**MarineDrive owning files:** `src/utils/probabilityCalibrator.ts`, `src/utils/durableBounds.ts`, `src/services/firestoreDurableStore.ts`, `server/tradeEvidenceStore.ts`, `server/riskStore.ts`, `src/App.tsx`.

**Source commits:** [f48055d](https://github.com/dmokariya/GoldenGateTwo/commit/f48055ded0238fa60eb440a105f55a753242b61a), [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696), [b0c1592](https://github.com/dmokariya/GoldenGateTwo/commit/b0c1592b3eaca856976b7a2c2ba21fa724ea4147), [7aff9a3](https://github.com/dmokariya/GoldenGateTwo/commit/7aff9a33cd1e749734268e25e957a9231849dbcc).

<a id="ggmd-10"></a>
## GGMD-10 — Persist complete decision and provenance records

**Adoption:** PARTIAL — FIELDS/WIRING MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-09, GGMD-18.

**GoldenGate changes:** Upstream adds SQLite decision_context, exit_benchmarks and provenance storage/readback, preserves prediction/strategy context from entry, and retains giveback diagnostics through hydration.

**MarineDrive now:** MarineDrive has some original outcome/version fields but lacks the upstream decision_context/provenance column pipeline and associated round-trip suites. A named version field alone does not preserve the full decision-time snapshot.

**What MarineDrive should do:** 1. Add idempotent additive schema migrations. 2. Define one versioned JSON context with entry-time data and provenance. 3. Thread it through record -> SQLite -> read/export -> hydration without recomputing old predictions. 4. Preserve legacy rows as unknown/legacy rather than filling in current model versions. 5. Keep generation compatibility explicit.

**US adaptation / boundaries:** Keep ALPACA_LIVE and market/account/cohort provenance. Exclude India seed observations through the existing quarantine, rather than converting their source labels.

**Acceptance evidence required:** Adapt test/outcomeProvenancePersistence.ts and test/gg070ExitBenchmarksPersistence.ts: populated/legacy/malformed context round trips, repeated migrations, no historical prediction backfill.

**GoldenGate reference files:** `server/tradeEvidenceStore.ts`, `server/quantMemorySnapshot.ts`, `src/types.ts`, `src/utils/quantMemory.ts`, `src/utils/probabilityCalibrator.ts`.

**MarineDrive owning files:** `server/tradeEvidenceStore.ts`, `server/quantMemorySnapshot.ts`, `src/types.ts`, `src/utils/quantMemory.ts`, `src/utils/probabilityCalibrator.ts`.

**Source commits:** [1845e5f](https://github.com/dmokariya/GoldenGateTwo/commit/1845e5fe5829bdf3f8c90af234168d5c190b99ad), [982e3cd](https://github.com/dmokariya/GoldenGateTwo/commit/982e3cdc272158d7ab53e8bb363842192a4eba9e), [720f3cd](https://github.com/dmokariya/GoldenGateTwo/commit/720f3cd1ab5fef7ba9fb5ee5a74d582a3d132bc8), [b0c1592](https://github.com/dmokariya/GoldenGateTwo/commit/b0c1592b3eaca856976b7a2c2ba21fa724ea4147).

<a id="ggmd-11"></a>
## GGMD-11 — Append order lifecycle events and reconcile restored state

**Adoption:** PARTIAL — LIFECYCLE EVENTS MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-08, GGMD-09.

**GoldenGate changes:** Upstream improves refresh persistence and adds stable append-style lifecycle evidence so order history survives beyond a mutable UI array.

**MarineDrive now:** MarineDrive already saves positions and order history in localStorage. It lacks orderLifecycleEvents.ts and still has legacy broker/session effects in App. Existing persistence is not evidence that fresh broker reconciliation or lifecycle archival is complete.

**What MarineDrive should do:** 1. Define stable order-event IDs and state-transition records. 2. Guard initial hydration so empty startup state cannot overwrite restored state. 3. Reconcile restored positions/orders against broker truth; preserve unknowns instead of inferring an empty account on failed fetch. 4. Deduplicate repeated snapshots and events. 5. Add durable event persistence under the selected storage policy.

**US adaptation / boundaries:** Normalize Alpaca order IDs/status and local Shadow separately. Avoid persisting credentials with lifecycle payloads; distinguish events from whole-account snapshots.

**Acceptance evidence required:** Adapt test/orderLifecycleEvents.ts and test/historyPersistenceGuard.ts plus MD brokerRestartRecovery: reload/reconnect, partial fill, duplicate response, fetch failure and account switch preserve correct state.

**GoldenGate reference files:** `src/utils/orderLifecycleEvents.ts`, `src/App.tsx`, `src/services/firestoreDurableStore.ts`.

**MarineDrive owning files:** `src/App.tsx`, `src/hooks/useZerodhaKiteSync.ts`, `src/services/firestoreDurableStore.ts`.

**Source commits:** [a334368](https://github.com/dmokariya/GoldenGateTwo/commit/a334368ce0e35199d0cea63729549f781e5a7119), [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696).

<a id="ggmd-12"></a>
## GGMD-12 — Canonical EOD report, revisions, exports and honest health

**Adoption:** PARTIAL — CANONICAL REPORT MISSING. **Work status:** DEFERRED (2026-09-11: deps GGMD-09/10/17 not met; large new reporting subsystem — do not half-implement).

**GoldenGate changes:** Upstream adds per-session canonical EOD reports with SAVED/PARTIAL/FAILED status, revisions, verified CSV/JSON export, cloud readback and health that distinguishes working storage from permanent storage.

**MarineDrive now:** MarineDrive has eod-snapshot and learning-digest endpoints but lacks eodEvidenceReport.ts, EOD cloud-store helper, tradeEvidenceExport.ts and persistenceHealth.ts. These are extensions of existing EOD ownership, not a replacement reporting stack.

**What MarineDrive should do:** 1. Build canonical reports from persisted outcomes with explicit census/reconciliation and errors. 2. Preserve earlier revisions and use idempotent session/account keys. 3. Return server status to the client, then separately report cloud acknowledgment. 4. Add authenticated bounded export/health routes and export controls. 5. Report read success separately from write health; upstream getPersistenceHealthSnapshot currently infers OK from read success.

**US adaptation / boundaries:** Use ET trading sessions and verified US outcomes only. Treat early closes and server restarts explicitly. Do not copy IST filenames or promise permanent retention merely because SQLite is readable.

**Acceptance evidence required:** Adapt test/eodEvidenceReport.ts, test/tradeEvidenceExport.ts, test/persistenceHealth.ts and EOD automation suites: incomplete upload => PARTIAL, repeated EOD retains revisions, exports reconcile, unauthenticated access denied, write failure never HEALTHY.

**GoldenGate reference files:** `server/eodEvidenceReport.ts`, `server/persistenceHealth.ts`, `src/services/firestoreEodReportStore.ts`, `src/hooks/useAutomaticEodSnapshot.ts`, `src/utils/tradeEvidenceExport.ts`.

**MarineDrive owning files:** `server/routes/tradeEvidenceRoutes.ts`, `src/hooks/useAutomaticEodSnapshot.ts`, `src/screens/PositionsDeskScreen.tsx`, `server/routes/observabilityRoutes.ts`.

**Source commits:** [14fa08f](https://github.com/dmokariya/GoldenGateTwo/commit/14fa08fb0373fada2896f24fbafc45cec8d0a950), [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696), [b0c1592](https://github.com/dmokariya/GoldenGateTwo/commit/b0c1592b3eaca856976b7a2c2ba21fa724ea4147), [7aff9a3](https://github.com/dmokariya/GoldenGateTwo/commit/7aff9a33cd1e749734268e25e957a9231849dbcc).

<a id="ggmd-13"></a>
## GGMD-13 — Make Shadow broad exploration consistent end to end

**Adoption:** PARTIAL — POLICY PRESENT, FULL PIPELINE UNPROVEN. **Work status:** NOT_STARTED. **Dependencies:** GGMD-05, GGMD-14.

**GoldenGate changes:** GoldenGate separates market-data failures from model opinion: verified low-score/negative-EV candidates can contribute bounded Shadow evidence, while non-executable candidates go to replay. Subsequent changes improve capture of actual final decisions.

**MarineDrive now:** MarineDrive explicitly added P1/P2 logic to autoTraderCandidatePolicy and 5% Shadow policy. However it lacks constitutionalShadowUncoupling tests and upstream candidate evidence; helper parity alone does not prove scanner/UI/execution gates all preserve exploration.

**What MarineDrive should do:** 1. Trace candidate creation -> scanner -> policy -> rotation -> execution gate. 2. Record the exact rejecting stage and preserve rejected candidates as counterfactual observations. 3. Make model-opinion gates Live-only while preserving all data/risk safety checks. 4. Verify all callers pass the correct mode; MD uses tradingMode whereas upstream eligibility uses mode. 5. Keep final execution outcomes distinct from intent.

**US adaptation / boundaries:** No imported India strike universe, source markers or holiday windows. Do not lower data requirements simply because the Alpaca feed lacks a field; surface the limitation.

**Acceptance evidence required:** Adapt test/constitutionalShadowUncoupling.ts and MD autoTraderCandidatePolicy/diagnostics suites: verified low-score Shadow eligible, same Live rejected; missing executable data rejected both; observed=eligible+blocked; late execution refusal not recorded executed.

**GoldenGate reference files:** `src/hooks/useAutoTraderEngine.ts`, `src/utils/quant/signalScanner.ts`, `src/utils/autoTraderDiagnostics.ts`, `src/utils/shadowExecutionPreparation.ts`.

**MarineDrive owning files:** `src/hooks/useAutoTraderEngine.ts`, `src/utils/autoTraderCandidatePolicy.ts`, `src/utils/quant/signalScanner.ts`, `src/utils/autoTraderDiagnostics.ts`.

**Source commits:** [d3f724a](https://github.com/dmokariya/GoldenGateTwo/commit/d3f724ac5718bcfa70920ff921cde21cbdecfa8c), [6c627ae](https://github.com/dmokariya/GoldenGateTwo/commit/6c627aefe6037b0b967a9678b3a8ebe7aadff029), [3fa997e](https://github.com/dmokariya/GoldenGateTwo/commit/3fa997efc7d70e0373503af5d6a00036c60d7356), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24), [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf).

<a id="ggmd-14"></a>
## GGMD-14 — Unify spread calculation and explicit quote contracts

**Adoption:** PARTIAL — DIFFERENT CONTRACTS. **Work status:** NOT_STARTED. **Dependencies:** None.

**GoldenGate changes:** GoldenGate adds typed nullable quote boundaries and a canonical ask-denominator spread helper, with finite/crossed/missing data checks and explicit mode ceilings. It separately adds an India-only live-strangle spread exception.

**MarineDrive now:** MarineDrive has mode-specific 5%/1.5% limits but no quant/spreadGate.ts. Its station divides by lastPrice and strangle helper computes combined spread from midpoints; these disagree with the upstream canonical definition.

**What MarineDrive should do:** 1. Adopt one documented spread unit/denominator across admission, estimation, UI and multi-leg preflight. 2. Keep per-leg gating even when reporting aggregate spread. 3. Fail closed on missing, NaN, future-dated, crossed and insufficient depth inputs. 4. Thread mode consistently and preserve full quote identity. 5. Migrate display consumers to optional/null metrics without manufactured defaults.

**US adaptation / boundaries:** Keep existing MarineDrive Live ceiling. Do NOT port GoldenGate 2.5–3% live-strangle whitelist exception; authorization was specific to India indices. Use OCC identity, correct contract units and MarineDrive feed trust.

**Acceptance evidence required:** Adapt test/spreadGate.ts and test/liveQuoteTyping.ts; add boundary tests just below/equal/above ceilings, wrong mode parameter, aggregate masking a wide leg, and cross-expiry quote rejection.

**GoldenGate reference files:** `src/utils/executionEligibility.ts`, `src/utils/quant/spreadGate.ts`, `src/utils/quoteLookup.ts`, `src/utils/executionModel.ts`.

**MarineDrive owning files:** `src/utils/executionEligibility.ts`, `src/utils/quoteLookup.ts`, `src/utils/executionModel.ts`, `src/utils/strangle/strangleLiveDeploy.ts`.

**Source commits:** [4fe14c9](https://github.com/dmokariya/GoldenGateTwo/commit/4fe14c96218b0cd809aff34346dcff726c70e615), [6c627ae](https://github.com/dmokariya/GoldenGateTwo/commit/6c627aefe6037b0b967a9678b3a8ebe7aadff029), [098c637](https://github.com/dmokariya/GoldenGateTwo/commit/098c63710368b3443810b0e33e72073aec042eb7), [6bd5f60](https://github.com/dmokariya/GoldenGateTwo/commit/6bd5f6060d636bbf03f8b52f273ff0cb65c462f8).

<a id="ggmd-15"></a>
## GGMD-15 — Correct entry capacity and acknowledged-trade accounting

**Adoption:** PARTIAL — NEW ACCOUNTING MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-05, GGMD-13.

**GoldenGate changes:** Upstream separates Live capacity from Shadow positions, reserves pending entry quota, counts only successful Shadow acknowledgments and threads failed execution results honestly.

**MarineDrive now:** MarineDrive retains the old capacity helper: its upstream-equivalent fix and remainingEntryQuota helper are absent. Existing inFlightSymbols prevents some duplicate symbols but does not by itself solve asynchronous slot reservation or completed-count inflation.

**What MarineDrive should do:** 1. Count capacity by mode and intended book/origin. 2. Reserve slots before async dispatch; release on rejection/error and convert to completed only on accepted Shadow construction or appropriate broker state. 3. Align capacity panel with the same function. 4. Keep stable attempt identity across repeated scans.

**US adaptation / boundaries:** Preserve current authorized capacity settings rather than copying a larger upstream default. Separate local Shadow and Alpaca paper orders; Live remains blocked.

**Acceptance evidence required:** Adapt test/automationTickReliability.ts and capacity/quota suites: simultaneous attempts cannot oversubscribe, failed attempts release slots, manual Shadow does not consume Live capacity, diagnostics match successful entries.

**GoldenGate reference files:** `src/utils/autoTraderCapacity.ts`, `src/utils/autoTraderCapacityReport.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`.

**MarineDrive owning files:** `src/utils/autoTraderCapacity.ts`, `src/utils/autoTraderCapacityReport.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/hooks/usePositionManager.ts`.

**Source commits:** [fdeeef2](https://github.com/dmokariya/GoldenGateTwo/commit/fdeeef288c53f6d5b080f734d49692ed5a900a4b), [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf).

<a id="ggmd-16"></a>
## GGMD-16 — Honest microstructure and actual-versus-expected execution metrics

**Adoption:** PARTIAL — ACTUALS-NULLABLE ADOPTED. **Work status:** FIXED_UNVERIFIED (2026-09-11: unobserved actuals null + UNVERIFIED bucket, measured-only aggregates, legacy rows normalize to unmeasured; `test/microstructureTruthfulness.ts` green).

**GoldenGate changes:** GoldenGate removes fabricated depth/metric defaults, guards invalid divisions, introduces a measured snapshot shape and leaves actual execution costs/fills null until actual evidence exists.

**MarineDrive now:** MarineDrive trackExecutionQuality uses actualSpreadPct ?? expectedSpreadPct and corresponding slippage/cost/fill fallbacks; missing actuals therefore appear measured. It lacks test/microstructureTruthfulness.ts.

**What MarineDrive should do:** 1. Make unobserved actual fields nullable and liquidity UNVERIFIED. 2. Compute degradation aggregates only from records with measured actuals. 3. Guard depth, denominator and imbalance calculations. 4. Render unavailable metrics explicitly; migrate old records as unknown unless their provenance establishes measurement. 5. Keep estimation separate from realized accounting.

**US adaptation / boundaries:** Use US transaction-cost engine and consistent option units. No fee schedule or synthetic depth imported from GoldenGate.

**Acceptance evidence required:** Adapt test/microstructureTruthfulness.ts and optionsAndSizingMath: no exit => null actuals, zero/missing depth => unavailable, real fill updates once, aggregates exclude unknowns and never NaN.

**GoldenGate reference files:** `src/utils/microstructureExecutionEngine.ts`, `src/utils/executionModel.ts`, `src/utils/quant/orderFlowDepth.ts`, `src/components/MicrostructureExecutionLab.tsx`.

**MarineDrive owning files:** `src/utils/microstructureExecutionEngine.ts`, `src/utils/executionModel.ts`, `src/utils/quant/orderFlowDepth.ts`, `src/components/MicrostructureExecutionLab.tsx`.

**Source commits:** [fa6905b](https://github.com/dmokariya/GoldenGateTwo/commit/fa6905b89228d06bdd321b1ecc00458f9dca833c), [90eb7b4](https://github.com/dmokariya/GoldenGateTwo/commit/90eb7b4760c1db19fc2d0dfe6bfb9d6af9f152bd), [89d1a5a](https://github.com/dmokariya/GoldenGateTwo/commit/89d1a5aeeb575b8a7e9bceede0380feb042f10d8), [c8be5b6](https://github.com/dmokariya/GoldenGateTwo/commit/c8be5b60dda3be711e7333bb272850af6c9c90ff), [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72).

<a id="ggmd-17"></a>
## GGMD-17 — Adapt all new time-sensitive features to one valid US session source

**Adoption:** ADAPTATION DEPENDENCY — EXISTING MD DEFECTS. **Work status:** NOT_STARTED. **Dependencies:** Complete before GGMD-12, GGMD-19 or session-dependent rollout.

**GoldenGate changes:** New upstream opening-window, session evidence and EOD features rely on India time/session conventions; these must be translated at the seam, not copied.

**MarineDrive now:** MarineDrive already has Intl-based ET helpers and an istClock compatibility export. However its local /api/alpaca/v2/clock and calendar implementation computes static sessions rather than calling broker clock. getMarketSessionET caches the whole time-dependent session result by date; it compares minutes-of-day to constants such as 930/1600. Browser marketCalendar retains India-session text/windows.

**What MarineDrive should do:** 1. Normalize units (minutes since midnight versus HHMM) and recompute time-dependent state per call. 2. Cache only date-invariant calendar metadata. 3. Choose one actual broker/calendar-backed contract, including holidays/early closes and unavailable state. 4. Route risk rollover, EOD, scanner, opening dampener and evidence grouping through it. 5. Preserve compatibility exports until all consumers are checked.

**US adaptation / boundaries:** This is a migration prerequisite, not a recommendation to copy an India clock. Do not label a static local calendar authoritative. Validate current broker/exchange contracts when implementing; no external schedule verification was performed in this gathering phase.

**Acceptance evidence required:** Add deterministic tests for transitions on the same date, minute-unit correctness, DST boundaries, early close, weekend/holiday, after-hours and backend outage. A pre-open first request must not freeze session state for the day.

**GoldenGate reference files:** `src/utils/openingBurstDampener.ts`, `src/hooks/useAutomaticEodSnapshot.ts`, `src/utils/evidenceSummary.ts`.

**MarineDrive owning files:** `src/utils/etClock.ts`, `src/utils/istClock.ts`, `src/utils/marketCalendar.ts`, `server/routes/alpacaRoutes.ts`, `server/riskStore.ts`.

**Source commits:** [14fa08f](https://github.com/dmokariya/GoldenGateTwo/commit/14fa08fb0373fada2896f24fbafc45cec8d0a950), [10af494](https://github.com/dmokariya/GoldenGateTwo/commit/10af494b65d42a75f64bd5d8dd983c640f28b569), [6bd5f60](https://github.com/dmokariya/GoldenGateTwo/commit/6bd5f6060d636bbf03f8b52f273ff0cb65c462f8).

<a id="ggmd-18"></a>
## GGMD-18 — Capture immutable decision-time and multi-timeframe context

**Adoption:** MISSING / PARTIAL TYPES. **Work status:** NOT_STARTED. **Dependencies:** GGMD-10 schema coordination; GGMD-17.

**GoldenGate changes:** GoldenGate records MTF verdicts, versions and decision-time inputs on the signal, snapshots them at entry and carries them into the closed outcome and durable context. Follow-up 982e3cd fixes incomplete MTF wiring.

**MarineDrive now:** MarineDrive evaluates mtfAlignment and has some entryTimeContext fields but not the complete upstream decision-context pipeline or gg070MtfDecisionCapture tests. Existing field names should be retained where compatible.

**What MarineDrive should do:** 1. Define a versioned decision snapshot using actual available data. 2. Attach at signal evaluation and freeze at entry. 3. Pass through Live and Shadow constructors and journal closure without recomputation. 4. Ensure persistence/export preserves nested values. 5. State missing data explicitly; no retrospective feature reconstruction.

**US adaptation / boundaries:** Use US instrument/market profile and ET session metadata. Adapt data acquisition through Alpaca; do not copy Zerodha request routes or India volatility assumptions.

**Acceptance evidence required:** Adapt test/gg070MtfDecisionCapture.ts: change quotes/model after entry, close later, assert original MTF/version/context survives exactly. Missing input remains missing.

**GoldenGate reference files:** `src/utils/quant/contractEvaluator.ts`, `src/hooks/usePositionManager.ts`, `src/utils/quantMemory.ts`, `src/utils/probabilityCalibrator.ts`, `src/types.ts`.

**MarineDrive owning files:** `src/utils/quant/contractEvaluator.ts`, `src/hooks/usePositionManager.ts`, `src/utils/quantMemory.ts`, `src/utils/probabilityCalibrator.ts`, `src/types.ts`.

**Source commits:** [a12952c](https://github.com/dmokariya/GoldenGateTwo/commit/a12952cb7293dadd3db298e2d28efbd044aac824), [1845e5f](https://github.com/dmokariya/GoldenGateTwo/commit/1845e5fe5829bdf3f8c90af234168d5c190b99ad), [982e3cd](https://github.com/dmokariya/GoldenGateTwo/commit/982e3cdc272158d7ab53e8bb363842192a4eba9e).

<a id="ggmd-19"></a>
## GGMD-19 — Opening-burst replay policy without phantom execution

**Adoption:** MISSING — POLICY ADAPTATION REQUIRED. **Work status:** NOT_STARTED. **Dependencies:** GGMD-13, GGMD-17; explicit US policy decision.

**GoldenGate changes:** GoldenGate routes some opening-window index-option candidates to replay: outside its near-ATM band, missing depth or excessive spread. The source uses 09:15–09:30 IST and Indian strike-step logic.

**MarineDrive now:** The MarineDrive parity commit claims this module, but openingBurstDampener.ts is absent from the current tree and its test is absent. Do not mark this adopted.

**What MarineDrive should do:** 1. Separate universal data failure checks from the discretionary near-ATM opening policy. 2. Preserve the replay reason and candidate context. 3. If the user chooses the policy for US markets, define the session-relative window and actual listed strike neighborhood; do not translate by merely renaming index labels. 4. Wire at scanner and final decision, with no silent candidate deletion.

**US adaptation / boundaries:** Broad verified Shadow exploration is an existing MD rule. An ATM restriction on otherwise verified candidates changes that policy and needs explicit approval; do not silently import it. Use actual US option metadata and session source.

**Acceptance evidence required:** Adapt test/openingBurstDampener.ts only after policy is specified: exact boundaries, real strike spacing, missing underlying/depth, replay retained, outside-window unchanged.

**GoldenGate reference files:** `src/utils/openingBurstDampener.ts`, `src/utils/quant/signalScanner.ts`, `src/hooks/useAutoTraderEngine.ts`.

**MarineDrive owning files:** `src/utils/quant/signalScanner.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/utils/opportunityReplay.ts`.

**Source commits:** [10af494](https://github.com/dmokariya/GoldenGateTwo/commit/10af494b65d42a75f64bd5d8dd983c640f28b569).

<a id="ggmd-20"></a>
## GGMD-20 — Complete rolling-strangle Shadow lifecycle and typed preflight

**Adoption:** PARTIAL — UI/HELPERS NOT EQUIVALENT. **Work status:** DEFERRED (2026-09-11: deps GGMD-05/06/07/14/17 unmet; autonomous deployment explicitly out of scope until authorized).

**GoldenGate changes:** Upstream adds skew-aware balancing, lifecycle evaluation, projection, namespace guards, verified Shadow roll/exit, serialized actions and contract-selection/deploy flow. Later changes support autonomous Shadow deployment.

**MarineDrive now:** MarineDrive station performs its own simple preflight instead of calling verifyStranglePreflight: it checks sell-side depth for short entries, divides spread by lastPrice and builds synthetic signal objects. The pure preflight helper exists elsewhere but is not the station integration. The richer lifecycle hook/types are absent.

**What MarineDrive should do:** 1. Use one canonical verified preflight with executable bid depth for SELL. 2. Build signals from actual contract IDs, quotes and quantities with a shared structure ID. 3. Add the pure lifecycle engine, guarded position ownership and serialized roll/exit actions. 4. Apply observed fills/results to state. 5. Add projection and evidence separately. 6. Keep autonomous deployment as a later explicitly authorized feature, not a side effect of parity repair.

**US adaptation / boundaries:** Preserve Alpaca/OCC contracts, actual multiplier/permissions and all live blocks. Do not port India-only underlyings or assume US short-option privileges. Missing Greeks remain unknown, not fabricated neutral delta.

**Acceptance evidence required:** Adapt rollingStrangleEngine, rollingStrangleGuard, rollingStrangleLifecycleHook, rollingStrangleStation and strangleShadowLifecycle suites: missing quote, wrong side depth, duplicate action, partial pair, roll/exit serialization, stale Greeks and shared group IDs.

**GoldenGate reference files:** `src/hooks/useRollingStrangleLifecycle.ts`, `src/types/rollingStrangleTypes.ts`, `src/utils/strategies/rollingStrangleEngine.ts`, `src/utils/strategies/strangleShadowLifecycle.ts`, `src/components/signals/RollingStrangleStation.tsx`.

**MarineDrive owning files:** `src/components/signals/RollingStrangleStation.tsx`, `src/utils/strangle/strangleSkewEngine.ts`, `src/utils/strangle/strangleLiveDeploy.ts`, `src/hooks/usePositionManager.ts`.

**Source commits:** [62810f0](https://github.com/dmokariya/GoldenGateTwo/commit/62810f0483608fce9d443139f5c3d71afbb09043), [ff18391](https://github.com/dmokariya/GoldenGateTwo/commit/ff1839177a1111f1ffeab80657171a3c2fa91b60), [7b377f8](https://github.com/dmokariya/GoldenGateTwo/commit/7b377f8a00edb6109eec43824ca96b4e123da177), [6201654](https://github.com/dmokariya/GoldenGateTwo/commit/620165418522c23126b2396b0fc763a3c6340ba5), [88986e3](https://github.com/dmokariya/GoldenGateTwo/commit/88986e33ea48851caca0f9a9a1e0942d4e596716), [065a787](https://github.com/dmokariya/GoldenGateTwo/commit/065a787315421ba6b8060f82b8c11761643ba91e), [48ee504](https://github.com/dmokariya/GoldenGateTwo/commit/48ee5045be45c4e8c33fbe35ed6dd49c869666d5), [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf), [66ab3ef](https://github.com/dmokariya/GoldenGateTwo/commit/66ab3ef6b609fb8e18e55b85f9a080f0c7bee196).

<a id="ggmd-21"></a>
## GGMD-21 — Strangle structure evidence, risk divergence and earned promotion

**Adoption:** PARTIAL — SIMPLIFIED PROMOTION. **Work status:** NOT_STARTED. **Dependencies:** GGMD-09, GGMD-10, GGMD-20, GGMD-24.

**GoldenGate changes:** Upstream records full forward-Shadow structure outcomes, planned-versus-realized risk, roll/exit history and independent/session-diverse evidence. Promotion requires real qualifying evidence and earned OOS proof; a count alone is not enough.

**MarineDrive now:** MarineDrive has a simple stranglePromotionGate, but no rollingStrangleEvidence, riskJournal or effectiveSampleSize module. Its implementation should not inherit a readiness claim from the upstream task name.

**What MarineDrive should do:** 1. Persist per-structure evidence with leg/roll/exit provenance. 2. Classify projected/realized risk divergence with unknown-data states. 3. Expose session concentration, independent clusters and real OOS confirmation. 4. Keep eligibility advisory and require explicit user action for any policy promotion. 5. Preserve one structure outcome rather than inflating sample count with its legs.

**US adaptation / boundaries:** Never transfer India strangle samples/calibration or reuse India spread exceptions. The current MD learning-file restrictions require a specific future scope approval before modifying protected eligibility logic.

**Acceptance evidence required:** Adapt rollingStrangleEvidence, rollingStrangleRiskDivergence, stranglePromotionGate and effectiveSampleSize suites: correlated legs not independent trades, single-session burst not sufficient, missing Greeks/fills blocks proof, no autonomous Live arming.

**GoldenGate reference files:** `src/utils/strategies/rollingStrangleEvidence.ts`, `src/utils/strategies/stranglePromotionGate.ts`, `server/riskJournal.ts`, `src/utils/effectiveSampleSize.ts`.

**MarineDrive owning files:** `src/utils/strangle/stranglePromotionGate.ts`, `src/components/signals/RollingStrangleStation.tsx`.

**Source commits:** [065a787](https://github.com/dmokariya/GoldenGateTwo/commit/065a787315421ba6b8060f82b8c11761643ba91e), [fea015e](https://github.com/dmokariya/GoldenGateTwo/commit/fea015e9f5462e52eea5c2935f8d132b6332dec4), [449ad0e](https://github.com/dmokariya/GoldenGateTwo/commit/449ad0e276c62c15d604aeb7265e8b94a60aa654), [48ee504](https://github.com/dmokariya/GoldenGateTwo/commit/48ee5045be45c4e8c33fbe35ed6dd49c869666d5), [fc9274f](https://github.com/dmokariya/GoldenGateTwo/commit/fc9274f50e9a7f0ceddedb6fe6d74a1c095d05a9), [e02e380](https://github.com/dmokariya/GoldenGateTwo/commit/e02e380fd85070c86c4c3b9bfda6c4fe0edf3c38), [6de9afc](https://github.com/dmokariya/GoldenGateTwo/commit/6de9afc7a5b7f10cf366ddfa1759df6b6f7c0df0).

<a id="ggmd-22"></a>
## GGMD-22 — Permanent candidate decisions and opportunity-expression history

**Adoption:** MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-09, GGMD-13, GGMD-18.

**GoldenGate changes:** GoldenGate captures candidate decision context, selection class, execution verdict and multiple expressions for the same opportunity; corrections preserve append-style revisions and truthful final verdicts.

**MarineDrive now:** MarineDrive has opportunity replay but lacks candidateEvidence.ts and opportunityExpressions.ts. Existing rejection counters do not preserve full candidate-to-final-result history.

**What MarineDrive should do:** 1. Add typed candidate IDs plus decision revision IDs; distinguish evaluated, selected, rejected, attempted and actually executed. 2. Snapshot evidence at decision time. 3. Register supported alternative expressions without creating fake executable records. 4. Persist transitions append-style and deduplicate repeat ticks. 5. Surface rejected/opportunity histories independently of trusted outcome learning.

**US adaptation / boundaries:** Use only supported US equities/ETFs/options. Do not create futures contracts by relabeling ETFs. Define free-tier write/retention bounds before permanent cloud capture; do not write every market tick.

**Acceptance evidence required:** Adapt test/candidateEvidence.ts and test/opportunityExpressions.ts: late rejection overrides intent, repeated evaluation deduplicates, revisions retained, unknown source cannot become verified, no execution dependency on persistence.

**GoldenGate reference files:** `src/utils/candidateEvidence.ts`, `src/utils/opportunityExpressions.ts`, `src/hooks/useAutoTraderEngine.ts`, `src/services/firestoreDurableStore.ts`.

**MarineDrive owning files:** `src/hooks/useAutoTraderEngine.ts`, `src/utils/opportunityReplay.ts`, `src/services/firestoreDurableStore.ts`.

**Source commits:** [52c739c](https://github.com/dmokariya/GoldenGateTwo/commit/52c739c790d3f757ace03f2a0749d2ac776967f6), [e02e380](https://github.com/dmokariya/GoldenGateTwo/commit/e02e380fd85070c86c4c3b9bfda6c4fe0edf3c38), [6de9afc](https://github.com/dmokariya/GoldenGateTwo/commit/6de9afc7a5b7f10cf366ddfa1759df6b6f7c0df0), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24), [25626a8](https://github.com/dmokariya/GoldenGateTwo/commit/25626a873378914810dde7ac2d16b62a7c10d4bf).

<a id="ggmd-23"></a>
## GGMD-23 — Counterfactual exits, giveback and sampled replay research

**Adoption:** MISSING — RESEARCH EXTENSION. **Work status:** NOT_STARTED. **Dependencies:** GGMD-05, GGMD-10, GGMD-18; future research scope approval.

**GoldenGate changes:** Upstream tracks post-exit benchmarks, original target/stop/horizon and formula provenance, giveback diagnostics and sampled comparisons of alternative exit routines. These remain observational, not live exit-policy changes.

**MarineDrive now:** MarineDrive has the older opportunityReplay and exitLearningResearch foundation but none of the five new helper modules. Its ledger defers exit/runner research, so this is a proposed feature, not an already authorized implementation.

**What MarineDrive should do:** 1. Capture the original plan once. 2. Add bounded post-exit observation driven by existing quotes. 3. Compute reachability/giveback and executable-depth sampled policy comparisons only when sufficient data exists. 4. Persist provenance and unavailable reasons. 5. Add read-only drilldowns; never feed results automatically into exits or sizing.

**US adaptation / boundaries:** Use US instrument units, fee model, ET session end and actual quote eligibility. Imported policies/formulas are hypotheses, not validated US edge. Keep researchOnly=true and mayAlterTrading=false.

**Acceptance evidence required:** Adapt counterfactualExitBenchmarks, profitGivebackLearning, entryExitReplay and exitRoutinePolicy suites: missing path => unknown, no hindsight rewrite, bounded observations, exact original target retained, no live order/exit mutations.

**GoldenGate reference files:** `src/utils/counterfactualExitBenchmarks.ts`, `src/utils/profitGivebackLearning.ts`, `src/utils/targetReachability.ts`, `src/utils/entryExitReplay.ts`, `src/utils/exitRoutinePolicy.ts`, `src/utils/exitLearningResearch.ts`.

**MarineDrive owning files:** `src/utils/opportunityReplay.ts`, `src/utils/exitLearningResearch.ts`, `src/utils/quantMemory.ts`, `src/components/OpportunityReplayView.tsx`.

**Source commits:** [f99ca39](https://github.com/dmokariya/GoldenGateTwo/commit/f99ca39f00608ceee367245537f7207c9ae6789d), [1845e5f](https://github.com/dmokariya/GoldenGateTwo/commit/1845e5fe5829bdf3f8c90af234168d5c190b99ad), [720f3cd](https://github.com/dmokariya/GoldenGateTwo/commit/720f3cd1ab5fef7ba9fb5ee5a74d582a3d132bc8), [ce62aaa](https://github.com/dmokariya/GoldenGateTwo/commit/ce62aaa338622f664fda86bf2a74a6a734c44779), [fdeeef2](https://github.com/dmokariya/GoldenGateTwo/commit/fdeeef288c53f6d5b080f734d49692ed5a900a4b).

<a id="ggmd-24"></a>
## GGMD-24 — Independent-sample, spread and session evidence reporting

**Adoption:** PARTIAL — NEW METRICS MISSING. **Work status:** NOT_STARTED. **Dependencies:** GGMD-10, GGMD-17; protected learning scope approval.

**GoldenGate changes:** GoldenGate extends evidence summaries with independent clusters, spread buckets, regime/session breakdown, learning funnel/exclusion groups and a research adjustment audit. These metrics explain evidence quality rather than magically creating a larger usable sample.

**MarineDrive now:** MarineDrive retains baseline summaries/orchestrator and lacks effectiveSampleSize.ts and researchAudit.ts. Much of its canonical learning logic is intentionally protected by ENGINEERING.md.

**What MarineDrive should do:** 1. Add descriptive metrics without changing learning eligibility. 2. Preserve AUTO versus MANUAL provenance and compare compatible generations. 3. Expose mismatched funnel counts rather than fabricating a monotonic sequence. 4. Give each research adjustment traceable inputs/version/bounds. 5. Reconcile the same cohort/time range across reports.

**US adaptation / boundaries:** Use ET grouping and ALPACA_LIVE evidence. Do not import historical India observations. Explicit approval of the protected-file scope is required before later implementation; this report is not that approval.

**Acceptance evidence required:** Adapt effectiveSampleSize, evidenceSummary, learningPipelineOrchestrator and researchToSelectionIntegration suites: correlated burst, missing spread, mixed sessions/generations, absent source, held-out data; no changes to Live rank/size or canonical trust decisions.

**GoldenGate reference files:** `src/utils/effectiveSampleSize.ts`, `src/utils/evidenceSummary.ts`, `src/utils/learningPipelineOrchestrator.ts`, `src/utils/researchAudit.ts`.

**MarineDrive owning files:** `src/utils/evidenceSummary.ts`, `src/utils/learningPipelineOrchestrator.ts`, `src/utils/learningEligibility.ts`.

**Source commits:** [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861), [48ee504](https://github.com/dmokariya/GoldenGateTwo/commit/48ee5045be45c4e8c33fbe35ed6dd49c869666d5), [6bd5f60](https://github.com/dmokariya/GoldenGateTwo/commit/6bd5f6060d636bbf03f8b52f273ff0cb65c462f8), [6dd1d0c](https://github.com/dmokariya/GoldenGateTwo/commit/6dd1d0ce19e4b2ba24a31ebb3f8b871ce15f6b4f).

<a id="ggmd-25"></a>
## GGMD-25 — Learning endpoints, dashboard and real-sample funnel

**Adoption:** MISSING DESPITE PARITY CLAIM. **Work status:** NOT_STARTED. **Dependencies:** GGMD-10, GGMD-22, GGMD-24; deferred-feature approval.

**GoldenGate changes:** Upstream adds authenticated learning/provenance/bucketed-evidence read endpoints and lazy dashboards showing trusted versus held-out outcomes, strategy/regime/version performance, champion evidence and raw-to-verified sample exclusions.

**MarineDrive now:** MarineDrive parity commit describes the dashboard, provenance and endpoints, but these files are absent and its current QuantResearchScreen has no QUANT_LEARNING branch. Its ledger also calls these features deferred/not needed. Resolve that discrepancy without treating the commit narrative as code.

**What MarineDrive should do:** 1. Reuse the canonical report builders; add bounded authenticated read routes. 2. Implement unavailable/held-out states explicitly. 3. Mount the lazy tab and sample-funnel component with real data flow. 4. Label approval buttons as local UI state unless an authorized persistent workflow exists. 5. Test the mounted UI, not just the pure calculator.

**US adaptation / boundaries:** Keep US provenance and verified-only summaries. Do not claim learning helped from a selected-versus-rejected comparison without comparable evidence. Reopening deferred dashboard scope is a user decision.

**Acceptance evidence required:** Adapt learningObservabilityRoutes, learningDashboardComputation, learningProvenanceRegistry and shadowSampleFunnelCard suites; UI smoke asserts rendered content, no-data state, auth, pagination and no trading-side effects.

**GoldenGate reference files:** `server/routes/learningObservabilityRoutes.ts`, `server/routes/evidenceBucketedRoutes.ts`, `src/utils/learningDashboardComputation.ts`, `src/utils/learningProvenance.ts`, `src/components/LearningDashboard.tsx`, `src/components/ChampionChallengerPanel.tsx`, `src/components/ShadowSampleProgressCard.tsx`.

**MarineDrive owning files:** `server.ts`, `server/routes/observabilityRoutes.ts`, `src/screens/QuantResearchScreen.tsx`, `src/components/LearningHealthFunnelCard.tsx`, `src/components/DataFilesLogbook.tsx`.

**Source commits:** [80dd20c](https://github.com/dmokariya/GoldenGateTwo/commit/80dd20cd4a5e56dbc763f5d9290fdb906b0b4f11), [8aa63b4](https://github.com/dmokariya/GoldenGateTwo/commit/8aa63b499f99b51c35e7ec68ea3584a57adc5608), [a3fbfe7](https://github.com/dmokariya/GoldenGateTwo/commit/a3fbfe7c76131793a03280d0597c644f662992ea), [503ec3d](https://github.com/dmokariya/GoldenGateTwo/commit/503ec3d707fa351eff7aa0337bae7dcff7e14905), [2c4d5ca](https://github.com/dmokariya/GoldenGateTwo/commit/2c4d5ca17732707d0326d63d1f240b97e6184ef1).

<a id="ggmd-26"></a>
## GGMD-26 — Honest regime discovery and per-symbol classification state

**Adoption:** PARTIAL — NULL-HANDLING ADOPTED (small phase). **Work status:** FIXED_UNVERIFIED (2026-09-11: INSUFFICIENT_DATA state, no-trade-ZONE routing; scoring/hysteresis still separate approved phase).

**GoldenGate changes:** GoldenGate replaces fabricated insufficient-data values with unknown states, separates directional/volatility/confidence dimensions, uses per-symbol hysteresis and repairs nullable display/runtime paths. It also changes persistence scoring and labels an RSI slope correctly.

**MarineDrive now:** MarineDrive has the earlier regimeRouter implementation and lacks the upstream regimeRouter regression suite. The change includes behavioral math, not just display cleanup.

**What MarineDrive should do:** 1. Port null/insufficient-data handling and consuming UI guards as a small phase. 2. Isolate regime state per underlying with explicit retention bound. 3. Review the scoring/hysteresis behavior as a separate approved phase, versioning resulting decisions. 4. Do not backfill old outcomes with new classifications.

**US adaptation / boundaries:** Preserve US fee/market inputs and ET context. Do not copy upstream India transaction-cost import. Threshold changes require explicit scope, not automatic parity.

**Acceptance evidence required:** Adapt test/regimeRouter.ts: short/flat candles, missing volume, alternating symbols, independent state and repeat confirmation. No null toFixed crash and no invented moderate-trend output.

**GoldenGate reference files:** `src/utils/regimeRouter.ts`, `src/types.ts`, `src/components/SetupRegimeDiscoveryMatrix.tsx`, `src/components/EdgeEngineDashboard.tsx`.

**MarineDrive owning files:** `src/utils/regimeRouter.ts`, `src/types.ts`, `src/components/SetupRegimeDiscoveryMatrix.tsx`, `src/components/EdgeEngineDashboard.tsx`.

**Source commits:** [dda0e7a](https://github.com/dmokariya/GoldenGateTwo/commit/dda0e7af06e7a7d84d6754d446b032762a8c5017), [2c4d5ca](https://github.com/dmokariya/GoldenGateTwo/commit/2c4d5ca17732707d0326d63d1f240b97e6184ef1), [7aff9a3](https://github.com/dmokariya/GoldenGateTwo/commit/7aff9a33cd1e749734268e25e957a9231849dbcc).

<a id="ggmd-27"></a>
## GGMD-27 — Option-chain honesty and null-safe rendering

**Adoption:** PARTIAL — MD CHAIN NOW ALPACA-SOURCED. **Work status:** FIXED_UNVERIFIED (2026-09-11: view rewired to `/api/alpaca/options/chain` + batch quotes, null-safe rendering, CALL/PUT labels; live-feed proof still required).

**GoldenGate changes:** GoldenGate improves contract/quote sourcing and removes misleading option-chain fallbacks, then guards missing Greeks, price, IV, PCR and max-pain values against rendering crashes.

**MarineDrive now:** MarineDrive already added OCC parsing, contracts and option quote endpoints, so importing the upstream instrument master wholesale would regress its broker integration. Its chain view remains a divergent older implementation.

**What MarineDrive should do:** 1. Apply null-safe formatting and explicit no-data states. 2. Trace the displayed chain back to real Alpaca contracts/snapshots. 3. Preserve actual expiry, tradability and contract identity. 4. Distinguish absent Greeks/OI from calculated values and annotate the source. 5. Keep quote freshness/entitlement in every consumer, including scan buttons.

**US adaptation / boundaries:** Use OCC parser/contract pagination already present; never substitute synthetic India contracts or fabricated IV/OI. Source-side Indian instrument-master changes are design references only.

**Acceptance evidence required:** Adapt instrumentMasterEdgeCases/liveQuoteTyping concepts and MD occOptionParser/alpacaQuoteFreshness suites; render missing maxPain/Greeks, empty chain, wrong expiry and stale/indicative feeds safely.

**GoldenGate reference files:** `server/optionEngine.ts`, `server/instrumentMaster.ts`, `src/components/OptionChainView.tsx`.

**MarineDrive owning files:** `server/optionEngine.ts`, `server/routes/alpacaRoutes.ts`, `src/components/OptionChainView.tsx`, `server/utils/occOptionParser.ts`.

**Source commits:** [41bbe17](https://github.com/dmokariya/GoldenGateTwo/commit/41bbe17fb3add5b019bf9dd37513aac1b62904df), [e7d18ed](https://github.com/dmokariya/GoldenGateTwo/commit/e7d18ed66db80cb18baf38270055f97c4511c060), [f48763e](https://github.com/dmokariya/GoldenGateTwo/commit/f48763e733d47fc43fa9cc67301ca0c1cd66fa42), [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72).

<a id="ggmd-28"></a>
## GGMD-28 — Accurate net P&L, audit badges and fee attribution

**Adoption:** PARTIAL — DISPLAY STUBS REMOVED. **Work status:** FIXED_UNVERIFIED (2026-09-11: $100 stub → per-leg US costs, CALL classification, honest breakeven %; research-engine Indian-cost call sites out of scope, recorded follow-up).

**GoldenGate changes:** GoldenGate aligns net-cash P&L signs/percentages, replaces a fixed basket-friction stub with per-leg costs, clarifies time-stop wording and distinguishes audited from unverified results.

**MarineDrive now:** MarineDrive added a US fee helper and Verified Only toggle in dd7c769, so these are partially adopted. Its combined-strangle accounting still needs comparison against the upstream per-leg/net basis and actual contract units; a fee helper existing is not proof every display calls it.

**What MarineDrive should do:** 1. Trace P&L from fills through per-leg cost calculation into cash and percentage displays. 2. Remove fixed friction placeholders and gross/net sign disagreements. 3. Compute verified-only aggregates from canonical eligibility. 4. Keep historical reported values distinguishable if formulas change. 5. Test every summary consumer with the same fixtures.

**US adaptation / boundaries:** Do not copy Indian taxes or claim MD hardcoded US fee rates are current; validate broker/regulator schedules at implementation time. Use proper option multiplier and avoid double charging.

**Acceptance evidence required:** Add fixtures where gross gain becomes net loss, unequal leg quantities, one unverified leg, missing fill and empty sample; cash/percentage sign matches and AUDITED badge appears only for fully qualifying records.

**GoldenGate reference files:** `src/utils/quoteLookup.ts`, `src/components/TradingPerformanceSummary.tsx`, `src/components/PnLChart.tsx`, `src/components/PositionsTracker.tsx`.

**MarineDrive owning files:** `src/utils/quoteLookup.ts`, `src/utils/usTransactionCosts.ts`, `src/utils/riskGate.ts`, `src/components/TradingPerformanceSummary.tsx`, `src/components/PnLChart.tsx`.

**Source commits:** [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24).

<a id="ggmd-29"></a>
## GGMD-29 — Bootstrap crash recovery, diagnostics and deployment packaging

**Adoption:** PARTIAL — BASIC ERROR BOUNDARY ONLY. **Work status:** DEFERRED (2026-09-11: packaging/lockfile changes touch index.html/vite.config/server.ts; large + release-risk, not attempted in honesty batch).

**GoldenGate changes:** Upstream progresses from React/Vite stabilization to pre-mount exception UI, stage-aware watchdog, bounded crash recording and static asset/API fallback guards. The dynamic App import was reverted. Latest HEAD serves dist whenever present, superseding earlier runtime-mode implementation details.

**MarineDrive now:** MarineDrive already has ErrorBoundary, safeStorage, onRecoverableError and React dedupe/optimizeDeps configuration, but lacks pre-mount armor, crash recorder and upstream static asset/API guards. Those existing fixes should not be duplicated.

**What MarineDrive should do:** 1. Port final watchdog stages and static App import, preserving MD identity. 2. Return JSON API 404 and real missing-asset 404 instead of HTML fallback. 3. Make production asset selection explicit and avoid stale dist masking source edits in dev. 4. Add bounded sanitized pre-auth crash ingestion with abuse limits. 5. Verify lockfile/runtime dependencies and shipping rules without copying version banners.

**US adaptation / boundaries:** Upstream diagnosticRoutes stores URL/stack/operatorEmail and returns recorded even if append fails; adapt redaction, truthful degraded status, concurrent append behavior and rate limits. Its dist-presence check is not proof NODE_ENV=production, so auth dev gates must remain separately secure.

**Acceptance evidence required:** Adapt test/diagnosticRoutes.ts, test/uiSafety.ts and safeStorage/ErrorBoundary suites: broken bundle, slow mount, normal mount, runtime crash, missing chunk/API route, write failure, duplicate spam and clean production startup. No reload loop or sensitive crash payload.

**GoldenGate reference files:** `index.html`, `src/main.tsx`, `src/components/ErrorBoundary.tsx`, `server/routes/diagnosticRoutes.ts`, `server.ts`, `vite.config.ts`, `package.json`, `.gcloudignore`.

**MarineDrive owning files:** `index.html`, `src/main.tsx`, `src/components/ErrorBoundary.tsx`, `server.ts`, `vite.config.ts`, `package.json`.

**Source commits:** [cd67385](https://github.com/dmokariya/GoldenGateTwo/commit/cd673853a0e647423d6e2d6ef6fed5b689846da8), [7e4db19](https://github.com/dmokariya/GoldenGateTwo/commit/7e4db190f02491bdd4cfcb526a2f289ed4522b32), [56eb5ab](https://github.com/dmokariya/GoldenGateTwo/commit/56eb5ab032ac2f84d4e56abfdbede280a77e06a5), [b3c7f2b](https://github.com/dmokariya/GoldenGateTwo/commit/b3c7f2b7ee003b87ccf90799b22f6888c445fff2), [eb033f9](https://github.com/dmokariya/GoldenGateTwo/commit/eb033f986681a3e0fa48ad52863a32afa010c74f), [ee7aecf](https://github.com/dmokariya/GoldenGateTwo/commit/ee7aecf880107233ced10730120abb6c236a2beb), [bac72f5](https://github.com/dmokariya/GoldenGateTwo/commit/bac72f51cc3e65bc8a32498ba709fd8c258b0299), [e9b7573](https://github.com/dmokariya/GoldenGateTwo/commit/e9b7573d6e444da34dc0cb2216796b744409e895), [dbcbfd1](https://github.com/dmokariya/GoldenGateTwo/commit/dbcbfd123ee0bb9e803f4e101fa4f386439debe7), [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72).

<a id="ggmd-30"></a>
## GGMD-30 — Operational alerts and bounded user feedback

**Adoption:** PARTIAL — BRIDGE ADDED. **Work status:** FIXED_UNVERIFIED (2026-09-11: `clientAlertBridge.ts` bounded dedupe/rate-limit + injectable swallow-safe sink, wired to Alpaca transport status; `test/clientAlertBridge.ts` green. No external alert service — needs operator config before any outbound messages).

**GoldenGate changes:** GoldenGate adds a client/server alert bridge, bounded alert delivery, optional ntfy integration, grouped toasts and a setting for automatic-entry toast visibility.

**MarineDrive now:** MarineDrive lacks the alert adapter/routes/bridge and toastGrouping. Terminal settings already exist; a new settings subsystem is unnecessary.

**What MarineDrive should do:** 1. Add non-blocking alert events for actionable connection/execution/persistence failures. 2. Deduplicate/rate-limit client ingestion and outbound delivery. 3. Keep errors visible even if informational entry toasts are muted. 4. Integrate only with active Alpaca transport hooks. 5. Test sink failure without affecting orders.

**US adaptation / boundaries:** Notification destinations and payload scope must be explicitly configured before sending anything. Gathering this backlog authorizes no external messages or alert service activation.

**Acceptance evidence required:** Adapt alertAdapter/clientAlertBridge/clientAlertRoutes/toastGrouping suites: duplicate burst collapses, auth required, missing sink visible, error not suppressed, alert outage does not block execution.

**GoldenGate reference files:** `server/alertAdapter.ts`, `server/routes/alertRoutes.ts`, `src/utils/clientAlertBridge.ts`, `src/utils/toastGrouping.ts`, `src/config/terminalSettings.ts`.

**MarineDrive owning files:** `server.ts`, `src/hooks/useAlpacaStreamSync.ts`, `src/hooks/useZerodhaKiteSync.ts`, `src/components/ToastContainer.tsx`, `src/config/terminalSettings.ts`.

**Source commits:** [4fe14c9](https://github.com/dmokariya/GoldenGateTwo/commit/4fe14c96218b0cd809aff34346dcff726c70e615), [80dd20c](https://github.com/dmokariya/GoldenGateTwo/commit/80dd20cd4a5e56dbc763f5d9290fdb906b0b4f11), [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861), [77faa2d](https://github.com/dmokariya/GoldenGateTwo/commit/77faa2dd7e89e21093e8dd7d1420994c91655015), [a6b3209](https://github.com/dmokariya/GoldenGateTwo/commit/a6b3209c0a8d4e5a786c83f909536607889e56f5).

<a id="ggmd-31"></a>
## GGMD-31 — Operator readiness, safe resume and clearer action feedback

**Adoption:** PARTIAL — EXISTING GATES VERIFIED. **Work status:** DEFERRED (2026-09-11: stale/disconnected Live-mode block + kill latch + reconciliation already satisfy "startup never dispatches"; OperatorReadinessPanel/benchmarkKeepalive/auto-resume need explicit user choice per boundary — not implemented).

**GoldenGate changes:** Upstream hardens start-path checks, makes recalibration feedback describe actual fresh-signal results, keeps background research alive during UI inactivity, and adds operator mode/risk readiness plus optional saved autotrader state.

**MarineDrive now:** MarineDrive blocks a disconnected Live-mode toggle and has existing safety/settings UI, but lacks OperatorReadinessPanel and benchmarkKeepalive. Persisting an enabled flag by itself would be an unsafe substitute for a fresh readiness decision.

**What MarineDrive should do:** 1. Keep start/resume tied to quote freshness, identity, owner, kill latch and reconciliation. 2. If enabled state is restored, treat it as user intent, not permission to dispatch. 3. Recalibration feedback should report resulting verdict, not a generic success. 4. Define inactivity behavior separately from risk workers and replay tracking. 5. Add accurate risk/entry-kill/recovery displays without changing mode semantics.

**US adaptation / boundaries:** Keep MarineDrive paper/Shadow distinction visible. Do not restore GoldenGate-only mode names or broker reconnect UI. A new auto-resume behavior needs explicit user choice.

**Acceptance evidence required:** Adapt uiSafety/tradeCardActionTrace/killSwitchExecutionDrill concepts: stale/disconnected startup never dispatches, recovery remains visible, correct recalibration result, inactivity does not silently disable exits.

**GoldenGate reference files:** `src/App.tsx`, `src/components/readiness/OperatorReadinessPanel.tsx`, `src/components/InactivityWatchdog.tsx`, `src/utils/benchmarkKeepalive.ts`, `src/components/signals/SignalCardItem.tsx`.

**MarineDrive owning files:** `src/App.tsx`, `src/components/TerminalModalHost.tsx`, `src/components/InactivityWatchdog.tsx`, `src/components/signals/SignalCardItem.tsx`.

**Source commits:** [b4fb7c2](https://github.com/dmokariya/GoldenGateTwo/commit/b4fb7c2fdac561baa1af719aed30e81ecd109731), [21650e2](https://github.com/dmokariya/GoldenGateTwo/commit/21650e229c36484649a5aacd82f596ac7889f9a0), [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0), [51cf6a7](https://github.com/dmokariya/GoldenGateTwo/commit/51cf6a78776605be5bf57688a3602c6a359a293d), [5c09ded](https://github.com/dmokariya/GoldenGateTwo/commit/5c09dedf9041a743361faea7b686aeab67346596), [77faa2d](https://github.com/dmokariya/GoldenGateTwo/commit/77faa2dd7e89e21093e8dd7d1420994c91655015), [a6b3209](https://github.com/dmokariya/GoldenGateTwo/commit/a6b3209c0a8d4e5a786c83f909536607889e56f5).

<a id="ggmd-32"></a>
## GGMD-32 — Preserve MarineDrive broker/feed/contract improvements and quarantine

**Adoption:** ALREADY PRESENT IN MD — PRESERVE. **Work status:** NOT_STARTED. **Dependencies:** None.

**GoldenGate changes:** Upstream adds India quote/session/reconciliation hardening whose general lessons are useful, but MarineDrive has a separate broker-specific integration that must remain its owner.

**MarineDrive now:** MD commits 103b7d5, 3a0bba4, ab0e903, 3d65566, 5f6c610, cb9a2bb, 841a7a2, 99a6caa, 2f51f87 and 1e6886a establish Alpaca credentials, paper-only execution, idempotency, HTTP/stream trust, OCC contracts and seed quarantine. Code presence is confirmed; runtime broker correctness is not tested here.

**What MarineDrive should do:** 1. Preserve these seams in every future port. 2. Translate upstream credential secrecy, failure-is-not-empty-book and timestamp honesty lessons into the Alpaca owner only. 3. Keep source markers atomic and rejected India evidence rejected. 4. Do not re-create modules already implemented or erase US tests. 5. Treat GGMD-17 clock defects separately from general feed adoption.

**US adaptation / boundaries:** No Zerodha OAuth, API-key cloud persistence, static broker egress configuration or India quote routes should become new MD features. Active legacy call sites may still need removal; existing names alone are not proof of active usage.

**Acceptance evidence required:** Keep MD alpacaApiContract, alpacaEvidenceMarkerMigration, alpacaOrderIdempotency, alpacaQuoteFreshness, alpacaStream and occOptionParser suites as preservation checks. Add broker sandbox/read-only proof later before marking runtime verified.

**GoldenGate reference files:** `server/routes/zerodhaRoutes.ts`, `server/instrumentMaster.ts`.

**MarineDrive owning files:** `server/adapters/alpacaAdapter.ts`, `server/routes/alpacaRoutes.ts`, `server/utils/alpacaStreamProtocol.ts`, `server/utils/occOptionParser.ts`, `src/hooks/useAlpacaStreamSync.ts`, `src/utils/alpacaStreamManager.ts`, `src/utils/marketDataTransport.ts`, `server/quantMemorySnapshot.ts`.

**Source commits:** [a12952c](https://github.com/dmokariya/GoldenGateTwo/commit/a12952cb7293dadd3db298e2d28efbd044aac824), [41bbe17](https://github.com/dmokariya/GoldenGateTwo/commit/41bbe17fb3add5b019bf9dd37513aac1b62904df), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24).

<a id="ggmd-33"></a>
## GGMD-33 — Exclude India-only futures and Live-strangle policy from automatic sync

**Adoption:** NOT APPLICABLE AS A DIRECT PORT. **Work status:** NOT_STARTED. **Dependencies:** None.

**GoldenGate changes:** GoldenGate adds an index-futures Shadow cohort, FUTURE type support, separate evidence classification and broader regime exploration; it also authorizes a specific India-index Live short-strangle spread exception.

**MarineDrive now:** MarineDrive focuses on US equities/options and its adapter does not establish a supported futures path. These omissions are not generic parity bugs. Adding FUTURE types or loosening trusted evidence can accidentally enable unsupported expressions.

**What MarineDrive should do:** Record these changes for awareness, but do not implement as routine sync. Reuse only the pattern of isolated cohorts and explicit provenance if the user separately requests a supported US expansion. Leave India broker/instrument metadata, futures thresholds and Live spread exception out.

**US adaptation / boundaries:** Do not relabel SPY/QQQ as futures, assume broker support, import India sample outcomes, or weaken ALPACA_LIVE eligibility. New products require a separate broker-capability and risk design.

**Acceptance evidence required:** Preservation checks: no futures path or widened Live spread becomes reachable; current supported products/source marker and paper-only route remain intact.

**GoldenGate reference files:** `src/utils/quant/futuresShadow.ts`, `src/config/riskPolicy.ts`, `src/utils/portfolioRiskGovernor.ts`, `src/utils/casStrategy.ts`, `src/utils/shadowEvidence.ts`.

**MarineDrive owning files:** `src/config/marketProfile.ts`, `src/config/riskPolicy.ts`, `src/utils/shadowEvidence.ts`.

**Source commits:** [0b7a35d](https://github.com/dmokariya/GoldenGateTwo/commit/0b7a35d08fbcc3c6bc87f5870aac3e3ca063bdd4), [e02e380](https://github.com/dmokariya/GoldenGateTwo/commit/e02e380fd85070c86c4c3b9bfda6c4fe0edf3c38), [6a09b0d](https://github.com/dmokariya/GoldenGateTwo/commit/6a09b0df7940712d6ee5a5b2f600ff578d771f24), [66ab3ef](https://github.com/dmokariya/GoldenGateTwo/commit/66ab3ef6b609fb8e18e55b85f9a080f0c7bee196).

<a id="ggmd-34"></a>
## GGMD-34 — Verification workflow, dependency reproducibility and build-cache honesty

**Adoption:** PARTIAL — STALE/DIVERGENT CLAIMS. **Work status:** NOT_STARTED. **Dependencies:** Applies to every implementation task.

**GoldenGate changes:** GoldenGate adds focused regression suites and React test tooling, an build-state fingerprint cache and stricter separation between task ledger, code map and verification evidence.

**MarineDrive now:** MarineDrive has an build-state generator and isolated runner, but its ledger still lists implemented OCC work NOT_STARTED, older 79/79 counts and deferred features described as complete elsewhere. Its engineering rules say read build state first as a project snapshot, unlike upstream cache-only ownership. Current GG HEAD has additional tests, but its older audit is not proof they all pass now.

**What MarineDrive should do:** 1. Use this report to reconcile status only after user approves Step 2. 2. Keep task state in one compact ledger; link detailed backlog. 3. Treat cached checks as stale unless tied to the current commit. 4. Register new focused tests with the existing runner and add only required compatible dependencies/lockfile changes. 5. Run from isolated cwd/data directories; auth revocation must not touch real security state.

**US adaptation / boundaries:** Preserve MD Alpaca tests and protected learning rules. Do not copy GoldenGate pass counts, package identity, Node downgrade or release version. A suite appearing in scripts is not a passing result.

**Acceptance evidence required:** For each future implementation: narrow test, then required lint/build and cross-cutting suite in isolation. Clean npm ci before reproducibility/release claims. Record exact command, SHA, result and remaining runtime proof.

**Source commits:** [e726bbd](https://github.com/dmokariya/GoldenGateTwo/commit/e726bbdec691ee0d6942ea88ad9bc7090f90ccc4), [0c88223](https://github.com/dmokariya/GoldenGateTwo/commit/0c88223cde7148a1671da9a36b0c648d34ef8861), [2c4d5ca](https://github.com/dmokariya/GoldenGateTwo/commit/2c4d5ca17732707d0326d63d1f240b97e6184ef1), [dbf0148](https://github.com/dmokariya/GoldenGateTwo/commit/dbf0148379e5866fc4bb0c31c542697456578696), [eb033f9](https://github.com/dmokariya/GoldenGateTwo/commit/eb033f986681a3e0fa48ad52863a32afa010c74f), [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72).

<a id="ggmd-35"></a>
## GGMD-35 — Smaller UI fixes and compatibility changes without a bulk overwrite

**Adoption:** MIXED — REVIEWED 2026-09-11. **Work status:** REVIEWED — no crash hazards or India-label remnants in the listed files; no changes made (review-only, as prescribed).

**GoldenGate changes:** Upstream also changes table/detail presentation, contract/feed status, terminal layout, build identity, error boundaries and entry notifications. These smaller patches are retained in the commit/file appendix rather than omitted behind the major features.

**MarineDrive now:** MarineDrive has its own USD/US identity sweep, honest feed badges and d51eac6 build identity. Many UI files differ for legitimate market or branding reasons. File difference alone is not evidence of a missing feature.

**What MarineDrive should do:** Use the appendix to inspect only the relevant UI hunk when its owning task is implemented. Preserve existing US labels, formatting and navigation. Apply concrete correctness fixes (null guards, actual verdict/status, net-P&L wording) with the owning task; defer purely visual GoldenGate preferences unless requested. Resolve renamed files via current MD code map.

**US adaptation / boundaries:** Do not copy index.html/package/metadata release banners, India symbols, INR formatting or broker-specific instructions. No rebrand back to GoldenGate.

**Acceptance evidence required:** Focused render or interaction check for each approved correctness change. No broad restyle or duplicate build-identity mechanism. Any unreviewed cosmetic hunk remains REVIEW_ONLY, not assumed complete.

**GoldenGate reference files:** `src/components/positions/PositionsTable.tsx`, `src/components/positions/ClosedTradesTable.tsx`, `src/components/TradeDetailsModal.tsx`, `src/components/ContractCatalog.tsx`, `src/components/TerminalHeader.tsx`, `src/buildIdentity.ts`.

**MarineDrive owning files:** `src/components/positions/PositionsTable.tsx`, `src/components/positions/ClosedTradesTable.tsx`, `src/components/TradeDetailsModal.tsx`, `src/components/ContractCatalog.tsx`, `src/components/TerminalHeader.tsx`, `src/buildIdentity.ts`.

**Source commits:** [cd67385](https://github.com/dmokariya/GoldenGateTwo/commit/cd673853a0e647423d6e2d6ef6fed5b689846da8), [b5b5efe](https://github.com/dmokariya/GoldenGateTwo/commit/b5b5efe120cd747c3c414bedd96995ac96d9be6a), [b423b3b](https://github.com/dmokariya/GoldenGateTwo/commit/b423b3b50ede78d106218b30d4ea9917761449b0), [2b9d64e](https://github.com/dmokariya/GoldenGateTwo/commit/2b9d64e79dd6ed5d9e75fea40fd01efa925ea245), [a6b3209](https://github.com/dmokariya/GoldenGateTwo/commit/a6b3209c0a8d4e5a786c83f909536607889e56f5), [ce26594](https://github.com/dmokariya/GoldenGateTwo/commit/ce2659484b2d687e687e40a109f6da4167e65e72).

## Decisions to make later, not blockers to gathering

- Whether to publish this exact backlog into MarineDrive, and then which first implementation task to authorize.
- Whether to change protected learning/research modules, reopen deferred dashboards/replay studies, or adopt a US opening-window restriction.
- What permanent evidence policy fits the free-tier constraints without deleting undelivered history or creating an unbounded browser outbox.
- Whether autonomous strangle Shadow deployment or any new product coverage is wanted. Live trading, new broker products and risk-threshold changes are not authorized by parity work.
- Which deployment/identity environment to validate later. No accounts, secrets, Firebase configuration or notification targets should be copied from GoldenGate.

## Completion of this phase

This is a source-grounded migration inventory and implementation handoff, not a runtime audit or a claim of complete semantic equivalence. The major actionable gaps have code-level evidence; smaller presentation hunks remain explicitly review-only in the register. All 109 commits and 280 net changed paths are indexed so nothing in the inferred review window disappears from the handoff.
