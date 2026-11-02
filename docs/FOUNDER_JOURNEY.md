# MarineDrive Founder Journey

This file is the plain-English memory of why MarineDrive exists, what Dinesh was thinking at each stage, what decisions were made, and what changed after those questions.

It is not a technical ledger and it is not proof that the app is profitable. The project ledger tracks engineering status; this file tracks the human journey behind the product.

## How To Update This File

- Add a new dated entry when Dinesh makes a meaningful product decision, changes direction, asks a question that changes the roadmap, or accepts/rejects a tradeoff.
- Write in simple language, as if explaining the day to future Dinesh after a long gap.
- Include: what question started the change, what we believed at the time, what we changed or decided, and what remains uncertain.
- Do not store secrets, broker tokens, passwords, account IDs, private trade records, or exact sensitive portfolio data.
- Do not claim MarineDrive is profitable, safe for live trading, or verified unless the specific test/runtime evidence exists elsewhere.

## 2026-08-23 to 2026-08-31 — From App Idea To Shadow-First Trading System

Dinesh started with a simple but serious question: can MarineDrive become a profitable trading app that he can rely on, instead of just another over-engineered dashboard?

The first big realization was that the app should not jump straight into live automatic trading. It needed to prove itself first. So the direction became Shadow trading first: let the app observe many trades, execute paper/shadow trades using real market quotes, learn from those outcomes, and only later decide what deserves real capital.

Several risks became clear along the way:

- Fake or stale prices could make Shadow results look better than reality.
- Too many filters could stop the app from taking trades, which means it would never learn.
- Too little filtering could create noisy or unsafe data.
- Manual trades were useful, but they had to be marked clearly so they were not confused with autonomous performance.

The working philosophy became:

MarineDrive should explore broadly in Shadow mode, but record evidence honestly. Shadow can be curious. Live must be conservative.

## 2026-08-28 to 2026-08-29 — Reliability, UI, And Evidence Honesty

Dinesh noticed repeated issues like Zerodha connection failures, LTP unavailable messages, expired setups, blocked trades, confusing notifications, and too many buttons fighting for attention.

The project shifted from adding features to fixing trust:

- Zerodha quote handling needed to be clearer.
- Shadow trades needed fresh real quotes and executable bid/ask depth.
- Expired setups should not keep creating noisy repeated notifications.
- The app needed a better place to track issues, because chat history was becoming too expensive and hard to follow.
- Legal/help buttons, emergency stop, notification placement, and action buttons needed to support quick trading decisions instead of distracting from them.

The key product thought from this phase:

If the app cannot clearly explain why it traded, why it rejected, or why it stayed quiet, then it cannot be trusted.

The decision was to make the repo itself make the repository self-documenting what to do:

- `docs/CODE_MAP.md` tells where code lives.
- `PROJECT_LEDGER.md` tracks unfinished work.
- `ENGINEERING.md` stores safety and editing rules.

The project also adopted a rule: do not make another monolith while trying to split a monolith. New logic should go into small focused modules with minimal wiring.

## 2026-08-31 — Learning What Uses Capital Best

Dinesh asked a deeper question: not just which trades win, but which trades make the best use of limited capital?

That changed the learning roadmap. MarineDrive should measure:

- how much capital each trade used,
- how much was at risk,
- how long capital was occupied,
- return on capital,
- return on capital per hour,
- profit per rupee of risk,
- MFE/MAE behavior,
- slippage and cost drag,
- and whether the chosen trade was better than the alternatives available at the same time.

The important decision was to keep strategy rules frozen while improving measurement. The app should learn selection and allocation, not keep mutating entry rules after every small sample.

Another key concern appeared: 100 trades from one unusual day should not teach the app a permanent lesson. So the learning layer now needs to track trading days, date span, market regimes, volatility conditions, expiry context, event context, and whether one session dominates the data.

The principle became:

MarineDrive should learn conditional market behavior over time, not memorize today's market.

## Current Direction

MarineDrive remains India-focused, Zerodha-connected, and Shadow-first.

The next real milestone is not more features. It is collecting a representative verified Shadow sample across multiple sessions, regimes, instruments, and expiry contexts.

Only after that should MarineDrive start answering:

- Which setups make the most rupees?
- Which setups use capital most efficiently?
- Which setups return fastest?
- Which setups lose too much after friction?
- Which setups deserve more capital later?
- Which setups should stay as research only?

Live auto-trading remains a later step, not the current objective.

## 2026-08-31 — Watching The Machine Without Depending On The Watcher

