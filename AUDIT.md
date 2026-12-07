# Pathwise — Phase 0 Codebase Audit & Baseline Measurements

**Audit Date:** 2026-12-07  
**Baseline Scope:** Complete repository inspection prior to Phase 1–6 engineering upgrades (zero behavioral changes applied).

---

## 1. Detected Tech Stack

| Layer | Technology & Version | Notes |
|---|---|---|
| **Framework** | Next.js `16.4.6` (App Router, Turbopack in `dev` & `build`, `output: 'standalone'`) | Configured in `next.config.mjs` with `allowedDevOrigins` and `typescript.ignoreBuildErrors: true` |
| **UI Library** | React `19.3.1` / `react-dom` `19.3.1` | Client components (`'use client'`) mounted under App Router pages |
| **Language** | TypeScript `5.7.3` | Strict mode enabled (`tsconfig.json` `"strict": true`); `npm run lint` executes `tsc --noEmit` |
| **Routing** | Next.js App Router + manual `window.history.pushState` inside `PathwiseApp` | Routes: `/`, `/monte-carlo`, `/stocks`, `/assumptions`, `/diagnostics`, `/api/prices` |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/postcss` `^4.3.3`) + custom utility/layout classes in `app/globals.css` | Includes dark/light CSS variables, `tw-animate-css`, `@base-ui/react`, `lucide-react` |
| **Chart Libraries** | Custom inline SVG (`InteractiveFanChart`, `InteractiveHistogram`, `ScenarioComparisonChart`) + `recharts` `^3.11.3` (`StockCharts`) | `StockCharts` is dynamically imported (`next/dynamic`, `ssr: false`); Monte Carlo charts are statically bundled |
| **Validation & CSV** | `zod` `^4.6.7`, `papaparse` `^5.7.1` | Synchronous `Papa.parse` on client strings and `/api/prices` CSV synthesis |
| **State Management** | Local React component state (`useState`, `useRef`, `useMemo`) inside `components/pathwise-app.tsx` | Persisted optionally via `localStorage` (`pathwise-simulator-setup`, `pathwise-saved-simulations-library`) and URL `?s=` base64 payload |
| **Worker Setup** | `workers/sim.worker.ts` exists, **currently bypassed** in `components/pathwise-app.tsx` | `PathwiseApp` calls `runSimulationEngine(...)` directly on the main thread (yielding every 5,000 paths via `setTimeout(0)`). Legacy `components/projection-app.tsx` still attempts `new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' })` which fails in Next.js App Router dev/prod static resolution without proper bundler configuration |
| **Testing** | Vitest `^5.1.2` (`vitest run`) | 4 test files, 29 unit tests |
| **Package Manager Lockfile** | `bun.lock` present; `npm` scripts defined in `package.json` | No `package-lock.json` or `pnpm-lock.yaml` |

---

## 2. Architecture Map

### 2.1 Routes (`app/`)
- `app/page.tsx` → `<PathwiseApp initialView="overview" />`
- `app/monte-carlo/page.tsx` → `<PathwiseApp initialView="simulator" />`
- `app/stocks/page.tsx` → `<PathwiseApp initialView="assets" />`
- `app/assumptions/page.tsx` → `<PathwiseApp initialView="methodology" />`
- `app/diagnostics/page.tsx` → `<PathwiseApp initialView="diagnostics" />`
- `app/api/prices/route.ts` → `GET /api/prices` (Alpha Vantage daily/adjusted proxy + 24h in-memory cache + in-flight deduplication)
- `app/layout.tsx` & `app/globals.css` → Root HTML layout (`lang="en"`, dark theme default) and global styles.

