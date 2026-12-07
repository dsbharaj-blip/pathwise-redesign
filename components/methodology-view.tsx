'use client'

import React from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle,
  HelpCircle,
  Info,
  Scale,
  Shield,
  Sparkles,
} from 'lucide-react'

const METHODS = [
  {
    title: 'Return & Volatility Parameterization',
    formula: 'sigma_ln^2 = ln(1 + (vol / (1 + mean))^2), mu_ln = ln(1 + mean) - sigma_ln^2 / 2, R_t >= -0.999999',
    body: 'Projections use annual arithmetic mean returns after fees in IEEE-754 Float64 precision. Lognormal paths match the entered arithmetic mean and standard deviation. Student-t paths draw standardized shocks scaled by sqrt(df / (df - 2)) for heavier tails. Annual returns are clamped at -99.9999% to guarantee non-negative compounding.',
  },
  {
    title: 'Annual Step Order & Monte Carlo Loop',
    formula: '1) CPI_t = CPI_{t-1}(1+pi_t)  2) W_t = W_today*CPI_{t-1}  3) B <- (B - W_t)(1+R_t)  4) B += C_t  5) Real = B/CPI_t',
    body: 'Each path begins by drawing annual inflation (clamped at >= -2% when stochastic) to update CPI. Next, retirement withdrawals (if t > accumulationYears) are taken at the start of the year; if balance is insufficient, the remaining balance is withdrawn and depletion is recorded. Investment returns compound, accumulation contributions are added at year-end, and real values divide by CPI_t.',
  },
  {
    title: 'Common Random Numbers (CRN) & PRNG',
    formula: 'xoshiro128**(splitmix32(seed ^ path ^ year ^ salt)), u1 = max(1e-12, U1)',
    body: 'All scenarios in a multi-scenario run share the exact same underlying normal inflation and return shocks per (path, year) via xoshiro128** and Box-Muller with a u1 >= 1e-12 guard. Differences between scenarios therefore reflect structural parameter changes rather than Monte Carlo noise.',
  },
  {
    title: 'Monte Carlo Standard Errors & 95% CIs',
    formula: 'SE(mean) = s / sqrt(N), CI_95(Q_p) = [X_(floor(Np - 1.96*sd_rank)), X_(ceil(Np + 1.96*sd_rank))]',
    body: 'Means, variances, and cashflow averages accumulate via Neumaier compensated (Kahan) summation. Quantiles span a complete 0..100 (101-point) percentile grid per year with distribution-free order-statistic 95% confidence intervals and standard error estimates.',
  },
  {
    title: 'Path Time-Weighted Return & Max Drawdown',
    formula: 'TWR_t = TWR_{t-1}(1 + R_t), Annualized TWR = TWR_T^(1/T) - 1, MaxDD = min_t(TWR_t / max_{s<=t} TWR_s - 1)',
    body: 'Each simulated path tracks a pure cashflow-independent investment index alongside portfolio balance to report true annualized time-weighted return and worst peak-to-trough time-weighted drawdown.',
  },
  {
    title: 'Compound Annual Growth Rate (CAGR)',
    formula: 'CAGR = (P_end / P_start)^(1 / elapsed_years) - 1',
    body: 'CAGR measures the smoothed annualized rate of return across the common aligned date history. It reflects the geometric growth rate had the asset grown at a steady exponential pace.',
  },
  {
    title: 'Annualized Volatility',
    formula: 'sigma_ann = sqrt(annualization_factor) * std_dev(periodic_returns)',
    body: 'Periodic simple returns are calculated as (P_t / P_{t-1}) - 1. Sample standard deviation is multiplied by the square root of the detected annualization factor: 252 for daily trading days, 52 for weekly, or 12 for monthly data.',
  },
  {
    title: 'Drawdown, Trough & Recovery Duration',
    formula: 'DD_t = P_t / max(P_{0..t}) - 1',
    body: 'Drawdown at each observation is the percentage drop from the highest previous running peak. Maximum drawdown is the deepest trough in history. The start marks the prior peak, the trough is the lowest point, and recovery is the first subsequent date reaching that prior peak.',
  },
  {
    title: 'Sharpe, Sortino & Calmar Ratios',
    formula: 'Sharpe = (R - R_f) / sigma, Sortino = (R - R_f) / sigma_downside, Calmar = CAGR / |MaxDD|',
    body: 'The annual risk-free rate is converted to periodic rate: (1 + R_f)^(1/factor) - 1. Sharpe divides annualized excess return by total volatility. Sortino divides excess return by downside deviation below the risk-free benchmark. Calmar compares CAGR to maximum historical drawdown.',
  },
  {
    title: 'Value at Risk (VaR 95%) & Expected Shortfall (CVaR)',
    formula: 'VaR_95 = Percentile(Returns, 5%), CVaR_95 = E[Returns | Returns <= VaR_95]',
    body: 'Historical 95% VaR is the 5th percentile of observed periodic simple returns (a loss threshold exceeded 5% of the time). Expected Shortfall (CVaR) calculates the arithmetic average loss of the worst 5% of return periods.',
  },
  {
    title: 'Benchmark Statistics (Beta & Alpha)',
    formula: 'Beta = Cov(R_i, R_m) / Var(R_m), Alpha = (R_i - R_f) - Beta * (R_m - R_f)',
    body: 'Beta measures systematic covariance against the chosen benchmark asset. Jensen’s Alpha measures the annualized excess return generated over and above the expected return predicted by the Capital Asset Pricing Model (CAPM).',
  },
]