Dinesh wanted MarineDrive to become easier to debug like a serious trading system, but without adding paid infrastructure or making the app heavier.

The decision was to add free OpenTelemetry observability that can later connect to Grafana Cloud Free, while keeping MarineDrive's actual trading, evidence, and learning independent from monitoring.

The practical rule became:

If observability breaks, trading must not break; it should only say the watcher is degraded.

## 2026-08-31 — Writing The Constitution Before Teaching The Machine

Dinesh clarified that MarineDrive should not simply chase more trades, a higher win rate, or today's profit number.

The product direction became more mature: first define what the app is trying to protect and optimize, then let learning improve slowly through Shadow evidence, hypotheses, challengers, and out-of-sample validation.

The decision was to implement this in phases. The first sitting should create the machine-readable philosophy and strategy mandates. Shared learning eligibility, exceptional runners, instrument-expression optimization, portfolio risk governance, and Champion/Challenger promotion should remain research-first until enough evidence exists.

## 2026-08-31 — Judging Each Strategy By Its Job

Dinesh pushed the idea that MarineDrive should not judge every setup by the same simple win-rate lens.

The decision became: a compounding strategy should be judged by consistency, expectancy and contained losses, while an asymmetric strategy can be useful even with a low win rate if winners are meaningfully bigger than losers. Research and legacy ideas should stay clearly restricted until their evidence is good enough.

## 2026-08-31 — Events Are For Reaction, Not Prediction

Dinesh wanted MarineDrive to recognize the rare moments where a trade may deserve runner-style management, but without turning the app into a news-prediction machine.

The decision was to start safely: label opportunities as Normal, Strong or Exceptional Candidate using evidence already available in the trading stack, and tag whether the market is Normal, Event Watch, Event Active or Post Event.

Exceptional does not mean guaranteed big profit. It only means the setup has enough verified asymmetric evidence to study whether partial profit and runner management would add value.

Normal entries, stops, targets and time stops remain unchanged for now. Active runner execution should come later only after replay and Shadow evidence prove it helps without weakening protective downside control.

## 2026-09-01 — Saying No To More Features

Dinesh looked at the backlog and realised MarineDrive had become complex enough. It did not need more features, dashboards, or new learning subsystems. Adding them would only make the system heavier and harder to trust.

The question that started this: which remaining tasks actually move the product forward, and which are just scope creep?

What he believed before: the long roadmap of learning, UI, and observability work all seemed worth doing eventually.

What changed: he decided to apply the existing philosophy strictly — the real next milestone is not more features, it is collecting a representative verified Shadow sample across live sessions. So most of the roadmap was moved to "deferred" and will not be touched without a deliberate decision later.

What was kept and finished:
- A verified-versus-total Shadow counter that shows exactly why each trade does not count toward learning (so the trust gap "why did it stay quiet / why isn't this counting" is explained).
- Provenance and version stamps on every learning record, so old and new strategy logic are never blindly mixed.
- The safety rule "learning can never override live safety limits" was already enforced in code; only the formal boundary audit remains, and it can be closed without new features if the audit finds no gaps.

What remains uncertain: whether the remaining deferred learning ideas will ever be needed, and whether the code-only autonomy enforcement already fully covers every boundary. Those will only be revisited after enough real Shadow evidence exists.

## 2026-09-01 — Settings Belongs In The App, Not In Code

Dinesh wanted to stop editing code every time a common runtime choice changes (UI density, notification position, diagnostics visibility, Shadow/Quote/Learning/Live preference sets). He approved a guarded Settings panel instead of a new trading feature.

The question that started this: why should safe, non-trading runtime preferences live only in source files when the terminal already has a lock and security gate?

What was believed before: the strict "no more features" decision from earlier today applied to everything, including small configuration surfaces.

What changed: he decided a settings panel is configuration plumbing, not a feature, and reserved the earlier scope decision for trading/learning/dashboard subsystems. Trading strategies, indicators, scoring, risk thresholds, kill switches, and learning eligibility stay untouched.

How safety stays intact: settings carry three levels — GREEN (editable, browser-safe), AMBER (editable but needs confirmation), RED (constitutional and read-only, visible so the user understands why the app refuses unsafe behavior). Only local UI/diagnostic display preferences are wired to live UI in this release; Shadow/Live/Quote/Learning/Security/Storage items are stored preferences with execution wiring still planned. The panel must never let a RED rule be weakened.

