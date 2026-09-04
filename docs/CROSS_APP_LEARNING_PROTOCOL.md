# Cross-App Learning Protocol

Purpose: this file explains how MarineDrive can later share hard-earned lessons with a future US-focused app such as MarineDrive without corrupting either app's learning.

## Core rule

MarineDrive and MarineDrive may share the learning framework, evidence rules, safety playbook and bug-fix history. They must not share live calibration coefficients, win rates, slippage assumptions, position-sizing conclusions or market-specific profitability claims as trusted trading input.

In plain English: share the map, not the treasure marks. India and US markets behave differently.

## What can be shared

- Evidence schemas and required provenance fields.
- Broker-adapter interface ideas.
- Market-profile structure: timezone, calendar, session windows, tick sizes, lot rules, product types, costs and volatility proxy.
- Safety invariants: no stale quotes, no synthetic fills, no learning override of risk, no promotion without out-of-sample proof.
- Test patterns and CI checks.
- Fix-log entries that describe a bug class, the safe fix pattern and verification.
- Documentation style and engineering workflow rules.

## What must not be trusted across apps

- MarineDrive strategy win rates.
- MarineDrive empirical ranking adjustments.
- India option liquidity/slippage coefficients.
- India tax, brokerage, margin or lot assumptions.
- NIFTY/BANKNIFTY regime conclusions as direct US conclusions.
- Any raw private trade data, broker payload, account identifier, secret, token or portfolio detail.

## Required provenance for future learning records

Every learning record should eventually carry these fields or an explicit `UNKNOWN`/`LEGACY` value:

- appName
- appVersion
- marketProfileVersion
- brokerAdapterVersion
- strategyVersion
- strategyMandateVersion
- philosophyVersion
- predictionVersion
- allocationModelVersion
- exitPolicyVersion
- regimeModelVersion
- instrumentExpressionVersion
- origin: AUTO / MANUAL / REPLAY / IMPORTED
- mode: SHADOW / LIVE / RESEARCH
- instrumentClass
- underlying
- marketRegime
- volatilityRegime
- eventContext
- expiryContext
- evidenceTier
- quoteSource
- executionQuality
- learningProfileVersion

Missing provenance should restrict learning. It should never be invented after the fact.

## Cross-app import rule

If MarineDrive imports a MarineDrive idea, it starts as `RESEARCH_IMPORTED`. It must run through MarineDrive's own Shadow evidence, out-of-sample checks and promotion gates before influencing ranking or allocation.

If MarineDrive imports a MarineDrive idea, the same rule applies in reverse.

## Promotion rule

No app may promote another app's conclusion directly into Live trading. Cross-app evidence can only create a hypothesis.