### 2.2 Components (`components/`)
**Active application shell & views:**
- `components/pathwise-app.tsx` — Root client controller holding scenarios, global settings, run state, results, theme, currency, navigation (`pushState`/`popstate`), toast notifications, and initial 25,000-path auto-run on mount.
- `components/overview-view.tsx` — Executive summary KPIs, fan chart preview, curated presets (`balanced`, `aggressive`, `retirement`), quick Power BI/Tableau CSV button.
- `components/simulator-view.tsx` — Scenario tabs (up to 5), parameter form, distribution selector (`lognormal`, `student-t`, `historical-bootstrap`), advanced withdrawals/target/seed/iterations drawer, metric cards, `InteractiveFanChart`, `InteractiveHistogram`, CSV export selector.
- `components/scenario-view.tsx` — Multi-scenario `ScenarioComparisonChart`, scenario summary cards, comparative quantitative table, Power BI export button.
- `components/asset-analysis-view.tsx` — Pre-loaded sample assets (`SPY`, `BND`), CSV drag-drop/paste/file input, Alpha Vantage ticker lookup (15s UI cooldown), metrics grid, dynamically loaded `StockCharts` (`recharts`), benchmark regression, correlation matrix, weighted portfolio constructor, "Send to Simulator" bridge.
- `components/saved-simulations-view.tsx` — `localStorage` library pre-seeded with 2 templates + JSON export.
- `components/reports-export-view.tsx` — Time-series & raw distribution CSV downloaders, JSON setup export, `window.print()` executive briefing preview, share link copy.
- `components/diagnostics-view.tsx` — 14 interactive client-side diagnostic checks verifying deterministic closed-form match, PRNG seed determinism, lognormal mean convergence, percentile monotonicity, inflation CPI identity, randomized finiteness, year-4 depletion, 100k run, cancellation, life tables, CAGR, drawdown, beta/correlation, and portfolio returns.
- `components/methodology-view.tsx` — Mathematical formula cards and limitation caveats.
- `components/settings-view.tsx` — Theme toggle, currency selector, default simulation iterations, factory reset.
- `components/interactive-fan-chart.tsx`, `components/interactive-histogram.tsx`, `components/scenario-comparison-chart.tsx` — Custom SVG charts.
- `components/stock-charts.tsx` — Recharts-based growth, drawdown, return histogram, rolling vol, rolling 1y return, monthly heatmap.

**Legacy / Unused components still present in `components/`:**
- `components/projection-app.tsx`, `components/stocks-app.tsx`, `components/diagnostics-app.tsx`, `components/ui/button.tsx` — Earlier single-page versions not mounted by any `app/` route. Note: `components/stocks-app.tsx` still calls `window.confirm` and assigns `window.location.href`, and `components/projection-app.tsx` uses `window.prompt`.

### 2.3 Core Libraries & Data (`lib/`, `src/`, `workers/`)
- `lib/projection.ts` — Zod schemas (`scenarioSchema`, `globalSettingsSchema`, `runInputSchema`, `stockProjectionImportSchema`), `mulberry32`, Box-Muller `normalPair`, `sampleLognormalGrossReturns`, `percentileSorted`, `runSimulationEngine`.
- `lib/stock-analysis.ts` — CSV parsing (`parsePriceCsv`), frequency detection (`daily`/`weekly`/`monthly`), historical statistics (`analyzePrices`: CAGR, vol, drawdown, Sharpe, Sortino, Calmar, VaR95, CVaR95, skewness, excess kurtosis, rolling windows, monthly returns), `alignAssets`, `correlation`, `benchmarkStats`, `portfolioPeriodReturns`.
- `lib/export-utils.ts` — BOM-prefixed CSV generation (`generatePowerBiTableauTimeSeriesCsv`, `generatePowerBiTableauDistributionCsv`, `generateAssetComparisonCsv`) and `<a download>` helper (`downloadCsvFile`).
- `src/data/life-tables.ts` — IRS Pub 590-B (2025) Single Life & Uniform Lifetime tables and `lifeExpectancyFactor()`.
- `workers/sim.worker.ts` — Web Worker wrapper around `runSimulationEngine` with transferable `ArrayBuffer`s (`finalNominal`, `finalReal`, `depletionYears`).

---

## 3. Data Flow

1. **Simulation Flow**:
   `PathwiseApp` inputs (`scenarios`, `settings`) → Zod validation (`runInputSchema`) → `runSimulationEngine` (currently main-thread chunked loop of 5,000 paths with `setTimeout(0)`) → `RunResult` (`nominal` & `real` percentile bands `p5, p10, p25, p50, p75, p90, p95, mean`, `finalNominal`, `finalReal`, `depletionYears`, `cpiMedian`, `totalContributedNominal`, `totalContributedReal`) → React state → UI KPIs, SVG charts, and CSV export generators.
2. **Historical Stock Flow**:
   CSV upload/paste **or** `GET /api/prices?symbol=...&outputsize=...` → `parsePriceCsv` / `priceLookupResponseSchema` → `analyzePrices` + `alignAssets` → Asset metrics, `StockCharts`, portfolio constructor → `handleSendToProjection` converts `(mean * factor * 100, vol * 100, historicalReturns)` into a `Scenario` in `PathwiseApp`.
3. **Persistence & Sharing**:
   - Browser `localStorage`: `'pathwise-simulator-setup'`, `'pathwise-saved-simulations-library'`.
   - Share link: Base64url-encoded JSON in `?s=` query parameter (not Zod-validated on decode in `PathwiseApp`!).
