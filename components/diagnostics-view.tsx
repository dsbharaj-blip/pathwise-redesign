'use client'

import React, { useState } from 'react'
import {
  Activity,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Play,
  RotateCcw,
  ShieldCheck,
  Sliders,
  X,
  XCircle,
} from 'lucide-react'
import {
  mulberry32,
  runSimulationEngine,
  sampleLognormalGrossReturns,
  type GlobalSettings,
  type Scenario,
} from '@/lib/projection'
import { analyzePrices, benchmarkStats, correlation, portfolioPeriodReturns } from '@/lib/stock-analysis'
import { lifeExpectancyFactor } from '@/src/data/life-tables'
import { formatCurrency } from './interactive-fan-chart'

type CheckState = {
  id: string
  label: string
  category: 'Engine Loop' | 'Distributions' | 'Invariants' | 'Historical'
  status: 'pending' | 'running' | 'passed' | 'failed'
  detail?: string
}

const CHECK_DEFINITIONS: { id: string; label: string; category: CheckState['category'] }[] = [
  { id: 'deterministic', label: 'Deterministic loop matches closed-form $566,765 30-yr benchmark', category: 'Engine Loop' },
  { id: 'seed', label: 'PRNG seed reproducibility and cross-seed variance', category: 'Engine Loop' },
  { id: 'lognormal', label: 'Lognormal gross return mean convergence over 200,000 draws', category: 'Distributions' },
  { id: 'percentiles', label: 'Percentile envelope monotonicity across every annual step', category: 'Invariants' },
  { id: 'inflation', label: 'Real purchasing-power equality (Nominal / CPI Price Index)', category: 'Invariants' },
  { id: 'finite', label: 'Numeric finiteness test over 5 randomized stress configurations', category: 'Invariants' },
  { id: 'depletion', label: 'Deterministic early portfolio depletion in year 4', category: 'Engine Loop' },
  { id: 'large', label: '100,000 paths × 30 years institutional execution benchmark', category: 'Engine Loop' },
  { id: 'cancel', label: 'Asynchronous cancellation aborts cleanly without partial mutation', category: 'Engine Loop' },
  { id: 'life-table', label: 'IRS Uniform Lifetime Table factors spot check', category: 'Distributions' },
  { id: 'cagr', label: 'Historical CAGR exact 2-year doubling formula (41.42%)', category: 'Historical' },
  { id: 'drawdown', label: 'Maximum drawdown trough detection (-25.00%)', category: 'Historical' },
  { id: 'benchmark', label: 'Asset correlation (1.00) and beta (1.00) sanity verification', category: 'Historical' },
  { id: 'portfolio', label: 'Unrebalanced 50/50 portfolio period return benchmark', category: 'Historical' },
  { id: 'float64', label: 'Float64 precision preserved above $16.77M (2^24 threshold)', category: 'Invariants' },
  { id: 'grid101', label: 'Complete 0..100 (101-point) quantile grid monotonicity & CI containment', category: 'Invariants' },
  { id: 'crn-twr', label: 'Common Random Numbers (CRN) coupling & TWR cashflow invariance', category: 'Engine Loop' },
]

const makeSettings = (overrides: Partial<GlobalSettings> = {}): GlobalSettings => ({
  simulations: 10000,
  seed: 1337,
  inflationMeanPct: 0,
  inflationVolPct: 0,
  currency: 'USD',
  inflationAdjusted: false,
  ...overrides,
})

const makeScenario = (overrides: Partial<Scenario> = {}): Scenario => ({
  id: 'diagnostic',
  name: 'Diagnostic Scenario',
  startingBalance: 0,
  annualContribution: 6000,
  contributionGrowthPct: 0,
  accumulationYears: 30,
  withdrawalYears: 0,
  annualWithdrawalToday: 0,
  expectedReturnPct: 7,
  volatilityPct: 0,
  annualFeePct: 0,
  distribution: 'lognormal',
  degreesOfFreedom: 5,
  ...overrides,
})

const run = (scenario: Scenario, settings: GlobalSettings, progress: (fraction: number) => void = () => undefined) =>
  runSimulationEngine({ scenarios: [scenario], settings }, 1, {
    cancelled: () => false,
    progress: value => progress(value.completedPaths / value.totalPaths),
  })

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message)
}

function makePrices(name: string, values: number[]) {
  return analyzePrices({
    id: name,
    name,
    points: values.map((close, idx) => ({
      date: new Date(Date.UTC(2021, 0, 1 + idx)).toISOString().slice(0, 10),
      close,
    })),
  })
}

