# Pathwise Verification & Benchmark Report

**Verification Date:** 2026-12-07  
**Node Runtime:** v22.23.5 (Container Linux environment; no Chromium/Playwright binary installed locally)

---

## 1. Automated Verification Summary

| Suite | Command | Result | Scope & Notes |
|---|---|---|---|
| **TypeScript Strict Check** | `npm run lint` (`tsc --noEmit`) | **PASS (0 errors)** | Covers entire `app/`, `components/`, `lib/`, `workers/`, `tests/` |
| **Secret Scan** | `npm run scan:secrets` | **PASS (Clean)** | Scans all `.ts/.tsx/.js/.mjs` files for hardcoded API keys or private key blocks |
| **Unit, Property & Security Tests** | `npm test` (`vitest run`) | **PASS (7 files, 44/44 passed)** | Includes Phase 1 T1–T12 + `fast-check` differential fuzzing, BI ZIP + SHA-256 + formula guard, Stock/Life-table math, `/api/prices`, `/api/ai/analyze`, prototype pollution & SSRF security |
| **Stress & Capacity Benchmarks** | `npm run test:stress` | **PASS (4/4 passed)** | Real measured timings & memory below |
| **Production Build** | `npm run build` | **PASS (exit 0)** | Full `NODE_ENV=production next build` with TypeScript verification enabled |
| **Playwright E2E (`desktop-1440`, `tablet-768`, `mobile-375`)** | `npm run test:e2e` | **NOT RUN HERE** | Spec (`tests/e2e/pathwise.spec.ts`) & `playwright.config.ts` written cleanly; container lacks Chromium binary |
| **Lighthouse Audit** | `npm run lighthouse` | **NOT RUN HERE** | `lighthouserc.json` written cleanly across all 5 routes; requires local Chrome/Chromium |

---

## 2. Measured Performance & Memory Benchmarks

### Initial Client Bundle Size (`/`)
- **Phase 0 Baseline**: `1,302.9 KB` raw / **378.0 KB gzipped** (12 chunks)
- **Phase 4–6 Current Build**: `706.2 KB` raw / **215.8 KB gzipped** (9 chunks; **`three` excluded from initial bundle**)

### Simulation Engine & Pipeline Benchmarks (Real Measured Runs)
| Workload | Phase 0 Baseline | Phase 6 Current (Full Float64 + 101-Grid + CI + TWR) | Notes |
|---|---|---|---|
| `10k paths × 3 scenarios × 30y` | `733 ms` (Float32, 7 quantiles) | **`1,626.7 ms`** | Includes 101-point percentile grids at every year, order-stat 95% CI, TWR, max drawdown, Kahan summation |
| `100k paths × 3 scenarios × 30y` | `5,982 ms` | **`12,603.4 ms`** | Executed non-blocking via Web Worker (`workers/sim.worker.ts`) in UI |
| `100k paths × 5 scenarios × 70y` (Max Capacity) | — | **`48,311 ms`** sim + **`5,910 ms`** BI ZIP (`32.34 MB`, `500,000` outcome rows) | Peak RSS `609.6 MB` (Δ `+256.8 MB`) |
| 20 Consecutive `10k × 30y` Runs | — | **RSS Δ = `-33.7 MB`** (last 5 avg minus first 5 avg) | Confirms zero memory accumulation across repeated runs |
| `100,000`-row Historical Price CSV Parse | — | **`829.6 ms`** | Executed off main thread in `workers/csv.worker.ts` (capped at 50 MB / 1M rows) |

---

## 3. Running Browser Suites Locally
```bash
npm run build && npm run start
npx playwright install chromium
npm run test:e2e
npm run lighthouse
```
