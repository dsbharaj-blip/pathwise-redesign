# Pathwise Mathematical Specification (`MATH_SPEC.md`)

**Version:** 2.0 (Phase 1 Float64 Engine)  
**Scope:** Exact mathematical equations, numeric precision rules, random number generation, time-step order, distribution models, and uncertainty estimators implemented in `lib/projection.ts`.

---

## 1. Numeric Precision & Boundary Rules

1. **64-bit IEEE-754 Floating Point (`Float64`)**: All balances, returns, CPI indices, percentiles, moments, standard errors, and cumulative cashflows are computed and stored as IEEE-754 double-precision numbers (`Float64Array` and JS `number`). `Float32` is never used for results or intermediate calculations, avoiding 24-bit mantissa truncation above $2^{24} \approx \$16.78\text{M}$.
2. **Integer Arrays**: Only integer flags and years use `Int32Array` (`depletionYears`, `pathIndices`) or `Uint8Array` (binary flags).
3. **Compensated Summation**: Cross-path averages, variances, and cashflow totals accumulate using Neumaier's improved Kahan–Babuška summation:
   $$t = s + y,\quad c \mathrel{+}= \begin{cases}(s - t) + y & |s| \ge |y|\\ (y - t) + s & |s| < |y|\end{cases},\quad \text{sum} = s + c$$
4. **Division & Boundary Guards**:
   - Every division routes through `safeDivide(a, b, fallback)` returning `fallback` when $b = 0$ or non-finite.
   - Annual simple returns are clamped at $R_t \ge -0.999999$ ($-99.9999\%$) so gross compounding $(1 + R_t) \ge 10^{-6} > 0$.
   - Negative zero (`-0`) is normalized to `+0`, and any `NaN` or `±Infinity` is rejected at the engine boundary via `assertFinite`.

---

## 2. PRNG, Box–Muller, and Common Random Numbers (CRN)

1. **PRNG (`xoshiro128**`)**: Each `(seed, pathIndex, year, streamSalt)` tuple derives a deterministic 32-bit sub-seed via integer mixing (`hashStepSeed`), which expands through 4 steps of `SplitMix32` into a non-zero 128-bit state for `xoshiro128**`, producing uniform draws $U \in [0, 1)$.
2. **Box–Muller Normal Deviates**:
   $$u_1 = \max(10^{-12},\, U_1),\quad u_2 = U_2$$
   $$Z_1 = \sqrt{-2 \ln u_1}\cos(2\pi u_2),\quad Z_2 = \sqrt{-2 \ln u_1}\sin(2\pi u_2)$$
3. **Common Random Numbers (CRN)**: Shock streams for `zInflation` (`salt = 0x9e3779b1`) and `zReturn` (`salt = 0x85ebca6b`) depend strictly on `(settings.seed, pathIndex, year)` and **not** on scenario index or scenario parameters. Therefore, all scenarios in a multi-scenario run experience the exact same market and inflation shock sequence on corresponding `(path, year)` steps.

---

## 3. Annual Simulation Model

Let $T = Y_{\text{acc}} + Y_{\text{wd}}$ ($1 \le T \le 70$). At $t = 0$:
$$B_0 = \text{startingBalance},\quad \text{CPI}_0 = 1,\quad \text{TWR}_0 = 1,\quad \text{Peak}_0 = 1,\quad \text{MaxDD}_0 = 0$$

For each path $i \in \{0, \dots, N-1\}$ and each annual step $t = 1, \dots, T$:

### Step (a) — Inflation & Price Index
$$\pi_t = \begin{cases} \mu_{\pi} & \sigma_{\pi} = 0 \\ \max(-0.02,\, \mu_{\pi} + \sigma_{\pi} Z_{\pi,t}) & \sigma_{\pi} > 0 \end{cases}$$
$$\text{CPI}_t = \text{CPI}_{t-1} \cdot (1 + \pi_t)$$
where $\mu_{\pi} = \text{inflationMeanPct} / 100$ and $\sigma_{\pi} = \text{inflationVolPct} / 100$.

### Step (b) — Start-of-Year Withdrawal (Decumulation Phase)
If $t > Y_{\text{acc}}$:
$$W_t^{\text{sched}} = W_{\text{today}} \cdot \text{CPI}_{t-1}$$
If $W_t^{\text{sched}} > 0$:
- If $B_{t-1} \le W_t^{\text{sched}}$: actual withdrawal $W_t = B_{t-1}$, $B_{\text{post-wd}} = 0$, and if not previously depleted, record $\text{depletionYear}_i = t$.
- Else: $W_t = W_t^{\text{sched}}$, $B_{\text{post-wd}} = B_{t-1} - W_t$.

Cumulative withdrawals update as:
$$W_{\text{nom},t}^{\text{cum}} = W_{\text{nom},t-1}^{\text{cum}} + W_t,\qquad W_{\text{real},t}^{\text{cum}} = W_{\text{real},t-1}^{\text{cum}} + \frac{W_t}{\text{CPI}_{t-1}}$$

### Step (c) — Net Annual Return $R_t$
Let $\bar{r}_{\text{net}} = (\text{expectedReturnPct} - \text{annualFeePct}) / 100$ and $\sigma = \text{volatilityPct} / 100$.

1. **Lognormal** (matches arithmetic mean $\bar{r}_{\text{net}}$ and standard deviation $\sigma$ when $\sigma > 0$):
   $$\sigma_{\ln}^2 = \ln\!\left(1 + \left(\frac{\sigma}{1 + \bar{r}_{\text{net}}}\right)^2\right),\quad \mu_{\ln} = \ln(1 + \bar{r}_{\text{net}}) - \frac{\sigma_{\ln}^2}{2}$$
   $$R_t = \max\!\left(-0.999999,\, \exp(\mu_{\ln} + \sigma_{\ln} Z_{r,t}) - 1\right)$$