What remains uncertain: how many of the staged (STAGED) preferences should eventually wire to real runtime behaviour, and whether that wiring can happen without crossing any execution/risk boundary.

## 2026-09-01 — "Can I turn MarineDrive into a US app? And what must I do once, not twice?"

Dinesh asked a bundle of forward-looking questions after a big audit-and-fix session. The questions were: (1) are there still code/logic improvements, (2) is he ready for live autotrading, (3) can MarineDrive be remixed into a US (Alpaca) app called "MarineDrive", (4) what should he do now so he isn't making the same change in many places later, and (5)/(6) whether and how two apps (India + US) can share learning and "what was fixed when" without wasting build effort.

What the audit already fixed this session (the mechanics): unhandled promise rejections, null-unsafe string access in the journal, a NaN risk-gate bug, an ATR off-by-one and an empty-candle NaN, per-tick localStorage re-parsing, an unbounded spot cache, an O(n²) tick merge, a duplicate server calendar file, duplicated IST time helpers, dead files, and long unreadable lines. All committed (7e89341) and pushed.

What he learned about the code from looking: the app is much more India/Zerodha-specific than the clean abstractions suggest. There is a nice "BrokerAdapter" interface file, but nothing actually routes runtime execution through it — about 81 files reference Zerodha/Kite directly, and about 115 files carry India assumptions (IST, NIFTY/BANKNIFTY, INR/₹, STT/SEBI taxes, MIS product type, NSE/BSE, the NSE holiday calendar, and even "INDIA VIX" and "NIFTY is a major index" hardcoded inside otherwise-neutral math files). So the seams between "universal trading logic" and "India specifics" were never drawn.

What he decided about live trading: not ready, and the repo already says so. The shadow/safety code is locally tested (18/18), but nothing is verified in a deployed Cloud Run + Firestore + real market-hours environment, and the outstanding engineering items (server-side enforcement of every risk limit, ambiguous-order-timeout, restart recovery, kill-switch drill, full-lifecycle evidence test) are still open. Live stays off until that evidence exists.

What he decided about MarineDrive (US/Alpaca): not to build a second app blindly, and not to force US support into MarineDrive now. The right move is to draw one clear seam — a "market profile" (timezone, session, holidays, tick, lot, product types, cost model, index list, VIX proxy) plus making the BrokerAdapter actually authoritative — so a future fork only swaps an adapter and a profile while the strategy/evidence/learning/risk core is copied untouched.

What he decided about sharing between the two apps: markets are genuinely different, so pooled win rates and coefficients would corrupt both. Share the learning FRAMEWORK and the FIX KNOWLEDGE, not the data. Concretely: share a typed adapter+profile contract (zero-run-time-dependency package), a versioned fix/playbook, a `[shared]` vs `[india]` vs `[us]` commit/tag convention, and a decision log so he never re-pays build effort to re-discover a bug or re-decide architecture.

 What remains uncertain: whether he will fork MarineDrive before or after making the seam refactor inside MarineDrive, and how much of the 81-file Zerodha coupling is worth de-coupling now versus at fork time.

## 2026-09-02 — Protecting Learning During the Fork (The Hardest Bug to Detect)

Dinesh asked to document the key risks to the learning system during the GoldenGate→MarineDrive fork, so nothing silently breaks evidence integrity.

What he learned about the fork's danger zone: the learning system depends on a single evidence-integrity marker called `ZERODHA_KITE_LIVE`. Three functions in `shadowEvidence.ts` (`isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome`) all check `pos.quoteSource === 'ZERODHA_KITE_LIVE'` or `outcome.quoteSource === 'ZERODHA_KITE_LIVE'`. If someone renames this marker to `ALPACA_LIVE` in some files but forgets it in others, the learning gate will silently start rejecting every single Shadow outcome as untrusted. The app will still run, charts will still show, trades will still execute — but learning will stop cold. No crash, no error, no warning. The hardest bug in the fork.

What he decided: the `ZERODHA_KITE_LIVE` → `ALPACA_LIVE` rename must happen atomically in one commit batch. Every setter AND every checker together. Never split it. The literal broker-source identifier inside the trusted-evidence checker functions (`shadowEvidence.ts`: `isVerifiedShadowPosition`, `isEntryVerifiedShadowPosition`, `isTrustedLearningOutcome`) may be renamed in P4 — this is the only permitted touch of learning files, literal string replacement only. All learning logic/math/eligibility stays untouched. The learning gate is untouchable; the plumbing that feeds it is what changes.