export function MethodologyView() {
  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-sky-400" />
          <span>Assumptions &amp; Quantitative Methodology</span>
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          A transparent, mathematical guide to Pathwise simulation engines, risk metrics, and their statistical boundaries.
        </p>
      </div>

      {/* Critical Limitations Callout */}
      <div className="p-5 rounded-xl bg-amber-950/20 border border-amber-500/30 space-y-3">
        <div className="flex items-center gap-2 text-amber-300 font-bold text-sm font-sans">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span>Important Model Limitations &amp; Caveats</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-amber-200/80 leading-relaxed font-sans">
          <div className="space-y-1">
            <strong className="text-amber-100 block">• Past Performance Is Not Predictive:</strong>
            Historical prices reflect past economic conditions and survivorship bias. A short sample may omit major regime shifts, recessions, or liquidity crises.
          </div>
          <div className="space-y-1">
            <strong className="text-amber-100 block">• Model &amp; Fat-Tail Risk:</strong>
            Standard lognormal distributions understate extreme tail risks. While Student-t and bootstrap options provide heavier tails, no mathematical model captures all real-world market shocks.
          </div>
          <div className="space-y-1">
            <strong className="text-amber-100 block">• Simplified Annual Compounding:</strong>
            Simulations compound annually and do not model complex tax-loss harvesting, transaction costs, bid-ask spreads, or dynamic asset reallocation.
          </div>
          <div className="space-y-1">
            <strong className="text-amber-100 block">• Reproducibility vs Forecasting:</strong>
            Setting a random PRNG seed makes calculations 100% reproducible for auditing; it does not make the simulation an accurate prediction of the future.
          </div>
        </div>
      </div>

      {/* Method Cards Grid */}
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
          Calculation Specifications &amp; Formulas
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {METHODS.map(m => (
            <div key={m.title} className="pathwise-card p-5 space-y-2.5">
              <h4 className="text-sm font-bold text-white font-sans">{m.title}</h4>
              <div className="p-2 rounded bg-slate-950 border border-white/[0.06] text-[11px] font-mono text-sky-300 overflow-x-auto">
                {m.formula}
              </div>
              <p className="text-xs text-slate-400 leading-relaxed font-sans">
                {m.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
