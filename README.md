# Pathwise: Portfolio Projection Lab

**A Monte Carlo web app for exploring the range of possible investment outcomes, and for analysing historical price data.**

Pathwise does not give one forecast. It runs thousands of simulated futures from the assumptions you enter and shows the whole range of outcomes, including the unlucky ones, so decisions are not built on a single number.

**Live app:** https://v0-pathwise-montecarlo.vercel.app
**Related article:** [Thinking in Probabilities: A Plain-Language Guide to Monte Carlo Simulation and Bayes' Rule in Finance](https://www.linkedin.com/pulse/thinking-probabilities-plain-language-guide-monte-carlo-bharaj-vrunf/)

> **Educational tool. Projections and analyses are hypothetical and are not financial advice.** Results depend entirely on the assumptions entered. Historical data does not predict future returns.


---

## Table of contents

- [What it does](#what-it-does)
- [How the simulation works](#how-the-simulation-works)
- [Pages](#pages)
- [Getting started](#getting-started)
- [Using your own price data](#using-your-own-price-data)
- [Optional ticker lookup](#optional-ticker-lookup)
- [Tech stack](#tech-stack)
- [Testing and diagnostics](#testing-and-diagnostics)
- [Limitations](#limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Author](#author)

---

## What it does

### Projection lab (Monte Carlo simulator)

- Model a **starting investment**, **annual contributions** (with optional annual growth), an **accumulation period** and a **withdrawal period** with spending in today's dollars.
- Set the **expected return**, **volatility** and **annual fee**.
- Choose the **return model**:
  - **Lognormal**: returns cannot fall below -100%.
  - **Student-t**: heavier tails for more frequent extreme years.
  - **Historical bootstrap**: draws from price history you load yourself.
- Set **average inflation** and **inflation volatility**, plus an optional **target amount** in today's dollars.
- Run **10,000, 25,000, 50,000 or 100,000** simulations. A **seed** makes any run reproducible.
- Build **multiple scenarios** (add or duplicate them) and compare them. The same random draws are reused across scenarios, so differences come from the inputs and not from luck.
- Switch the **inflation-adjusted view** on or off. The simulation stores both nominal and real values, so toggling never re-runs it.
- **Save, load, share, export and import** setups.

### Stock analysis (historical analysis)

Load price history (CSV) for up to five stocks or funds, then see:

- Growth, **CAGR** and **annualized volatility**
- **Maximum drawdown**, with peak, trough and recovery
- **Sharpe, Sortino and Calmar** ratios
- **Value at Risk and Expected Shortfall** (95%, historical)
- **Beta, alpha, correlation, tracking error and information ratio** against a chosen benchmark
- Results can feed the projection lab as a scenario

### Transparency

- A **methodology page** documents every formula and its limitations.
- A **diagnostics page** runs built-in checks on the simulation engine.

---

## How the simulation works

Each simulated path steps through the years. In every year:

1. **Inflation** is drawn (fixed if inflation volatility is 0), and a price index is updated.
2. **Withdrawals**, if the withdrawal phase has begun, are taken at the start of the year and indexed to inflation. If the balance is too small, it is withdrawn in full and the path is marked as depleted.
3. **Return** is drawn from the chosen distribution, after fees.
4. **Contributions**, during the accumulation phase, are added at the end of the year and grow at the contribution growth rate.
5. **Real value** is recorded as the nominal balance divided by the price index.

**Lognormal returns** are parameterised so that the arithmetic mean and volatility match the inputs:

```
sigma^2 = ln(1 + (volatility / (1 + mean))^2)
mu      = ln(1 + mean) - sigma^2 / 2
return  = exp(mu + sigma * Z) - 1,   Z ~ N(0, 1)
```

**Student-t returns** use heavier-tailed shocks scaled to the stated volatility.

**Historical bootstrap** draws observed periodic returns with replacement and compounds them into one year at a time.

Outputs include percentile bands (such as the 10th, 50th and 90th percentiles) for each year, final-balance distributions, the probability of reaching a target, and the probability of running out of money.

See the in-app **Assumptions and methodology** page for the full set of formulas.

---

## Pages

| Route | Purpose |
|---|---|
| `/` | Projection lab: configure scenarios and run simulations |
| `/stocks` | Stock analysis: load price history and view risk metrics |
| `/assumptions` | Methodology, formulas and limitations |
| `/diagnostics` | Automated engine checks |

---

## Getting started

### Prerequisites

- Node.js 18 or later
- A package manager (`pnpm`, `npm` or `yarn`)

### Install and run

```bash
git clone https://github.com/dsbharaj-blip/Monte-Carlo-Stock-Simulation.git
cd Monte-Carlo-Stock-Simulation
pnpm install        # or: npm install
pnpm dev            # or: npm run dev
```

Open http://localhost:3000.

### Build for production

```bash
pnpm build
pnpm start
```

---

## Using your own price data

The app does not bundle or scrape market data. Load your own history on the **Stock analysis** page.

**Accepted CSV format**

- A `Date` column and a `Close` column (an `Adj Close` column is preferred when present)
- Comma or semicolon separators
- Date formats: `YYYY-MM-DD`, `MM/DD/YYYY` or `DD/MM/YYYY` (choose the matching format in the dropdown)

```csv
Date,Close,Adj Close
2024-01-02,100.00,100.00
2024-01-03,100.85,100.85
```

**Why adjusted prices?** They account for stock splits and dividends. Unadjusted prices can create artificial gaps and understate total return.

**Data handling:** rows are sorted by date, duplicate dates and invalid prices are removed, and the data frequency (daily, weekly or monthly) is detected automatically. When several assets are loaded, they are aligned on their common date range.

Many brokerages and finance sites let you export historical prices as CSV.

---

## Optional ticker lookup

Ticker lookup uses a server-side route and an [Alpha Vantage](https://www.alphavantage.co/) API key. It is optional: CSV upload works without it.

1. Get a free key from Alpha Vantage.
2. Create a `.env.local` file in the project root:

   ```bash
   ALPHAVANTAGE_API_KEY=your_key_here
   ```

3. Restart the dev server.

The key is read on the server and never exposed to the browser. The free tier is limited (about 25 requests per day at the time of writing), so check the provider's current limits. Do not commit your key to version control.

---

## Tech stack

- [Next.js](https://nextjs.org/) (App Router) and [React](https://react.dev/)
- TypeScript
- [Tailwind CSS](https://tailwindcss.com/) and [shadcn/ui](https://ui.shadcn.com/)
- [Recharts](https://recharts.org/) for charts
- [Zod](https://zod.dev/) for input validation
- Deployed on [Vercel](https://vercel.com/)
- Initial scaffolding built with [v0](https://v0.app/)

---

## Testing and diagnostics

Open `/diagnostics` in the running app to see automatic checks on the engine, for example:

- With zero volatility and zero inflation, results match a closed-form calculation. As a hand check, saving $6,000 a year for 30 years at 7% gives about $566,765.
- The same seed gives identical results.
- Percentile bands are monotonic.
- Real values equal nominal values divided by the price index.

To run unit tests locally:

```bash
pnpm test
```

If you find a result that looks wrong, please open an issue with the inputs and the seed used.

---

## Limitations

Pathwise is deliberately simple. It does **not** model:

- Taxes, account types or tax-loss harvesting
- Changing asset allocation or rebalancing rules
- Trading costs, liquidity or investor behaviour
- Currency risk
- Regime changes or correlations that shift in a crisis
- Uncertainty in the inputs themselves (the average return you enter is treated as known)

Other things to keep in mind:

- **Garbage in, garbage out.** The output is only as good as the assumptions.
- **Fat tails.** Lognormal returns understate extreme years. Use Student-t or the bootstrap for a more cautious view.
- **Survivorship bias** and **short histories** can make historical data look better than reality.
- A fixed seed makes results reproducible. It does not make them predictive.

---

## Roadmap

Ideas under consideration:

- Multiple assets per portfolio with correlations and rebalancing
- Additional withdrawal rules and tax treatment
- A safe-withdrawal-rate finder
- More export options (PDF report)

Suggestions are welcome.

---

## Contributing

Feedback is very welcome, especially from people working in finance, risk and data.

1. Open an issue describing the bug or idea, including inputs and the seed for any numeric problem.
2. For code changes, fork the repository, create a branch, and open a pull request.

---

## Author

**Deep Singh Bharaj**
LinkedIn: https://www.linkedin.com/in/dsbharaj

---

## Disclaimer

This software is provided for educational purposes only. It is not investment, financial, legal or tax advice. All results are hypothetical and based on user-entered assumptions. Past performance does not guarantee future results.