What else must stay intact: `quoteLookup.ts` exchange prefixes (`NFO:`, `NSE:`, `BSE:`, `BFO:`, `MCX:`) feed quote resolution which feeds evidence. If renaming breaks quote matching, `isLtpAvailable === false`, risk evaluation freezes, no exits happen, and again no learning outcomes. CAS strategy time windows and the IST clock are not learning logic, but if they break, CAS candidates stop emitting — a coverage loss, not a learning break. Still fix promptly.

**GG-005 freeze:** During migration, sample accumulation is frozen. Indian/Zerodha evidence must NOT mix with US/Alpaca evidence into one maturity count. MarineDrive effectively begins a fresh trusted US evidence population after P4. Existing learning architecture and machinery stay, but market evidence starts clean. Once Alpaca is operational, GG-005's runtime sample reference updates from "live Kite data sessions" to Alpaca-based sessions.

What remains uncertain: how cleanly Alpaca's WebSocket quote stream will map to the existing Kite binary protocol parser (`kiteTickerManager.ts`). The parser is Kite-specific and will need a full rewrite from Alpaca docs, not a rename.

## 2026-09-01 — Operating As A Remixed App: Primary Bug-Fixing vs Alpaca-Focused Implementation

Dinesh clarified the workflow relationship between the two applications:
- The primary app (MarineDrive) is used first to debug, harden, and solve core trading/architectural issues.
- Prompts and ideas from that work are then ported into this remixed app (MarineDrive).

The crucial product decision and principle:
- MarineDrive is an independent, Alpaca-powered US trading terminal.
- When prompts, issue descriptions, or bug fixes are brought over from MarineDrive, the implementation must NOT blindly implement them if they are specific to India or Zerodha/Kite (e.g. Zerodha login quirks, NSE/BSE holidays, STT/SEBI tax rules, NIFTY lot sizes, or Kite WebSocket reconnects).
- Instead, the implementation must explicitly identify what is irrelevant to MarineDrive, filter it out, and focus purely on US Equities/Options, Alpaca integrations, USD accounting, and US market structure.
- Universal structural fixes (such as ErrorBoundaries, storage quota management, safe async boundaries, rate limiters, and clean state separation) should be adopted, while broker/market-specific details must be adapted for Alpaca.

## 2026-10-02 — First Honest Look At The Post-Reset Shadow Record

Dinesh asked a simple, important question: since we started learning after the reset, what did each day actually do — did we make or lose money, did the app change itself, and is any strategy winning yet?

What the evidence showed (from the real outcomes database, not a dashboard): across the five sessions from 2026-09-25 to 2026-10-01 the Shadow book lost about $2,658 in total, with only the first partial day positive. Roughly two-thirds of all trades ended near flat ("breakeven"), one day (09-30) produced 64% of the whole sample, and no strategy had a positive edge that could be trusted — the few small winners had tiny samples, while a handful of strategies (VWAP pullback, Keltner mean-reversion, hammer) carried most of the losses.

Two reporting problems were making the picture confusing: the EOD evidence report said "0 trusted outcomes" while the Brain had actually learned from 595, and the EOD learning digest was still using an India/IST day boundary that mixed the prior US evening into the wrong day. Both were honesty bugs in the reporting layer, not a broken learning gate. Dinesh decided to fix the reporting so the numbers can be trusted, and to archive two leftover India (NIFTY/BANKNIFTY) test records that did not belong in the US evidence.

What changed: the EOD report now includes the server-owned evidence, the digest keys on the US/Eastern trading day, and the leftover India rows are archived. What remains uncertain: the 66% breakeven rate and the one-day concentration are not yet explained, and until exit behaviour is diagnosed and a genuinely representative sample exists, the app is not remotely live-ready. Learning itself is alive and bounded — it only adjusts SHADOW ranking hints, never strategy math or real-money behaviour.

## 2026-10-02 — The App Was Off, Not Sitting Out

Dinesh noticed there were no trades for a day or two and asked why. The answer was not a strategy decision: the app runs as a server process on his Mac, and when the machine went down/slept on Oct 1 the process died. An open browser tab showing "connected" does not keep the server alive — only a running server process hosts the API and runs the server-owned AutoTrader.

Decision: for now Dinesh wants to keep running locally, but wants it stable so the server does not die. So the local run was put under a macOS launchd agent (`com.marinedrive.terminal`) that auto-restarts it and wraps it in `caffeinate` so idle sleep cannot suspend it. Also recorded for later: if we deploy to Cloud Run, we must set `--min-instances=1` with CPU always allocated, because scale-to-zero or a throttled CPU silently stops the server-side cycles even when nobody closed anything. *(Superseded 2026-10-19: MarineDrive will be self-hosted/local, not Cloud Run.)*

