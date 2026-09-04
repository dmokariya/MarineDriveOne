# MarineDrive Quant & Algo Trading Terminal — Technical Blueprint Specification

> **Version:** 3.0.0 Institutional Production Blueprint  
> **Target Markets:** Indian Equity & Equity Derivatives (NSE Cash, NFO NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY Options, BSE BFO SENSEX Options)  
> **Runtime Stack:** Node.js (Express + TypeScript) backend + React 19 (Vite + Tailwind CSS) client + Cloud Firestore persistence.

---

## 1. Architectural Philosophy & Non-Predictive Edge Concept

The MarineDrive platform operates under the core mathematical axiom:
$$\text{Expected Value (EV)} = (P_{\text{win}} \times W_{\text{avg}}) - ((1 - P_{\text{win}}) \times L_{\text{avg}}) - \text{Friction}$$

Where:
- $P_{\text{win}}$ is the empirical Bayesian posterior win probability.
- $W_{\text{avg}}$ is the average gain in ₹.
- $L_{\text{avg}}$ is the average loss at hard invalidation.
- $\text{Friction} = \text{Slippage} + \text{STT} + \text{Exchange Turnover} + \text{SEBI Charges} + \text{GST} + \text{Stamp Duty}$.

The system never attempts market prediction. It continuously scans for high-confluence structural setups, evaluates market regime alignment, strictly filters trades with $\text{EV} \le 0$, sizes exposure via fractional Kelly / ATR models, and manages positions through deterministic trade state machines.

---

## 2. Market Regime Taxonomy & Detection Matrix

Every asset tick and candle sequence is classified into one of 7 distinct market regimes:

| Regime ID | Technical Condition | Ideal Setup Class | Forbidden Setup Class |
|---|---|---|---|
| `BULL_TREND_STRONG` | $\text{Price} > \text{EMA}_{20} > \text{SMA}_{50}$, $\text{ADX} > 25$, $\text{VWAP} > \text{Close}_{t-1}$ | Momentum Scalp, CE Breakout | Counter-trend Mean Reversion |
| `BULL_TREND_PULLBACK` | Uptrend intact, $\text{Price}$ pulls back into $\text{EMA}_{20} / \text{VWAP}$, $\text{RSI}_{14} \in [40, 52]$ | Trend Pullback Continuation | Short Strangles |
| `BEAR_TREND_STRONG` | $\text{Price} < \text{EMA}_{20} < \text{SMA}_{50}$, $\text{ADX} > 25$, $\text{VWAP} < \text{Close}_{t-1}$ | PE Momentum Breakdown, PE Scalp | Long CE Breakout |
| `BEAR_TREND_RALLY` | Downtrend intact, $\text{Price}$ bounces into $\text{EMA}_{20} / \text{VWAP}$ resistance, $\text{RSI}_{14} \in [48, 60]$ | Bearish Continuation Short | Breakout Longs |
| `RANGE_BOUND_LOW_VOL` | $\text{ADX} < 20$, $\text{ATR}_{14} < 0.8\times \overline{\text{ATR}}_{30}$, price oscillating within CPR | Short Strangle, Mean Reversion | Directional Momentum |
| `RANGE_BOUND_HIGH_VOL` | Wide oscillating swings between Daily Pivot $R_1 / S_1$, elevated IV | Intraday Mean Reversion | Naked Options Buying |
| `HIGH_VOLATILITY_EXPANSION` | $\text{ATR}_{14} > 1.8\times \overline{\text{ATR}}_{30}$, sudden news / event expansion | Long Straddle / Strangle Breakout | Unhedged Short Options |

---

## 3. Mathematical Models & Quantitative Equations

### A. Black-Scholes Greeks Formulation
For an option with underlying price $S$, strike $K$, risk-free rate $r = 6.5\%$, time to expiry $T$ (years), and implied volatility $\sigma$:
$$d_1 = \frac{\ln(S/K) + \left(r + \frac{\sigma^2}{2}\right)T}{\sigma \sqrt{T}}, \quad d_2 = d_1 - \sigma \sqrt{T}$$

