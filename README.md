# MarineDrive Terminal — US Equities & Options (Alpaca)

An institutional-grade algorithmic trading terminal and quant engine for **US Equities and Options** via **Alpaca (paper first)**. Built with Alpaca REST/trading + real-time streaming quotes, OCC-standard option symbols, Black-Scholes Greeks, statistical Moneyness & Theta-decay filtering, and an automated profit-mandate execution engine.

Shadow mode explores every configured instrument, direction, strategy, expiry class and market regime before anything is considered for live capital.

---

## Key Capabilities

1. **Alpaca Integration**:
   - Alpaca OAuth-style API key configuration (server-side secrets only; never in the browser).
   - Real-time quotes (`LTP`, `netChange`, `changePct`, bid/ask orderbook depth) over HTTP and WebSocket.
   - Paper order execution with entry/exit/reconciliation; Live is structurally disabled unless explicitly set.
   - Lot sizing calibrated to US option multipliers (100× share-equivalent) and contract metadata.

2. **Options Engine (US / OCC)**:
   - OCC-standard symbols (`SPY250116C00580000`) via `buildOptionTradingSymbol`; OCC-aware parser.
   - Black-Scholes Delta, Moneyness and Theta-decay filtering.
   - Per-leg cost attribution (fees/commission in USD) rather than blended Indian statutory costs.
   - Shadow-first: options coverage enters Shadow-only before any consideration of Live.

3. **Rigorous Quantitative & Risk Engine**:
   - Moneyness & Black-Scholes Greeks with genuine quote/lot metadata.
   - Expected Value (EV) with Monte Carlo drift-diffusion + Bayesian likelihood.
   - Bad-Trade & Theta-Trap filter: counter-trend/OTS setups with negative EV are flagged and secluded.
   - Must-Take A+ Setups: only high-probability setups with positive EV qualify for the automated path.

4. **Selective Profit-Only Auto-Trader (Shadow)**:
   - Strict confidence gate and positive EV requirement.
   - Dynamic trailing stop loss and time-based exit rules.
   - Emergency kill switch, daily loss limit, position limits and server-side risk admission.
   - Execution is independent of learning/audit/reporting; a reporting failure never blocks trading.

5. **Learning & Evidence Integrity**:
   - Verified Shadow outcomes (`ALPACA_LIVE` quote source required) train probability/regime learning.
   - Unverified, stale, off-hours, fallback or synthetic records never enter trusted calibration.
   - Quant memory persists across sessions via seed archives + SQLite evidence store.

---

## Tech Stack & Architecture

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + Lucide Icons + Motion
- **Backend / API Proxy**: Node.js + Express + TypeScript (`server.ts`) + `@google/genai`
- **Build System**: Vite (SPA client build) + esbuild (CJS bundle for `server.ts`)

---

## Project Structure

```
├── .env.example              # Environment variables template
├── metadata.json             # Applet metadata and permissions
├── package.json              # NPM dependencies and run scripts
├── server.ts                 # Express backend server & Alpaca proxy
├── tsconfig.json             # TypeScript compiler settings
├── vite.config.ts            # Vite build configuration
├── src/
│   ├── main.tsx              # React entry point
│   ├── App.tsx               # Master terminal layout, state & AutoTrader loop
│   ├── index.css             # Tailwind CSS entry
│   ├── types.ts              # Strong TypeScript models & interfaces
│   ├── components/
│   │   ├── Header.tsx                 # Top navigation, status ticker & Alpaca auth trigger
│   │   ├── TickerBar.tsx              # Dynamic real-time market indices ticker
│   │   ├── ActivePositionsView.tsx    # Live P&L monitor, SL visualizer, manual exit
│   │   ├── TradeDetailsModal.tsx      # Deep quant analytics, Monte Carlo & Greeks
│   │   ├── AutoTraderConfirmModal.tsx # Disciplined Auto-Trader confirmation modal
│   │   ├── OrderExecutionModal.tsx    # One-click order confirmation dialog
│   │   ├── ExecutionLogDrawer.tsx     # Terminal logs & audit trail
│   │   └── PerformanceDashboard.tsx   # Win rate stats, cumulative PnL, risk-reward
│   └── utils/
│       └── quantEngine.ts             # Black-Scholes Greeks, Moneyness, EV Engine
```

---

## Getting Started / Local Development

1. **Prerequisites**: Node.js ≥ 22 (see `engines` in `package.json`); npm. npm is the canonical package manager.
2. **Install**: `npm install` (CI uses `npm ci` against the tracked `package-lock.json`). The repository also tracks a legacy `bun.lock` for migration history only — it is not authoritative, so do not `bun install` or regenerate it.
3. **Configure**: copy `.env.example` to `.env` and set Alpaca paper keys, Google-only auth allowlist, and Firebase project (runtime items for the operator).
4. **Run dev server**: `npm run dev` → `http://localhost:3002`.
5. **Build**: `npm run build` → static client in `dist/` + `dist/server.cjs`.
6. **Production**: `npm start`.

---

## Environment Configuration

Create a `.env` file in the root directory:

```env
ALPACA_API_KEY="your-alpaca-paper-key"
ALPACA_API_SECRET="your-alpaca-paper-secret"
ALPACA_ENV=PAPER
GEMINI_API_KEY="your-gemini-api-key"
APP_URL="http://localhost:3002"
```