4. **Export Flow**:
   - `generatePowerBiTableauTimeSeriesCsv`: builds long-form yearly percentile rows (`p10..p90, mean`) with `toFixed(2)` / `toFixed(4)` formatting, `\r\n`, and `\uFEFF` BOM.
   - `generatePowerBiTableauDistributionCsv`: evenly downsamples `finalNominal`/`finalReal` up to `maxRows = 10000` rows per scenario.
   - `generateAssetComparisonCsv`: single summary table for aligned assets.
   - JSON setup download & `window.print()`.

---

## 4. Environment Variables & API Routes

- **`.env.example`**:
  - `ALPHAVANTAGE_API_KEY=` (optional server-side API key)
  - `ALPHAVANTAGE_PREMIUM=false` (selects `TIME_SERIES_DAILY_ADJUSTED` vs `TIME_SERIES_DAILY`)
- **`app/api/prices/route.ts`**:
  - Only exports `GET` and test helper `__clearPriceLookupCache`.
  - Reads `ALPHAVANTAGE_API_KEY` and `ALPHAVANTAGE_PREMIUM` solely on the server.
  - Validates ticker with `/^[A-Z0-9.^_-]{1,12}$/`.
  - Caches responses in an unbounded `Map` with 24h TTL (`CACHE_TTL_MS = 86_400_000`) and deduplicates concurrent `inFlight` fetches.
  - Does not currently implement `AbortSignal.timeout`, response body byte cap, per-IP rate limiting, or cache eviction cap.

---

## 5. Dependencies (`package.json`)

- **Runtime (`dependencies`)**: `@base-ui/react` (`^1.5.0`), `class-variance-authority` (`^0.7.1`), `clsx` (`^2.1.1`), `lucide-react` (`^1.16.0`), `next` (`16.4.6`), `papaparse` (`^5.7.1`), `react` (`^19` -> `19.3.1`), `react-dom` (`^19` -> `19.3.1`), `recharts` (`^3.11.3`), `shadcn` (`^4.11.0`, CLI tool in `dependencies`), `tailwind-merge` (`^3.3.1`), `tw-animate-css` (`^1.4.0`), `zod` (`^4.6.7`).
- **Dev (`devDependencies`)**: `@tailwindcss/postcss` (`^4.3.3`), `@types/node` (`^24`), `@types/papaparse` (`^5.5.2`), `@types/react` (`^19`), `@types/react-dom` (`^19`), `postcss` (`^8.5`), `tailwindcss` (`^4.3.3`), `typescript` (`5.7.3`), `vitest` (`^5.1.2`).

---

## 6. Baseline Measurements (Measured 2026-12-07)

### 6.1 Static Check & Unit Tests
- `npm run lint` (`tsc --noEmit`): **PASS** (0 errors).
- `npm test` (`vitest run`): **PASS** (4 files, 29/29 tests passed in `2.89s`).

### 6.2 Production Build & Client Bundle Size
- `npm run build` (`next build`): Compilation succeeded in `919ms`, **exited with code 1** during static page generation at `/_global-error` (`TypeError: Cannot read properties of null (reading 'useContext')`).
- Emitted `.next/static` assets prior to prerender failure:
  - **JS Chunks**: 12 files, **1,334,161 bytes raw (~1,302.9 KB)**, **387,122 bytes gzipped (~378.0 KB)**.
  - Largest 5 JS chunks (gzipped):
    1. `chunks/03iwtc_0j84mp.js`: `462,574 B` raw / `129,623 B` gzip (~126.6 KB)
    2. `chunks/0877wbsm_do7t.js`: `301,317 B` raw / `82,305 B` gzip (~80.4 KB)
    3. `chunks/39_j1bdzreq0m.js`: `229,288 B` raw / `71,752 B` gzip (~70.1 KB)
    4. `chunks/1egr3drbz0l3q.js`: `181,867 B` raw / `48,590 B` gzip (~47.5 KB)
    5. `chunks/0cz1d0mv5g_q7.js`: `112,594 B` raw / `39,627 B` gzip (~38.7 KB)
  - **CSS**: 1 file, `55,161 B` raw / `10,820 B` gzip (~10.6 KB).

### 6.3 Simulation Engine Benchmark
Measured in Node.js `v22.23.5` (`--expose-gc --experimental-strip-types`) running `runSimulationEngine` with 3 scenarios (2 Lognormal, 1 Student-t df=4) × 30 years (20 accumulation + 10 withdrawal, inflation mean 2.5%, vol 0.5%):

| Run Scale | Elapsed Time | Process RSS (Before → After) | Heap Used (Before → After) | ArrayBuffers (Before → After) |
|---|---|---|---|---|
| **10,000 paths × 3 × 30 yrs** | **733.12 ms** | 162.67 MB → 180.56 MB | 10.42 MB → 11.51 MB | 0.02 MB → 11.18 MB |
| **100,000 paths × 3 × 30 yrs** | **5,981.57 ms** | 171.36 MB → 213.23 MB | 11.07 MB → 11.31 MB | 0.02 MB → 39.12 MB |