2. **Student-$t$** ($\nu \in \{3, \dots, 10\}$ degrees of freedom, standardized to unit variance):
   $$Q_t = \sum_{k=1}^{\nu} Z_{k,t}^2,\quad t_{\nu} = \frac{Z_{r,t}}{\sqrt{Q_t / \nu}},\quad \tilde{t}_{\nu} = \frac{t_{\nu}}{\sqrt{\nu / (\nu - 2)}}$$
   $$R_t = \max\!\left(-0.999999,\, \bar{r}_{\text{net}} + \sigma \tilde{t}_{\nu}\right)$$
3. **Historical Bootstrap** (periodic simple returns $\{r_m\}$ with annualization factor $K \in [1, 366]$):
   $$R_t = \max\!\left(-0.999999,\, \left(\prod_{j=1}^{K} (1 + r_{m(j)})\right) - 1 - \frac{\text{annualFeePct}}{100}\right)$$

### Step (d) — Investment Compounding & Time-Weighted Risk Metrics
$$B_{\text{comp}} = \max(0,\, B_{\text{post-wd}} \cdot (1 + R_t))$$
Time-weighted growth index ignores external cashflows:
$$\text{TWR}_t = \text{TWR}_{t-1} \cdot (1 + R_t),\quad \text{Peak}_t = \max(\text{Peak}_{t-1},\, \text{TWR}_t),\quad \text{MaxDD}_t = \min\!\left(\text{MaxDD}_{t-1},\, \frac{\text{TWR}_t}{\text{Peak}_t} - 1\right)$$
At $t = T$:
$$\text{Annualized TWR}_i = \begin{cases} \text{TWR}_T^{1/T} - 1 & \text{TWR}_T > 0 \\ -1 & \text{otherwise} \end{cases}$$

### Step (e) — End-of-Year Contribution (Accumulation Phase)
If $t \le Y_{\text{acc}}$:
$$C_t = C_0 \cdot (1 + g_{\text{contrib}})^{t-1},\qquad B_t = B_{\text{comp}} + C_t$$
$$C_{\text{nom},t}^{\text{cum}} = C_{\text{nom},t-1}^{\text{cum}} + C_t,\qquad C_{\text{real},t}^{\text{cum}} = C_{\text{real},t-1}^{\text{cum}} + \frac{C_t}{\text{CPI}_t}$$

### Step (f) — Real Purchasing-Power Conversion
$$\text{RealBalance}_t = \frac{B_t}{\text{CPI}_t}$$

---

## 4. Cross-Path Estimators & Uncertainty Bounds

For any year $t \in \{0, \dots, T\}$ across $N$ sorted observations $x_{(0)} \le \dots \le x_{(N-1)}$:

1. **101-Point Percentile Grid ($p \in \{0, 1, \dots, 100\}$)**:
   $$\text{pos} = (N - 1)\frac{p}{100},\quad \ell = \lfloor \text{pos} \rfloor,\quad u = \lceil \text{pos} \rceil,\quad \hat{Q}_p = x_{(\ell)} + (x_{(u)} - x_{(\ell)})(\text{pos} - \ell)$$
   where $p=0$ equals $\min$ and $p=100$ equals $\max$.
2. **Sample Mean & Monte Carlo Standard Error**:
   $$\hat{\mu} = \frac{1}{N}\sum_{i=0}^{N-1} x_i,\quad s = \sqrt{\frac{1}{N-1}\sum_{i=0}^{N-1}(x_i - \hat{\mu})^2},\quad \text{SE}(\hat{\mu}) = \frac{s}{\sqrt{N}},\quad \text{CI}_{95\%}(\mu) = \hat{\mu} \pm z_{0.975}\,\text{SE}(\hat{\mu})$$
3. **Distribution-Free Order-Statistic 95% Confidence Interval for Quantile $q \in (0, 1)$**:
   $$\sigma_{\text{rank}} = \sqrt{N q(1-q)},\quad k_{\text{low}} = \max\!\left(0,\, \lfloor (N-1)q - z_{0.975}\sigma_{\text{rank}} \rfloor\right),\quad k_{\text{high}} = \min\!\left(N-1,\, \lceil (N-1)q + z_{0.975}\sigma_{\text{rank}} \rceil\right)$$
   $$\text{CI}_{95\%}(Q_q) = \left[x_{(k_{\text{low}})},\, x_{(k_{\text{high}})}\right],\qquad \text{SE}(Q_q) \approx \frac{x_{(k_{\text{high}})} - x_{(k_{\text{low}})}}{2 z_{0.975}}$$
4. **Probability Metrics & Binomial Standard Error**:
   - **Depletion Probability**: $\hat{p}_{\text{dep}} = \frac{1}{N}\sum \mathbf{1}(\text{depletionYear}_i > 0)$
   - **Target Achievement Probability**: $\hat{p}_{\text{target}} = \frac{1}{N}\sum \mathbf{1}(\text{final}_i \ge \text{targetToday})$
   - **Real Principal Loss Probability**: $\hat{p}_{<\text{real}} = \frac{1}{N}\sum \mathbf{1}(\text{finalReal}_i < C_{\text{real},T,i}^{\text{cum}})$
   - **Standard Error**: $\text{SE}(\hat{p}) = \sqrt{\hat{p}(1 - \hat{p}) / N}$
