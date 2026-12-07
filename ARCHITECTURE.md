# Pathwise Architecture Overview

## 1. Tech Stack & Runtime Boundaries
- **Framework**: Next.js `16.4.6` App Router (`output: 'standalone'`) with React `19` and TypeScript `5.7.3` (`strict: true`, `ignoreBuildErrors: false`).
- **Styling & UI**: Tailwind CSS v4 (`@import "tailwindcss";` in `app/globals.css`), WCAG AA semantic dark/light CSS variables, responsive fluid typography (`clamp`), `100dvh` layout & safe-area padding, Lucide icons, and accessible mobile navigation drawer (`<768px`).
- **Routes (`app/`)**:
  - `/` (`app/page.tsx`) → Overview dashboard
  - `/monte-carlo` (`app/monte-carlo/page.tsx`) → Simulation workbench
  - `/stocks` (`app/stocks/page.tsx`) → Historical Asset & ETF analytics
  - `/assumptions` (`app/assumptions/page.tsx`) → Mathematical methodology & caveats
  - `/diagnostics` (`app/diagnostics/page.tsx`) → 17 engine invariants + Convergence Study + Sensitivity Tornado
  - `GET /api/prices` (`app/api/prices/route.ts`) → Alpha Vantage daily/adjusted proxy
  - `POST /api/ai/analyze` (`app/api/ai/analyze/route.ts`) → Server-side `@google/genai` quantitative commentary

## 2. Numerical Engine (`lib/projection.ts`) & Web Workers (`workers/`)
- **Precision**: All financial values, path outcomes, percentile arrays (`p5..p95`), 101-point percentile grids, CIs, MC SEs, TWR, and drawdowns use IEEE-754 `Float64Array` / `Float64`; integer flags and depletion years use `Int32Array`.
- **RNG & Accumulation**: `xoshiro128**` PRNG with splitmix32 seeding, Box-Muller transform with `u1 >= 1e-12`, Common Random Numbers (CRN) across scenarios, `-99.9999%` return floor, and Neumaier compensated Kahan summation.
- **Worker Isolation**:
  - Simulation Worker (`workers/sim.worker.ts` + `lib/sim-client.ts`): Executes Monte Carlo paths off the main thread with zero-copy `Transferable` buffers and cancellation (`AbortError`).
  - CSV Worker (`workers/csv.worker.ts` + `lib/csv-client.ts`): Parses historical price CSVs off the main thread (`50 MB` & `1,000,000` row hard bounds).
  - Export Worker (`workers/export.worker.ts` + `lib/export-client.ts`): Streams multi-table Power BI/Tableau ZIP bundles (`fflate` ~1 MB chunks) with SHA-256 checksums (`manifest.json`).

## 3. Data Visualization & Code Splitting
- **Lazy Workspace Loading (`components/pathwise-app.tsx`)**: All 9 workspace views load via `next/dynamic`, reducing `/` initial client JS from **378.0 KB gzip** (12 chunks) down to **215.8 KB gzip** (9 chunks).
- **Interactive 2D SVG Charts**: `InteractiveFanChart` (brush zoom, click-to-pin, keyboard scrubbing, series isolation, collapsible data table), `InteractiveHistogram`, and `ScenarioComparisonChart`.
- **Interactive 3D Explorer (`components/three-viewer.tsx`)**: Dynamically imported (`ssr: false`) on demand so `three` is completely excluded from initial JS. Supports Quantile Surface, Scenario Ribbons, and Path Forest modes, Log Z toggle, camera presets, raycast HUD, PNG export, WebGL2 capability guard, FPS-adaptive quality degradation, context recovery, and accessible summary table fallback.

## 4. Security Architecture (`SECURITY.md`)
- Server-only secrets (`ALPHAVANTAGE_API_KEY`, `GEMINI_API_KEY`) documented cleanly in `.env.example`.
- Hardened CSP & security headers (`next.config.mjs`), bounded JSON imports (`parseSafeJson` stripping `__proto__`/`constructor`/`prototype` up to 1 MB / depth 24), formula-injection neutralization across all CSV exports, and per-IP rate limiting + strict Zod schemas on both API routes.