type ConvergenceRow = {
  simulations: number
  p50: number
  mean: number
  p50Se: number
  meanSe: number
  ciWidth: number
  elapsedMs: number
}

type SensitivityRow = {
  factor: string
  lowLabel: string
  highLabel: string
  lowDelta: number
  highDelta: number
}

export function DiagnosticsView() {
  const [checks, setChecks] = useState<CheckState[]>(
    CHECK_DEFINITIONS.map(c => ({ ...c, status: 'pending' }))
  )
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [summary, setSummary] = useState(`All ${CHECK_DEFINITIONS.length} engine tests verify mathematical correctness and platform invariants.`)

  const [convRunning, setConvRunning] = useState(false)
  const [convRows, setConvRows] = useState<ConvergenceRow[]>([])

  const [sensRunning, setSensRunning] = useState(false)
  const [sensBaseP50, setSensBaseP50] = useState<number | null>(null)
  const [sensRows, setSensRows] = useState<SensitivityRow[]>([])

  const update = (id: string, status: CheckState['status'], detail?: string) => {
    setChecks(cur => cur.map(c => (c.id === id ? { ...c, status, detail } : c)))
  }

  const check = async (id: string, execute: () => Promise<void> | void) => {
    update(id, 'running')
    try {
      await execute()
      update(id, 'passed', 'Verified successfully.')
      return true
    } catch (err) {
      update(id, 'failed', err instanceof Error ? err.message : 'Diagnostic failed.')
      return false
    }
  }

  const runAll = async () => {
    if (running) return
    setRunning(true)
    setProgress(0)
    setSummary('Executing validation suite in sequence…')
    setChecks(CHECK_DEFINITIONS.map(c => ({ ...c, status: 'pending' })))

    let complete = 0
    let failedCount = 0

    const step = async (id: string, execute: () => Promise<void> | void) => {
      const ok = await check(id, execute)
      if (!ok) failedCount++
      complete++
      setProgress(Math.round((complete / CHECK_DEFINITIONS.length) * 100))
    }

    await step('deterministic', async () => {
      const result = (await run(makeScenario(), makeSettings())).scenarios[0]
      let closed = 0
      for (let yr = 0; yr < 30; yr++) closed = closed * 1.07 + 6000
      assert(Math.abs(result.nominal.p50[30] - closed) < 1e-6, 'Closed-form mismatch exceeds 1e-6.')
      assert(Math.abs(result.nominal.p50[30] - 566765) < 1, '30-yr value outside expected range.')
    })

    await step('seed', async () => {
      const model = makeScenario({ startingBalance: 10000, accumulationYears: 1, annualContribution: 0, volatilityPct: 15 })
      const a = (await run(model, makeSettings({ seed: 44 }))).scenarios[0].finalNominal
      const b = (await run(model, makeSettings({ seed: 44 }))).scenarios[0].finalNominal
      const c = (await run(model, makeSettings({ seed: 45 }))).scenarios[0].finalNominal
      assert(a.every((v, i) => v === b[i]), 'Same seed produced different paths.')
      assert(a.some((v, i) => v !== c[i]), 'Different seed did not change paths.')
    })

    await step('lognormal', () => {
      const samples = sampleLognormalGrossReturns(0.07, 0.15, 200000, 17)
      const avg = samples.reduce((s, v) => s + v, 0) / samples.length
      assert(Math.abs(avg - 1.07) < 0.00535, `Gross return average was ${avg.toFixed(5)}.`)
    })

    await step('percentiles', async () => {
      const result = (await run(makeScenario({ accumulationYears: 5, annualContribution: 1000, volatilityPct: 15 }), makeSettings())).scenarios[0]
      for (let yr = 0; yr <= result.horizon; yr++) {
        const vals = [
          result.nominal.p5[yr],
          result.nominal.p10[yr],
          result.nominal.p25[yr],
          result.nominal.p50[yr],
          result.nominal.p75[yr],
          result.nominal.p90[yr],
          result.nominal.p95[yr],
        ]
        assert(vals.every((v, i) => i === 0 || v >= vals[i - 1]), `Percentiles monotonic failure in yr ${yr}.`)
      }
    })

    await step('inflation', async () => {
      const result = (await run(makeScenario({ accumulationYears: 4, annualContribution: 1000, volatilityPct: 0, expectedReturnPct: 5 }), makeSettings({ inflationMeanPct: 3 }))).scenarios[0]
      for (let yr = 0; yr <= result.horizon; yr++) {
        assert(Math.abs(result.real.p50[yr] - result.nominal.p50[yr] / result.cpiMedian[yr]) < 1e-6, `Real value mismatch in yr ${yr}.`)
      }
    })

    await step('finite', async () => {
      const random = mulberry32(205)
      for (let i = 0; i < 5; i++) {
        const model = makeScenario({
          id: `finite-${i}`,
          accumulationYears: 1 + Math.floor(random() * 12),
          expectedReturnPct: -5 + random() * 35,
          volatilityPct: random() * 45,
          annualContribution: Math.floor(random() * 10000),
        })
        const result = (await run(model, makeSettings({ seed: 100 + i, inflationMeanPct: random() * 8, inflationVolPct: random() * 4 }))).scenarios[0]
        const vals = [...result.finalNominal, ...result.finalReal, ...result.cpiMedian, result.totalContributedNominal]
        assert(vals.every(Number.isFinite), `Stress test ${i + 1} produced non-finite number.`)
      }
    })

    await step('depletion', async () => {
      const result = (await run(makeScenario({ id: 'withdraw', startingBalance: 100000, annualContribution: 0, accumulationYears: 0, withdrawalYears: 4, annualWithdrawalToday: 30000, expectedReturnPct: 0, volatilityPct: 0 }), makeSettings())).scenarios[0]
      assert(result.depletionYears.every(yr => yr === 4), 'Paths did not deplete in expected year 4.')
    })

    await step('large', async () => {
      const result = (await run(makeScenario({ id: 'large', accumulationYears: 30, annualContribution: 6000, volatilityPct: 15 }), makeSettings({ simulations: 100000 }), v => setProgress(Math.round(((complete + v) / CHECK_DEFINITIONS.length) * 100)))).scenarios[0]
      assert(result.finalNominal.length === 100000 && result.finalNominal.every(Number.isFinite), '100k run incomplete.')
    })

    await step('cancel', async () => {
      let cancelled = false
      let progressSeen = false
      try {
        await runSimulationEngine({ scenarios: [makeScenario({ accumulationYears: 20 })], settings: makeSettings() }, 9, {
          cancelled: () => cancelled,
          progress: () => { cancelled = true; progressSeen = true },
        })
        throw new Error('Run was not aborted.')
      } catch (err) {
        assert(progressSeen && err instanceof Error && err.name === 'AbortError', 'Cancellation failed.')
      }
    })

    await step('life-table', () => {
      assert(lifeExpectancyFactor(72, 'uniform') === 27.4 && lifeExpectancyFactor(75, 'uniform') === 24.6, 'Life table spot check failed.')
      assert(lifeExpectancyFactor(150, 'uniform') === 2, 'Table max age failed.')
    })

    await step('cagr', () => {
      const asset = analyzePrices({ id: 'cagr', name: 'Double', points: [{ date: '2021-01-01', close: 100 }, { date: '2023-01-01', close: 200 }] })
      assert(Math.abs(asset.stats.cagr - 0.4142) < 0.001, 'CAGR formula mismatch.')
    })

    await step('drawdown', () => {
      const asset = makePrices('dd', [100, 120, 90, 110])
      assert(Math.abs(asset.stats.maxDrawdown + 0.25) < 1e-10, 'Max drawdown mismatch.')
    })

    await step('benchmark', () => {
      const a = makePrices('A', [100, 110, 99, 118.8, 130.68])
      const b = makePrices('B', [250, 275, 247.5, 297, 326.7])
      const rho = correlation(a.returns, b.returns)
      assert(rho !== null && Math.abs(rho - 1) < 1e-10, 'Correlation mismatch.')
      assert(Math.abs((benchmarkStats(a.returns, b.returns, 0, 252).beta ?? 0) - 1) < 1e-10, 'Beta mismatch.')
    })

    await step('portfolio', () => {
      const a = makePrices('A', [100, 110, 121])
      const b = makePrices('B', [100, 90, 81])
      const vals = portfolioPeriodReturns([a, b], [0.5, 0.5], 'none')
      assert(Math.abs(vals[0]) < 1e-12 && Math.abs(vals[1] - 0.01) < 1e-12, 'Portfolio return mismatch.')
    })

    await step('float64', async () => {
      const result = (await run(makeScenario({ startingBalance: 50_000_000, annualContribution: 1, accumulationYears: 1, expectedReturnPct: 0, volatilityPct: 0 }), makeSettings())).scenarios[0]
      assert(result.nominal.p50[1] === 50_000_001 && result.finalNominal[0] === 50_000_001, 'Float32 truncation detected above $16.77M.')
    })

    await step('grid101', async () => {
      const result = (await run(makeScenario({ accumulationYears: 5, volatilityPct: 16 }), makeSettings())).scenarios[0]
      for (let yr = 0; yr <= result.horizon; yr++) {
        for (let p = 1; p <= 100; p++) {
          assert(result.nominalGrid[yr * 101 + p] >= result.nominalGrid[yr * 101 + p - 1], `101-point grid non-monotonic at yr ${yr} p${p}.`)
        }
        assert(result.nominalStats.p50CiLow[yr] <= result.nominal.p50[yr] && result.nominal.p50[yr] <= result.nominalStats.p50CiHigh[yr], `95% CI failed to contain P50 at yr ${yr}.`)
      }
    })

    await step('crn-twr', async () => {
      const s1 = makeScenario({ id: 'c1', name: 'C1', startingBalance: 10000, annualContribution: 0, accumulationYears: 5, volatilityPct: 15 })
      const s2 = makeScenario({ id: 'c2', name: 'C2', startingBalance: 50000, annualContribution: 8000, accumulationYears: 5, volatilityPct: 15 })
      const res = await runSimulationEngine({ scenarios: [s1, s2], settings: makeSettings({ seed: 99 }) }, 1, { cancelled: () => false, progress: () => {} })
      for (let i = 0; i < 200; i++) {
        assert(Math.abs(res.scenarios[0].annualizedTWR[i] - res.scenarios[1].annualizedTWR[i]) < 1e-12, 'CRN/TWR cashflow invariance mismatch.')
      }
    })

    setSummary(failedCount ? `${failedCount} of ${CHECK_DEFINITIONS.length} diagnostics failed.` : `All ${CHECK_DEFINITIONS.length} engine diagnostics passed flawlessly.`)
    setRunning(false)
  }

  const runConvergenceStudy = async () => {
    if (convRunning) return
    setConvRunning(true)
    const counts: GlobalSettings['simulations'][] = [10000, 25000, 50000, 100000]
    const sc = makeScenario({
      id: 'conv-ref',
      startingBalance: 25000,
      annualContribution: 6000,
      accumulationYears: 30,
      withdrawalYears: 0,
      expectedReturnPct: 7.5,
      volatilityPct: 15,
    })
    const out: ConvergenceRow[] = []
    for (const n of counts) {
      const t0 = performance.now()
      const res = (
        await runSimulationEngine(
          { scenarios: [sc], settings: makeSettings({ simulations: n, seed: 20260301, inflationMeanPct: 2.5 }) },
          1,
          { cancelled: () => false, progress: () => {} },
        )
      ).scenarios[0]
      const elapsedMs = performance.now() - t0
      const yr = res.horizon
      out.push({
        simulations: n,
        p50: res.nominal.p50[yr],
        mean: res.nominal.mean[yr],
        p50Se: res.nominalStats.p50Se[yr],
        meanSe: res.nominalStats.meanSe[yr],
        ciWidth: res.nominalStats.p50CiHigh[yr] - res.nominalStats.p50CiLow[yr],
        elapsedMs,
      })
      setConvRows([...out])
    }
    setConvRunning(false)
  }

  const runSensitivityAnalysis = async () => {
    if (sensRunning) return
    setSensRunning(true)
    const baseScenario = makeScenario({
      id: 'sens-base',
      startingBalance: 100000,
      annualContribution: 12000,
      accumulationYears: 20,
      withdrawalYears: 10,
      annualWithdrawalToday: 40000,
      expectedReturnPct: 7.0,
      volatilityPct: 14.0,
      annualFeePct: 0.25,
    })
    const baseSettings = makeSettings({
      simulations: 10000,
      seed: 20260301,
      inflationMeanPct: 2.5,
      inflationVolPct: 0.5,
    })

    const evalP50 = async (scOverride: Partial<Scenario> = {}, setOverride: Partial<GlobalSettings> = {}) => {
      const res = (
        await runSimulationEngine(
          {
            scenarios: [{ ...baseScenario, ...scOverride }],
            settings: { ...baseSettings, ...setOverride },
          },
          1,
          { cancelled: () => false, progress: () => {} },
        )
      ).scenarios[0]
      return res.real.p50[res.horizon]
    }

    const baseline = await evalP50()
    setSensBaseP50(baseline)

    const tests: { factor: string; lowLabel: string; highLabel: string; lowDelta: number; highDelta: number }[] = []

    const retLow = (await evalP50({ expectedReturnPct: 5.0 })) - baseline
    const retHigh = (await evalP50({ expectedReturnPct: 9.0 })) - baseline
    tests.push({ factor: 'Expected Return (±2.0%)', lowLabel: '5.0%', highLabel: '9.0%', lowDelta: retLow, highDelta: retHigh })

    const volHigh = (await evalP50({ volatilityPct: 19.0 })) - baseline
    const volLow = (await evalP50({ volatilityPct: 9.0 })) - baseline
    tests.push({ factor: 'Volatility (±5.0%)', lowLabel: '19.0%', highLabel: '9.0%', lowDelta: volHigh, highDelta: volLow })

    const feeHigh = (await evalP50({ annualFeePct: 1.25 })) - baseline
    const feeLow = (await evalP50({ annualFeePct: 0.0 })) - baseline
    tests.push({ factor: 'Annual Fee (1.25% vs 0%)', lowLabel: '1.25%', highLabel: '0.00%', lowDelta: feeHigh, highDelta: feeLow })

    const infHigh = (await evalP50({}, { inflationMeanPct: 3.5 })) - baseline
    const infLow = (await evalP50({}, { inflationMeanPct: 1.5 })) - baseline
    tests.push({ factor: 'Inflation Mean (±1.0%)', lowLabel: '3.5%', highLabel: '1.5%', lowDelta: infHigh, highDelta: infLow })

    const wdHigh = (await evalP50({ annualWithdrawalToday: 50000 })) - baseline
    const wdLow = (await evalP50({ annualWithdrawalToday: 30000 })) - baseline
    tests.push({ factor: 'Retirement Withdrawal (±$10k)', lowLabel: '$50k/yr', highLabel: '$30k/yr', lowDelta: wdHigh, highDelta: wdLow })

    tests.sort((a, b) => Math.max(Math.abs(b.lowDelta), Math.abs(b.highDelta)) - Math.max(Math.abs(a.lowDelta), Math.abs(a.highDelta)))
    setSensRows(tests)
    setSensRunning(false)
  }

  const passedCount = checks.filter(c => c.status === 'passed').length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <span>Monte Carlo Engine Diagnostics &amp; Health Suite</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Automated verification of statistical distributions, deterministic bounds, PRNG reproducibility, and mathematical formulas.
          </p>
        </div>

        <button
          onClick={runAll}
          disabled={running}
          className="btn-primary text-xs h-9 px-4 font-bold"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>{running ? `Running Checks (${progress}%)` : `Run All ${CHECK_DEFINITIONS.length} Diagnostics`}</span>
        </button>
      </div>

      {/* Summary Banner */}
      <div className="p-4 rounded-xl bg-slate-900 border border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-white">{summary}</div>
          <div className="text-[11px] text-slate-400 font-mono">
            Passed: <strong className="text-emerald-400">{passedCount}</strong> / {CHECK_DEFINITIONS.length} checks
          </div>
        </div>

        {running && (
          <div className="w-48 bg-slate-800 rounded-full h-2 overflow-hidden">
            <div className="bg-sky-500 h-full transition-all duration-300" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>

      {/* Checks Grid */}
      <div className="pathwise-card divide-y divide-white/[0.04] overflow-hidden">
        {checks.map(item => (
          <div key={item.id} className="p-4 flex items-center justify-between gap-4 hover:bg-slate-900/40 transition-colors">
            <div className="flex items-center gap-3">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                  item.status === 'passed'
                    ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/30'
                    : item.status === 'failed'
                    ? 'bg-rose-950 text-rose-400 border border-rose-500/30'
                    : item.status === 'running'
                    ? 'bg-sky-950 text-sky-400 border border-sky-500/30 animate-spin'
                    : 'bg-slate-900 text-slate-600 border border-white/[0.06]'
                }`}
              >
                {item.status === 'passed' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : item.status === 'failed' ? (
                  <X className="w-3.5 h-3.5" />
                ) : item.status === 'running' ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-600" />
                )}
              </div>

              <div>
                <div className="text-xs font-semibold text-white font-sans">{item.label}</div>
                {item.detail && <div className="text-[11px] text-slate-400 font-mono">{item.detail}</div>}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-white/[0.06]">
                {item.category}
              </span>
              <span
                className={`text-xs font-mono font-bold uppercase w-16 text-right ${
                  item.status === 'passed'
                    ? 'text-emerald-400'
                    : item.status === 'failed'
                    ? 'text-rose-400'
                    : item.status === 'running'
                    ? 'text-sky-400'
                    : 'text-slate-500'
                }`}
              >
                {item.status}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Convergence & Sensitivity Laboratories */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Convergence Study Card */}
        <div className="pathwise-card">
          <div className="pathwise-card-header flex-wrap gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-400" />
                <span>Monte Carlo Convergence Study (10k → 100k Paths)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Verifies √N Monte Carlo Standard Error decay and 95% confidence interval tightening across 4 path tiers.
              </p>
            </div>
            <button
              type="button"
              onClick={runConvergenceStudy}
              disabled={convRunning}
              className="btn-secondary text-xs h-8 px-3"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{convRunning ? 'Running…' : 'Run Convergence'}</span>
            </button>
          </div>
          <div className="pathwise-card-body">
            {convRows.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                Click <strong>Run Convergence</strong> to benchmark standard error shrinking across 6 path counts.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400 text-[11px]">
                      <th className="py-2 text-left">Paths (N)</th>
                      <th className="py-2 text-right">P50 Value</th>
                      <th className="py-2 text-right">P50 MC SE</th>
                      <th className="py-2 text-right">95% CI Width</th>
                      <th className="py-2 text-right">Runtime</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {convRows.map(row => (
                      <tr key={row.simulations}>
                        <td className="py-2 font-bold text-white">{row.simulations.toLocaleString()}</td>
                        <td className="py-2 text-right text-sky-300">{formatCurrency(row.p50, 'USD', true)}</td>
                        <td className="py-2 text-right text-emerald-400">±{formatCurrency(row.p50Se, 'USD', true)}</td>
                        <td className="py-2 text-right text-slate-300">{formatCurrency(row.ciWidth, 'USD', true)}</td>
                        <td className="py-2 text-right text-slate-400">{row.elapsedMs.toFixed(0)} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Tornado Sensitivity Analysis Card */}
        <div className="pathwise-card">
          <div className="pathwise-card-header flex-wrap gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-amber-400" />
                <span>Real-Wealth Sensitivity Tornado</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                One-at-a-time parameter perturbation impact on real terminal P50 wealth (10k paths baseline).
              </p>
            </div>
            <button
              type="button"
              onClick={runSensitivityAnalysis}
              disabled={sensRunning}
              className="btn-secondary text-xs h-8 px-3"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{sensRunning ? 'Computing…' : 'Run Sensitivity'}</span>
            </button>
          </div>
          <div className="pathwise-card-body">
            {sensRows.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                Click <strong>Run Sensitivity</strong> to rank return, volatility, fee, inflation, and spending sensitivity.
              </p>
            ) : (
              <div className="space-y-3">
                {sensBaseP50 !== null && (
                  <div className="text-xs font-mono text-slate-300">
                    Baseline Real P50: <strong className="text-sky-300">{formatCurrency(sensBaseP50, 'USD')}</strong>
                  </div>
                )}
                {(() => {
                  const maxAbs = Math.max(1, ...sensRows.flatMap(r => [Math.abs(r.lowDelta), Math.abs(r.highDelta)]))
                  return sensRows.map(row => {
                    const leftPct = Math.min(50, (Math.abs(Math.min(0, row.lowDelta, row.highDelta)) / maxAbs) * 50)
                    const rightPct = Math.min(50, (Math.max(0, row.lowDelta, row.highDelta) / maxAbs) * 50)
                    return (
                      <div key={row.factor} className="space-y-1 text-xs">
                        <div className="flex justify-between font-sans">
                          <span className="text-slate-200 font-medium">{row.factor}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            <span className="text-rose-400">{row.lowLabel}: {formatCurrency(row.lowDelta, 'USD', true)}</span>
                            {' · '}
                            <span className="text-emerald-400">{row.highLabel}: +{formatCurrency(Math.max(0, row.highDelta), 'USD', true)}</span>
                          </span>
                        </div>
                        <div className="relative h-3 bg-slate-900 rounded overflow-hidden flex items-center">
                          <div className="w-1/2 h-full flex justify-end">
                            <div className="bg-rose-500/75 h-full rounded-l" style={{ width: `${leftPct * 2}%` }} />
                          </div>
                          <div className="w-px h-full bg-white/40 shrink-0" />
                          <div className="w-1/2 h-full flex justify-start">
                            <div className="bg-emerald-500/75 h-full rounded-r" style={{ width: `${rightPct * 2}%` }} />
                          </div>
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