*(Note: Browser-specific metrics such as main-thread long-task frames and Lighthouse scores could not be measured in this container because no Chromium/Playwright browser binary is installed.)*

---

## 7. Known Risks & Technical Debt

### 7.1 Mathematical & Engine Precision Risks (`lib/projection.ts`)
1. **`Float32Array` truncation**: `nominal`, `real`, `cpiMatrix`, `scratch`, `finalNominal`, and `finalReal` all use `Float32Array` (24-bit significand precision), causing rounding loss above ~$16.77M and failing exact double-precision invariants. `depletionYears` uses `Int16Array`.
2. **Summation drift**: Means (`nominalTotal`, `realTotal`) and `totalContributedReal` accumulate linearly without Kahan or pairwise summation.
3. **Return & PRNG bounds**:
   - Box-Muller uses `Math.max(random(), Number.EPSILON)` instead of `u1 >= 1e-12` and omits `-0` normalization.
   - Student-t clamps returns at `-0.99` instead of `-0.999999`, while Lognormal and Historical Bootstrap lack explicit `-0.999999` minimum clamping.
   - Student-t path uses a secondary `chiRandom` derived from `drawSeed ^ 0x27d4eb2f` inside the annual loop; any input change shifts or skips CRN cleanly only if draw counts match.
   - `percentileSorted` computes only 7 fixed bands (`p5..p95`) instead of a full `0..100` (101-point) grid, and omits std dev, min, max, annualized time-weighted return, max drawdown TW, sample path retention, cumulative contributions/withdrawals by year, and Monte Carlo standard errors / 95% confidence intervals.
4. **Sequential loop overhead & memory**: Allocates `3 × Float32Array(count × (horizon + 1))` per scenario inside the JS heap/ArrayBuffers (`~12 × 100k × 71` elements for 70-year runs). Converting to `Float64Array` makes memory planning & streaming column-wise/single-matrix cleanup essential for 100,000 × 70-year runs.

### 7.2 Performance & Architecture Risks
5. **Main-thread execution**: `PathwiseApp` executes `runSimulationEngine` on the UI thread (including an automatic 25k-path 3-scenario run on initial mount), causing >50ms tasks and freezing responsiveness on large runs.
6. **Production build error (`/_global-error`)**: `npm run build` currently fails during static export of `/_global-error` (`TypeError: Cannot read properties of null (reading 'useContext')`). Needs diagnosis (`global-error.tsx` or Next/React prerender config) so `npm run build` succeeds cleanly.
7. **Bundle bloat**: Top-level `shadcn` package in runtime `dependencies`; charts, export generators, and views are eagerly bundled into `PathwiseApp` (~378 KB total gzipped JS emitted).
8. **Missing Web Worker asset resolution**: `new Worker(new URL('../workers/sim.worker.ts', import.meta.url))` 404s under Next.js 16 Turbopack unless bundled cleanly via Turbopack/webpack worker configuration or built worker module.

### 7.3 Export, Security & Reliability Risks
9. **CSV Export Gaps (`lib/export-utils.ts`)**:
   - Rounds currency values to `.toFixed(2)`, breaking exact numeric round-tripping against engine outputs.
   - No formula-injection sanitization/rejection (`=`, `+`, `-`, `@`, `\t`, `\r`) on `scenario_name`.
   - Raw distribution export caps at `10,000` rows without full export, ZIP packaging, SHA-256 `manifest.json`, or `data_dictionary.csv`.
10. **URL `?s=` deserialization (`components/pathwise-app.tsx`)**: Parses JSON from `?s=` query parameter without `runInputSchema` validation (unlike `projection-app.tsx`).
11. **Input/CSV Limits & Prototype Pollution**: `parsePriceCsv` parses entire CSV text synchronously on the main thread with no file size limit (e.g., 50 MB / 1M row cap) and no prototype-pollution/key-sanitization guard on PapaParse headers.
12. **API & Security Headers (`app/api/prices/route.ts`, `next.config.mjs`)**:
    - No CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, or `Permissions-Policy` headers configured.
    - `/api/prices` lacks `AbortSignal.timeout`, response size cap, per-IP rate limiting, and bounded cache eviction.
    - `next.config.mjs` sets `typescript: { ignoreBuildErrors: true }`.
13. **Responsive & Accessibility Gaps**: Fixed `font-size: 13px` in `globals.css` (inputs `< 16px` trigger iOS Safari auto-zoom); sidebar/topbar fixed height `100vh`; buttons/tabs under 44×44px touch targets on mobile; missing `aria-live`, keyboard scrubbing, and accessible table fallbacks for charts.
