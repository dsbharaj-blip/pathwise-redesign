'use client'

import { useState } from 'react'
import { Activity, BarChart3, Check, CircleHelp, Play, X } from 'lucide-react'
import { mulberry32, runSimulationEngine, sampleLognormalGrossReturns, type GlobalSettings, type Scenario } from '@/lib/projection'
import { analyzePrices, benchmarkStats, correlation, portfolioPeriodReturns } from '@/lib/stock-analysis'
import { lifeExpectancyFactor } from '@/src/data/life-tables'

type CheckState = { id: string; label: string; status: 'pending' | 'running' | 'passed' | 'failed'; detail?: string }
const names = [
  ['deterministic', 'Deterministic loop and $566,765 example'], ['seed', 'Seed repeatability and variation'], ['lognormal', 'Lognormal mean over 200,000 draws'], ['percentiles', 'Percentile ordering each year'], ['inflation', 'Real value equals nominal divided by CPI'], ['finite', 'Five randomized inputs contain finite outputs'], ['depletion', 'Withdrawal depletion in year 4'], ['large', '100,000 paths × 30 years completes'], ['cancel', 'Cancellation aborts without partial results'], ['life-table', 'IRS life expectancy factors'], ['cagr', 'Stock CAGR known answer'], ['drawdown', 'Stock maximum drawdown known answer'], ['benchmark', 'Correlation and beta known answers'], ['portfolio', 'No-rebalance portfolio known answer'],
] as const
const makeSettings = (overrides: Partial<GlobalSettings> = {}): GlobalSettings => ({ simulations: 10000, seed: 1337, inflationMeanPct: 0, inflationVolPct: 0, currency: 'USD', inflationAdjusted: false, ...overrides })
const makeScenario = (overrides: Partial<Scenario> = {}): Scenario => ({ id: 'diagnostic', name: 'Diagnostic', startingBalance: 0, annualContribution: 6000, contributionGrowthPct: 0, accumulationYears: 30, withdrawalYears: 0, annualWithdrawalToday: 0, expectedReturnPct: 7, volatilityPct: 0, annualFeePct: 0, distribution: 'lognormal', degreesOfFreedom: 5, ...overrides })
const run = (scenario: Scenario, settings: GlobalSettings, progress: (fraction: number) => void = () => undefined) => runSimulationEngine({ scenarios: [scenario], settings }, 1, { cancelled: () => false, progress: value => progress(value.completedPaths / value.totalPaths) })
const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => { if (!condition) throw new Error(message) }

function makePrices(name: string, values: number[]) {
  return analyzePrices({ id: name, name, points: values.map((close, index) => ({ date: new Date(Date.UTC(2021, 0, 1 + index)).toISOString().slice(0, 10), close })) })
}