- **Call Delta ($\Delta_c$)**: $N(d_1)$
- **Put Delta ($\Delta_p$)**: $N(d_1) - 1$
- **Gamma ($\Gamma$)**: $\frac{N'(d_1)}{S \sigma \sqrt{T}}$
- **Theta ($\Theta_{\text{call}}$)**: $-\frac{S N'(d_1) \sigma}{2\sqrt{T}} - r K e^{-rT} N(d_2)$
- **Vega ($\nu$)**: $S \sqrt{T} N'(d_1)$

### B. Bayesian Prior & Wilson Score Interval Calibration
Empirical probability bounds are calculated using Wilson's Score Interval (95% confidence, $z = 1.96$):
$$w = \frac{\hat{p} + \frac{z^2}{2n} \pm z \sqrt{\frac{\hat{p}(1-\hat{p})}{n} + \frac{z^2}{4n^2}}}{1 + \frac{z^2}{n}}$$

Posterior calibration from empirical evidence:
$$\text{Posterior Mean} = \frac{\alpha_{\text{prior}} + \text{Wins}}{\alpha_{\text{prior}} + \beta_{\text{prior}} + \text{Total Trades}}$$

### C. Position Sizing & Half-Kelly Model
$$f^* = \frac{p(b + 1) - 1}{b}, \quad f_{\text{conservative}} = \max\left(0, \frac{f^*}{2}\right)$$
Where $b = \frac{W_{\text{avg}}}{L_{\text{avg}}}$.

Capital allocated per trade is capped at:
$$\text{Risk Capital} = \min(\text{Account Equity} \times 0.015, \text{ATR-based Stop Amount})$$
$$\text{Lots} = \left\lfloor \frac{\text{Risk Capital}}{\text{LotSize} \times (\text{Entry} - \text{SL})} \right\rfloor$$

---

## 4. Indian F&O Friction & Cost Model

All net PnL calculations must account for the statutory SEBI cost structure:
- **Brokerage**: ₹20 per executed order (or 0.03%, whichever is lower).
- **STT (Securities Transaction Tax)**: 0.125% on option premium sell value; 0.0625% on delivery.
- **Exchange Turnover Charges**: NSE 0.05% on premium value; BSE 0.0375%.
- **GST**: 18% on (Brokerage + Exchange Charges + SEBI Charges).
- **SEBI Turnover Fee**: ₹10 per crore (₹0.0001%).
- **Stamp Duty**: 0.003% (₹300 per crore) on buy-side turnover.

---

## 5. Dual-Tier Execution Engine & Trade State Machine

```
   [Market Tick / Signal Generated]
                 │
                 ▼
       [Data Quality Gate]
       (Check: Stale? Spread > 1.5%? No quotes?)
                 │
        ┌────────┴────────┐
        │ Pass            │ Fail
        ▼                 ▼
[Trading Mode?]     [DISCARD / LOG]
  ├── LIVE BROKER: Strict Risk Gate (EV > 0, WinRate >= 58%, Drawdown Gate)
  └── SHADOW TRADER: Exploratory Policy (Takes valid setups to learn empirical prior)
        │
        ▼
   [STATE: ARMED] ──> [STATE: ENTERED] ──> [STATE: MANAGING] ──> [STATE: EXITED] ──> [STATE: REVIEWED]
```

---

## 6. Zero Secrets & Regulatory Mandates
1. Master authentication uses SHA-256 HMAC session tokens.
2. Broker API keys are retained exclusively in server-side memory (`serverBrokerSession`).
3. Single-click Hard Kill Switch stops all execution and closes active positions.
4. Continuous broker orderbook and position reconciliation prevents duplicate fills and ghost positions.
