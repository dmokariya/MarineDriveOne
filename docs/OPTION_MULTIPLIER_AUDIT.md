# US Option Contract Multiplier (100×) Audit

Concern: in US markets 1 option contract = 100 shares. Any sizing formula that
treats `qty: 1` as 1 share (instead of 1 contract = 100 shares) understates
cash-at-risk and max-loss by 100×.

Audit date: 2026-09-11. Scope: every option sizing/risk/margin hook.

## Correct (already 100×-safe)

- `src/utils/riskGate.ts` `calculateRiskBasedQuantity` — `riskPerLotINR = priceDistance * validLotSize`
  and `quantity = lotCount * validLotSize`. Correct **when `instrumentMasterLotSize`
  is 100** for US options (it is, from `US_OPTION_LOT_SIZE` / OCC lot size 100).
- `src/utils/alpacaEntryExecution.ts` — `lotSize = isOption ? 100 : 1`, and the
  Alpaca order `qty` is sent in **contracts** (Alpaca options API multiplies by
  100 server-side). `limit_price` is the per-share premium. Correct.
- `src/utils/usTransactionCosts.ts` — `occFeeUSD = ceil(quantity/100) * 0.20`
  (options only) and TAF `* quantity`. Correct for per-contract fees.

## Needs a dedicated, careful fix (NOT changed in this pass — unit semantics entangled)

1. `src/utils/portfolioRiskGovernor.ts`:
   - `candidateRiskINR` (line 87) = `|entry − stop| × qty` and
     `positionRiskINR` (line 79) = `|entry − stop| × qty`. `qty` is in
     **contracts** for options (`US_OPTION_DEFAULT_CONTRACTS = 1`), so option
     risk is understated 100×.
   - `reduceToHeatLimit` (line 95) returns **shares** (`floor(rawQty/lot)*lot`),
     which is then fed back as `adjustedQuantity` into `candidateRiskINR` —
     a contract-vs-share unit mismatch inside the same function.
   - Fix requires settling ONE convention (shares everywhere), converting the
     option quantity at the entry boundary (`qty × 100`), and re-testing the
     BLOCK/REDUCE/ALLOW heat thresholds. This is live/Shadow risk-gate logic;
     not to be changed without end-to-end unit confirmation.

2. `src/utils/optionEngine.ts` `calculatePortfolioGreeks` — uses `qty / 50`
   (India half-lot artifact) for delta/gamma/theta/vega. For US options it
   should be `qty × 100` (shares). Its `netDelta` feeds the
   `NET_GREEK_EXPOSURE_HIGH` gate in `portfolioRiskGovernor`, so this also
   under-counts option delta and weakens that gate. Same careful-pass requirement.

3. `src/utils/optionEngine.ts` `calculateOptionSellingParameters` —
   `dailyThetaGainINR = theta × lots × 50` and defaults `quantity/lotSize = 65`
   are India-flavored display heuristics. Display-only (SignalCardItem), but the
   `× 50` should be `× 100` for US if/when the theta unit is confirmed.

## Recommendation

Fix `#1` first (it is the real live/Shadow risk gap): adopt shares as the single
unit in `evaluatePortfolioRiskGovernor`, convert option `quantity` (contracts) to
shares at the call site, and add a `test/optionMultiplierRisk.ts` asserting
`candidateRiskINR` and `positionRiskINR` reflect `premium_distance × contracts × 100`.
Then fix `#2` and `#3`. None were changed in this pass to avoid a risk regression.