export default function DiagnosticsApp() {
  const [checks, setChecks] = useState<CheckState[]>(names.map(([id, label]) => ({ id, label, status: 'pending' })))
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [summary, setSummary] = useState('Run the deterministic and randomized checks against the current engine.')
  const update = (id: string, status: CheckState['status'], detail?: string) => setChecks(current => current.map(check => check.id === id ? { ...check, status, detail } : check))
  const check = async (id: string, execute: () => Promise<void> | void) => {
    update(id, 'running')
    try { await execute(); update(id, 'passed', 'Matched expected result.'); return true }
    catch (error) { update(id, 'failed', error instanceof Error ? error.message : 'Diagnostic failed.'); return false }
  }
  const runAll = async () => {
    if (running) return
    setRunning(true); setProgress(0); setSummary('Checks are running in sequence; the large-run check yields in 5,000-path batches.')
    setChecks(names.map(([id, label]) => ({ id, label, status: 'pending' })))
    let complete = 0
    let failedCount = 0
    const step = async (id: string, execute: () => Promise<void> | void) => { if (!await check(id, execute)) failedCount++; complete++; setProgress(Math.round(complete / names.length * 100)) }
    await step('deterministic', async () => {
      const result = (await run(makeScenario(), makeSettings())).scenarios[0]
      let closed = 0; for (let year = 0; year < 30; year++) closed = closed * 1.07 + 6000
      assert(Math.abs(result.nominal.p50[30] - closed) < 1e-6, 'Closed-form mismatch exceeds 1e-6.')
      assert(Math.abs(result.nominal.p50[30] - 566765) < 1, '30-year contribution value is outside expected range.')
    })
    await step('seed', async () => {
      const model = makeScenario({ startingBalance: 10000, accumulationYears: 1, annualContribution: 0, volatilityPct: 15 })
      const a = (await run(model, makeSettings({ seed: 44 }))).scenarios[0].finalNominal
      const b = (await run(model, makeSettings({ seed: 44 }))).scenarios[0].finalNominal
      const c = (await run(model, makeSettings({ seed: 45 }))).scenarios[0].finalNominal
      assert(a.every((value, index) => value === b[index]), 'Same seed produced different paths.')
      assert(a.some((value, index) => value !== c[index]), 'Different seed did not change paths.')
    })
    await step('lognormal', () => { const samples = sampleLognormalGrossReturns(.07, .15, 200000, 17); const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length; assert(Math.abs(avg - 1.07) < .00535, `Gross return average was ${avg.toFixed(5)}.`) })
    await step('percentiles', async () => {
      const result = (await run(makeScenario({ accumulationYears: 5, annualContribution: 1000, volatilityPct: 15 }), makeSettings())).scenarios[0]
      for (let year = 0; year <= result.horizon; year++) { const values = [result.nominal.p5[year], result.nominal.p10[year], result.nominal.p25[year], result.nominal.p50[year], result.nominal.p75[year], result.nominal.p90[year], result.nominal.p95[year]]; assert(values.every((value, index) => index === 0 || value >= values[index - 1]), `Percentile ordering failed in year ${year}.`) }
    })
    await step('inflation', async () => {
      const result = (await run(makeScenario({ accumulationYears: 4, annualContribution: 1000, volatilityPct: 0, expectedReturnPct: 5 }), makeSettings({ inflationMeanPct: 3 }))).scenarios[0]
      for (let year = 0; year <= result.horizon; year++) assert(Math.abs(result.real.p50[year] - result.nominal.p50[year] / result.cpiMedian[year]) < 1e-6, `Real value mismatch in year ${year}.`)
    })
    await step('finite', async () => {
      const random = mulberry32(205)
      for (let index = 0; index < 5; index++) { const model = makeScenario({ id: `finite-${index}`, name: `Finite ${index}`, accumulationYears: 1 + Math.floor(random() * 12), expectedReturnPct: -5 + random() * 35, volatilityPct: random() * 45, annualContribution: Math.floor(random() * 10000) }); const result = (await run(model, makeSettings({ seed: 100 + index, inflationMeanPct: random() * 8, inflationVolPct: random() * 4 }))).scenarios[0]; const numeric = [...result.finalNominal, ...result.finalReal, ...Object.values(result.nominal).flat(), ...Object.values(result.real).flat(), ...result.cpiMedian, result.totalContributedNominal, result.totalContributedReal]; assert(numeric.every(Number.isFinite), `Output ${index + 1} contained a non-finite value.`) }
    })
    await step('depletion', async () => {
      const result = (await run(makeScenario({ id: 'withdraw', name: 'Withdrawal', startingBalance: 100000, annualContribution: 0, accumulationYears: 0, withdrawalYears: 4, annualWithdrawalToday: 30000, expectedReturnPct: 0, volatilityPct: 0 }), makeSettings())).scenarios[0]
      assert(result.depletionYears.every(year => year === 4), 'Not all paths depleted in year four.')
    })
    await step('large', async () => {
      const result = (await run(makeScenario({ id: 'large', name: 'Large run', accumulationYears: 30, annualContribution: 6000, volatilityPct: 15 }), makeSettings({ simulations: 100000 }), value => setProgress(Math.round((complete + value) / names.length * 100)))).scenarios[0]
      assert(result.finalNominal.length === 100000 && result.nominal.p50.length === 31 && result.finalNominal.every(Number.isFinite), 'Large run output was incomplete or non-finite.')
    })
    await step('cancel', async () => {
      let cancelled = false, progressSeen = false
      try { await runSimulationEngine({ scenarios: [makeScenario({ accumulationYears: 20 })], settings: makeSettings() }, 9, { cancelled: () => cancelled, progress: () => { cancelled = true; progressSeen = true } }); throw new Error('Cancellation did not abort the run.') }
      catch (error) { assert(progressSeen && error instanceof Error && error.name === 'AbortError', 'Cancellation returned a partial result or failed to abort cleanly.') }
    })
    await step('life-table', () => {
      assert(lifeExpectancyFactor(72, 'uniform') === 27.4 && lifeExpectancyFactor(75, 'uniform') === 24.6 && lifeExpectancyFactor(80, 'uniform') === 20.2 && lifeExpectancyFactor(90, 'uniform') === 12.2, 'Uniform Lifetime factor spot checks failed.')
      assert(lifeExpectancyFactor(150, 'uniform') === 2, 'Ages above the published table must use the final factor.')
    })
    await step('cagr', () => { const asset = analyzePrices({ id: 'double', name: 'Double', points: [{ date: '2021-01-01', close: 100 }, { date: '2023-01-01', close: 200 }] }); assert(Math.abs(asset.stats.cagr - .4142) < .001, `CAGR was ${asset.stats.cagr}.`) })
    await step('drawdown', () => { const asset = makePrices('drawdown', [100, 120, 90, 110]); assert(Math.abs(asset.stats.maxDrawdown + .25) < 1e-10, 'Expected 25% maximum drawdown.') })
    await step('benchmark', () => { const a = makePrices('A', [100, 110, 99, 118.8, 130.68]), b = makePrices('B', [250, 275, 247.5, 297, 326.7]); const rho = correlation(a.returns, b.returns); assert(rho !== null && Math.abs(rho - 1) < 1e-10, 'Identical-return correlation should be 1.'); assert(Math.abs((benchmarkStats(a.returns, b.returns, 0, 252).beta ?? 0) - 1) < 1e-10, 'Benchmark beta should be 1.') })
    await step('portfolio', () => { const a = makePrices('A', [100, 110, 121]), b = makePrices('B', [100, 90, 81]); const values = portfolioPeriodReturns([a, b], [.5, .5], 'none'); assert(Math.abs(values[0]) < 1e-12 && Math.abs(values[1] - .01) < 1e-12, 'Portfolio returns did not match the hand calculation.') })
    setSummary(failedCount ? `${failedCount} of ${names.length} checks failed.` : `All ${names.length} diagnostics passed.`)
    setRunning(false)
  }

  return <main className="app-shell"><aside className="sidebar"><a className="brand" href="/"><div className="brand-mark"><Activity size={19}/></div><span>pathwise</span></a><div className="nav-label">WORKSPACE</div><a className="nav-item" href="/"><BarChart3 size={17}/> Projection lab</a><a className="nav-item" href="/stocks"><Activity size={17}/> Stock analysis</a><a className="nav-item active" href="/diagnostics"><CircleHelp size={17}/> Diagnostics</a></aside><section className="main-area"><header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <strong>Diagnostics</strong></div><a className="help-button" href="/assumptions"><CircleHelp size={17}/><span>Methodology</span></a></header><div className="page-content diagnostics-content"><div className="eyebrow"><span className="eyebrow-dot"/>VALIDATION SUITE</div><h1>Simulation <em>diagnostics.</em></h1><p className="subtitle">Deterministic, statistical, cancellation, performance and stock-metric checks.</p><section className="stock-card diagnostics-card"><header><div><h2>Current build checks</h2><p>{summary}</p></div><button className="run-button stock-primary" onClick={() => void runAll()} disabled={running}><Play size={14} fill="currentColor"/>{running ? 'Running checks…' : 'Run diagnostics'}</button></header>{running && <div className="diagnostics-progress"><progress value={progress} max="100" aria-label="Diagnostics progress"/><span>{progress}%</span></div>}<ul className="diagnostic-list">{checks.map(item => <li key={item.id}><div className={`diagnostic-badge ${item.status}`} aria-label={item.status === 'passed' ? 'Pass' : item.status === 'failed' ? 'Fail' : item.status}>{item.status === 'passed' ? <Check size={14}/> : item.status === 'failed' ? <X size={14}/> : item.status === 'running' ? <span className="diagnostic-spinner"/> : <span>—</span>}</div><div className="diagnostic-copy"><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</div><span className={`diagnostic-status ${item.status}`}>{item.status === 'passed' ? 'PASS' : item.status === 'failed' ? 'FAIL' : item.status.toUpperCase()}</span></li>)}</ul><p className="diagnostic-note">The 100,000-path check runs sequentially in yielding batches. It does not write results to the projection dashboard.</p></section><footer className="page-footer"><span>Educational tool. Projections and analyses are hypothetical and not financial advice.</span><a href="/assumptions">Assumptions &amp; methodology</a></footer></div></section></main>
}