What remains uncertain: the 69 stale open positions from Oct 1 still fill the local capacity, so even with the server back up it will spend the next session unwinding rather than taking new trades.

## 2026-10-08 — Do We Reset Learning After All These Changes?

After a large round of fixes (LIVE option sizing, exit pricing/partial fills, quota must not freeze exits, a single canonical evidence gate, the persisted quote-observation memory, and the W8 representative evidence window), the question came up: with so much changed, should we wipe learning and start clean?

The honest answer: no wipe, and no new epoch yet. None of the changes altered what counts as trusted evidence — the gate stayed the same or got stricter, and the epoch boundary (2026-09-25) already separates old history from active learning. During the review we also recovered ~977 genuine outcomes (855 verified) that had been orphaned by an accidental clear, re-validated them through the current gate, and confirmed the store is clean (zero "claims verified but isn't" rows). Wiping now would throw away real evidence and reset the representative-sample clock to zero right before the Paper proof, making new results harder to interpret.

Decision: keep learning as-is. If a future change ever alters the learning *math* (not just wiring/reporting), the right move is to start a **new epoch** (bump the epoch id/start), which quarantines history without deleting it — never a hard delete.

What remains uncertain: why the genuine evidence got orphaned originally; and whether the pre-change evidence should be re-baselined once the Paper round-trip (R2) and the evidence→learning proof (R1) are complete.

## 2026-10-19 — Leaving The Desk, And Staying Self-Hosted

Dinesh asked the practical question: if autotrading is on and he has to leave for hours or days, what happens to positions when he cannot watch them? The answer exposed a gap. The server can manage a fixed stop and target while its process is alive, but trailing-stop and time-stop are browser-owned and stop when the tab closes. Options also have no broker-side OCO protection.

Decision: one guided "Leave Safe" choice replaces the single emergency button — stop trading and keep positions, or flatten everything and stop. Stopping never liquidates by itself; flattening is an explicit second action. The app now warns honestly about what survives when the browser or server is off.

He also decided MarineDrive will be self-hosted, not deployed to Cloud Run. That removes the min-instances requirement, but not the underlying rule: the local server process must stay awake (launchd plus caffeinate) for server-side exits to keep working. If the machine sleeps or the process dies, equities still rely on Alpaca OCO and options are unprotected.

What remains uncertain: the leave-safe flow has not been clicked through by the operator, and the paper positions held at the time had no stored stops or targets, so "keep positions" would have left them unmanaged. That needs an explicit decision before the next open.

## 2026-11-02 — One Last 10-Session Run, With the Bar Written First

Dinesh said the project is starting to feel like nonsense: many days, a lot of build effort, no proof and no real winning trades. He asked whether to close it. The honest baseline supports the frustration rather than dismissing it: 11,729 trusted SHADOW outcomes since 2026-09-22 net **−$78,509.81**, average **−$6.69** per trade, **−0.28R**, win rate **33.7%**, and every one of the last ten recorded sessions lost money. None of that is a recording bug — the trusted-evidence gate is intact and the evidence-chain tests pass. It is the actual measured result so far.

Decision: do not close on mood, and do not keep building on hope. Run **one bounded 10-session SHADOW experiment with the pass/fail bar written down before it starts** (`docs/verification/SHADOW_RUN_2026-11-06_PREREG.md`). It cannot start until the already-running `NO_TARGET` exit-policy A/B is read out on 2026-11-05 16:30 ET, because mixing two exit policies would make the sample uninterpretable. The commit and exit policy are frozen for the window; only evidence-blocking fixes are allowed, and each must be logged. The run passes only with at least 30 new trusted outcomes, at least 95% complete entry/exit proof, and a **positive** new-sample average net P&L with a win rate at or above the 33.7% baseline. If it passes, that earns one small supervised Paper/Live evaluation — not Live sizing. If it fails, or produces too few trustworthy outcomes to judge, the trading-product hypothesis is closed or shelved.

What remains uncertain: whether the system can even produce 30 clean trusted outcomes in 10 sessions (the latest period was heavily negative and 19 positions were open), and whether the loss is a strategy problem or still an exit/quote-artifact problem. Also noted: the 2,000-row durable mirror is stale (newest row 2026-10-08) even though the SQLite store is live through today, so the baseline deliberately used SQLite.

