'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, CircleHelp, Copy, Download, Link2, Play, Plus, RotateCcw, SlidersHorizontal, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { globalSettingsSchema, runInputSchema, runSimulationEngine, simulationCounts, stockProjectionImportSchema, type GlobalSettings, type RunResult, type Scenario, type ScenarioResult } from '@/lib/projection'

type Progress = { percent: number; scenario: number; total: number }
const defaultScenario = (): Scenario => ({ id: 'scenario-1', name: 'Global Equity', startingBalance: 25000, annualContribution: 6000, contributionGrowthPct: 0, accumulationYears: 20, withdrawalYears: 0, annualWithdrawalToday: 0, expectedReturnPct: 7.5, volatilityPct: 16, annualFeePct: 0, distribution: 'lognormal', degreesOfFreedom: 5 })
const initialSettings: GlobalSettings = { simulations: 100000, seed: 20260301, inflationMeanPct: 2.5, inflationVolPct: 0, currency: 'USD', inflationAdjusted: false }
const money = (value: number, currency = 'USD', compact = false) => Number.isFinite(value) ? new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0, notation: compact && Math.abs(value) >= 1_000_000 ? 'compact' : 'standard' }).format(Object.is(value, -0) ? 0 : value) : 'n/a'
const percent = (value: number) => Number.isFinite(value) ? `${value.toFixed(1)}%` : 'n/a'

function OutcomeChart({ result, adjusted, target }: { result: ScenarioResult; adjusted: boolean; target?: number }) {
  const bands = adjusted ? result.real : result.nominal
  const width = 760, height = 290, left = 58, right = 18, top = 18, bottom = 34
  const values = bands.p90
  const maxValue = Math.max(...values, target ?? 0, 1) * 1.1
  const x = (year: number) => left + year / result.horizon * (width - left - right)
  const y = (value: number) => top + (1 - Math.max(0, value) / maxValue) * (height - top - bottom)
  const line = (items: number[]) => items.map((value, index) => `${index ? 'L' : 'M'}${x(index)},${y(value)}`).join(' ')
  const area = `${bands.p90.map((value, index) => `${index ? 'L' : 'M'}${x(index)},${y(value)}`).join(' ')} ${bands.p10.map((_, index) => bands.p10.length - index - 1).map(index => `L${x(index)},${y(bands.p10[index])}`).join(' ')} Z`
  const fmtAxis = (value: number) => value >= 1e6 ? `$${(value / 1e6).toFixed(1)}m` : `$${Math.round(value / 1000)}k`
  return <div className="chart-wrap"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${adjusted ? "Today's dollars, inflation-adjusted" : 'Nominal dollars'} projection with percentile bands over ${result.horizon} years`} className="outcome-chart">
    {[0, .25, .5, .75, 1].map((fraction, i) => { const val = maxValue * fraction; const yy = y(val); return <g key={i}><line x1={left} x2={width - right} y1={yy} y2={yy} className="grid-line"/><text x={left - 10} y={yy + 4} textAnchor="end" className="axis-label">{fmtAxis(val)}</text></g> })}
    <path d={area} className="range-area"/>
    <path d={line(bands.p50)} className="median-path"/><path d={line(bands.mean)} className="mean-path"/>
    {target !== undefined && <path d={line(Array.from({ length: result.horizon + 1 }, (_, year) => adjusted ? target : target * result.cpiMedian[year]))} className="target-path"/>}
    {Array.from({ length: Math.min(result.horizon + 1, 6) }, (_, i) => { const yr = Math.round(i * result.horizon / Math.min(result.horizon, 5)); return <text key={i} x={x(yr)} y={height - 8} textAnchor="middle" className="axis-label">{yr === 0 ? 'Today' : `Year ${yr}`}</text> })}
  </svg><div className="chart-key"><span><i className="key-median"/>Median</span><span><i className="key-range"/>10th–90th percentile</span><span><i className="key-mean"/>Mean</span></div><p className="chart-caption">{adjusted ? "Today's dollars (inflation-adjusted)" : 'Nominal dollars'} · Shaded range contains the middle 80% of outcomes.</p></div>
}

function NumberField({ label, value, onChange, prefix, suffix, min, max, step }: { label: string; value: number; onChange: (value: number) => void; prefix?: string; suffix?: string; min: number; max: number; step: number }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return <label className="field"><span>{label}</span><span className="input-shell">{prefix && <span className="input-affix">{prefix}</span>}<input type="text" inputMode="decimal" value={draft} onChange={event => { const text = event.target.value; setDraft(text); if (text.trim() === '' || /^-$|^\.$|[.eE][+-]?$/.test(text)) return; const nextValue = Number(text); if (Number.isFinite(nextValue)) onChange(nextValue) }} onBlur={() => { const nextValue = Number(draft); if (draft.trim() === '' || !Number.isFinite(nextValue)) setDraft(String(value)); else { const bounded = Math.min(max, Math.max(min, nextValue)); setDraft(String(bounded)); onChange(bounded) } }}/>{suffix && <span className="input-affix">{suffix}</span>}</span></label>
}

export default function ProjectionApp() {
  const [scenarios, setScenarios] = useState<Scenario[]>([defaultScenario()])
  const [settings, setSettings] = useState<GlobalSettings>(initialSettings)
  const [results, setResults] = useState<RunResult | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [running, setRunning] = useState(false)
  const [toast, setToast] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [activeId, setActiveId] = useState(scenarios[0].id)
  const [outdated, setOutdated] = useState(false)
  const [dirty, setDirty] = useState(false)
  const workerRef = useRef<Worker | null>(null)
  const cancelFallbackRef = useRef<(() => void) | null>(null)
  const runIdRef = useRef(0)
  const activeScenario = scenarios.find(item => item.id === activeId) ?? scenarios[0]
  const activeResult = results?.scenarios.find(item => item.scenarioId === activeId) ?? results?.scenarios[0]
  const adjusted = settings.inflationAdjusted

  const cancel = useCallback((showMessage = true) => {
    runIdRef.current += 1
    workerRef.current?.postMessage({ type: 'cancel', runId: runIdRef.current - 1 })
    workerRef.current?.terminate()
    workerRef.current = null
    cancelFallbackRef.current?.()
    cancelFallbackRef.current = null
    setRunning(false)
    setProgress(null)
    if (showMessage) { setToast('Projection cancelled. Previous results are unchanged.'); setTimeout(() => setToast(''), 3500) }
  }, [])
  useEffect(() => () => { runIdRef.current += 1; workerRef.current?.terminate(); cancelFallbackRef.current?.() }, [])
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('simulations')
    if (value !== null) setSettings(current => globalSettingsSchema.parse({ ...current, simulations: Number(value) }))
  }, [])
  useEffect(() => {
    const encoded = new URLSearchParams(window.location.search).get('s')
    if (!encoded) return
    try {
      const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/')
      const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
      const parsed = runInputSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)))
      if (!parsed.success) { setErrors(['This share link contains an invalid or unsupported setup.']); return }
      setScenarios(parsed.data.scenarios); setSettings(parsed.data.settings); setActiveId(parsed.data.scenarios[0].id)
      window.history.replaceState({}, '', '/monte-carlo')
    } catch {
      setErrors(['This share link could not be decoded.'])
    }
  }, [])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('importStock') !== '1') return
    const raw = sessionStorage.getItem('projection-stock-import')
    sessionStorage.removeItem('projection-stock-import')
    window.history.replaceState({}, '', '/')
    if (!raw) return
    try {
      const parsed = stockProjectionImportSchema.safeParse(JSON.parse(raw))
      if (!parsed.success) { setErrors(['The stock-analysis values were invalid. Return to Stock Analysis and try again.']); return }
      const imported = parsed.data
      const matching = scenarios.find(item => item.name.toLowerCase() === imported.name.toLowerCase())
      const id = matching?.id ?? crypto.randomUUID()
      if (!matching && scenarios.length >= 5) { setErrors(['This projection already has five scenarios. Remove one before importing another asset.']); return }
      const updated: Scenario = { ...(matching ?? defaultScenario()), id, name: imported.name, expectedReturnPct: imported.expectedReturnPct, volatilityPct: imported.volatilityPct, distribution: imported.distribution, historicalReturns: imported.historicalReturns, annualizationFactor: imported.annualizationFactor }
      setScenarios(current => matching ? current.map(item => item.id === id ? updated : item) : [...current, updated])
      setActiveId(id); setDirty(true); setOutdated(Boolean(results)); setToast(`${imported.name} added to projection assumptions.`); setTimeout(() => setToast(''), 4500)
    } catch { setErrors(['The stock-analysis import could not be read.']) }
  }, [])

  const validateDraft = (nextScenarios: Scenario[], nextSettings: GlobalSettings) => {
    const parsed = runInputSchema.safeParse({ scenarios: nextScenarios, settings: nextSettings })
    setErrors(parsed.success ? [] : parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
  }
  const updateScenario = (key: keyof Scenario, value: string | number | undefined) => {
    const nextScenarios = scenarios.map(item => item.id === activeId ? { ...item, [key]: value } as Scenario : item)
    setScenarios(nextScenarios)
    validateDraft(nextScenarios, settings)
    setDirty(true)
    setOutdated(Boolean(results))
  }
  const updateSettings = (key: keyof GlobalSettings, value: number | string | boolean | undefined) => {
    const nextSettings = { ...settings, [key]: value } as GlobalSettings
    setSettings(nextSettings)
    validateDraft(scenarios, nextSettings)
    if (key !== 'inflationAdjusted') { setDirty(true); setOutdated(Boolean(results)) }
  }

  const onProgress = (runId: number, scenarioIndex: number, completedPaths: number, totalPaths: number) => {
    if (runId !== runIdRef.current) return
    setProgress({ percent: Math.min(100, Math.floor((scenarioIndex + completedPaths / totalPaths) / scenarios.length * 100)), scenario: scenarioIndex + 1, total: scenarios.length })
  }
  const onResult = (runId: number, result: RunResult) => {
    if (runId !== runIdRef.current) return
    setResults(result); setRunning(false); setProgress(null); setOutdated(false); setDirty(false); setToast('Projection complete.'); setTimeout(() => setToast(''), 3000)
    workerRef.current?.terminate(); workerRef.current = null; cancelFallbackRef.current = null
  }

  const run = async () => {
    if (running || workerRef.current || cancelFallbackRef.current) cancel(false)
    const parsedSettings = globalSettingsSchema.safeParse(settings)
    const parsedInput = runInputSchema.safeParse({ scenarios, settings })
    if (!parsedSettings.success || !parsedInput.success) {
      const issues = parsedInput.success ? [] : parsedInput.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
      setErrors(issues.length ? issues : parsedSettings.success ? [] : parsedSettings.error.issues.map(issue => issue.message))
      return
    }
    setErrors([])
    const runId = ++runIdRef.current
    setRunning(true); setProgress({ percent: 0, scenario: 1, total: scenarios.length })
    try {
      const worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = worker
      worker.onmessage = event => {
        const message = event.data
        if (message.runId !== runIdRef.current) return
        if (message.type === 'progress') onProgress(runId, message.scenarioIndex, message.completedPaths, message.totalPaths)
        if (message.type === 'complete') onResult(runId, message.result)
        if (message.type === 'error') { setRunning(false); setProgress(null); setErrors([message.message]); worker.terminate(); workerRef.current = null }
        if (message.type === 'cancelled') { setRunning(false); setProgress(null); worker.terminate(); workerRef.current = null }
      }
      worker.onerror = () => { if (runId === runIdRef.current) { setRunning(false); setProgress(null); setErrors(['The simulation worker stopped unexpectedly. Please run again.']) } worker.terminate(); workerRef.current = null }
      worker.postMessage({ type: 'run', runId, scenarios: parsedInput.data.scenarios, settings: parsedSettings.data })
    } catch {
      let cancelled = false
      cancelFallbackRef.current = () => { cancelled = true }
      try {
        const result = await runSimulationEngine(parsedInput.data, runId, { cancelled: () => cancelled || runId !== runIdRef.current, progress: value => onProgress(runId, value.scenarioIndex, value.completedPaths, value.totalPaths) })
        if (!cancelled) onResult(runId, result)
      } catch (error) {
        if (runId === runIdRef.current) {
          if (error instanceof Error && error.name !== 'AbortError') setErrors([error.message])
          setRunning(false); setProgress(null)
        }
      }
    }
  }

  const addScenario = (duplicate = false) => {
    if (scenarios.length >= 5) return
    const base = duplicate ? activeScenario : defaultScenario()
    const copy = { ...base, id: crypto.randomUUID(), name: duplicate ? `${base.name} copy`.slice(0, 30) : `Scenario ${scenarios.length + 1}` }
    setScenarios(current => [...current, copy]); setActiveId(copy.id); setDirty(true); setOutdated(Boolean(results))
  }
  const removeScenario = () => {
    if (scenarios.length < 2) return
    const next = scenarios.filter(item => item.id !== activeId)
    setScenarios(next); setActiveId(next[0].id); setDirty(true); setOutdated(Boolean(results))
  }

  const saveSetup = () => {
    try {
      localStorage.setItem('pathwise-simulator-setup', JSON.stringify({ scenarios, settings }))
      setToast('Setup saved in this browser.')
      setTimeout(() => setToast(''), 3000)
    } catch {
      setErrors(['This browser could not save the setup. Check available storage and try again.'])
    }
  }
  const loadSetup = () => {
    try {
      const stored = localStorage.getItem('pathwise-simulator-setup')
      if (!stored) { setToast('No saved setup was found in this browser.'); setTimeout(() => setToast(''), 3000); return }
      const parsed = runInputSchema.safeParse(JSON.parse(stored))
      if (!parsed.success) { setErrors(['The saved setup is invalid or was created by an incompatible version.']); return }
      setScenarios(parsed.data.scenarios); setSettings(parsed.data.settings); setActiveId(parsed.data.scenarios[0].id)
      setResults(null); setDirty(true); setOutdated(false); setErrors([])
    } catch {
      setErrors(['The saved setup could not be read.'])
    }
  }
  const exportSetup = () => {
    const blob = new Blob([JSON.stringify({ scenarios, settings }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'pathwise-simulator-setup.json'; link.click()
    URL.revokeObjectURL(url)
  }
  const importSetup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > 1_000_000) { setErrors(['Setup JSON must be 1 MB or smaller.']); return }
    try {
      const parsed = runInputSchema.safeParse(JSON.parse(await file.text()))
      if (!parsed.success) { setErrors(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)); return }
      setScenarios(parsed.data.scenarios); setSettings(parsed.data.settings); setActiveId(parsed.data.scenarios[0].id)
      setResults(null); setDirty(true); setOutdated(false); setErrors([])
    } catch {
      setErrors(['The selected file is not valid simulator JSON.'])
    }
  }
  const shareSetup = async () => {
    const encoded = btoa(Array.from(new TextEncoder().encode(JSON.stringify({ scenarios, settings })), byte => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    const url = `${window.location.origin}/monte-carlo?s=${encoded}`
    try {
      await navigator.clipboard.writeText(url)
      setToast('Share link copied.')
    } catch {
      window.prompt('Copy this simulator link', url)
    }
    setTimeout(() => setToast(''), 3000)
  }

  const estimatedOperations = scenarios.reduce((sum, scenario) => sum + scenario.accumulationYears + scenario.withdrawalYears, 0) * settings.simulations

  const totals = useMemo(() => {
    if (!activeResult) return null
    const adjustedBands = adjusted ? activeResult.real : activeResult.nominal
    const finalValues = activeResult.finalReal
    let above = 0
    for (const value of finalValues) if (value >= (settings.targetToday ?? 0)) above++
    const chance = settings.targetToday === undefined ? null : (above / finalValues.length) * 100
    const contributed = adjusted ? activeResult.totalContributedReal : activeResult.totalContributedNominal
    return { bands: adjustedBands, contributed, chance, median: adjustedBands.p50.at(-1) ?? 0, mean: adjustedBands.mean.at(-1) ?? 0 }
  }, [activeResult, adjusted, settings.targetToday])

  return <main className="app-shell"><aside className="sidebar"><a className="brand" href="/"><div className="brand-mark"><Activity size={19}/></div><span>Pathwise</span></a><div className="nav-label">WORKSPACE</div><a className="nav-item active" href="/"><BarChart3 size={17}/> Projection lab</a><a className="nav-item" href="/stocks"><Activity size={17}/> Stock analysis</a><a className="nav-item" href="/diagnostics"><CircleHelp size={17}/> Diagnostics</a><div className="sidebar-note"><div className="note-icon"><Sparkles size={15}/></div><strong>Explore the range</strong><p>Markets are uncertain. These simulations show possibilities, not predictions.</p></div><div className="sidebar-bottom"><span className="status-dot"/>Simulation ready<span className="sidebar-version">v1.0</span></div></aside><nav className="mobile-workspace-nav" aria-label="Workspace"><a className="mobile-workspace-link active" href="/" aria-current="page"><BarChart3 size={18}/><span>Projection lab</span></a><a className="mobile-workspace-link" href="/stocks"><Activity size={18}/><span>Stock analysis</span></a></nav>
    <section className="main-area"><header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <strong>Projection lab</strong></div><a className="help-button" href="/assumptions" aria-label="About this simulation"><CircleHelp size={17}/><span>How it works</span></a></header><div className="page-content">{errors.length > 0 && <div className="error-summary" role="alert"><strong>Review these inputs before running:</strong><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></div>}<div className="heading-row"><div><div className="eyebrow"><span className="eyebrow-dot"/>MONTE CARLO SIMULATOR</div><h1>See what the future <em>could</em> hold.</h1><p className="subtitle">Explore a range of potential portfolio outcomes—not a prediction.</p></div><div className="run-controls"><button className="run-button" onClick={run} disabled={running}><Play size={15} fill="currentColor"/> {running ? 'Running simulation' : 'Run projection'}</button><span className="run-cost">~{estimatedOperations.toLocaleString()} path-steps · 1 asset{estimatedOperations > 20_000_000 ? ' · Large run may take longer' : ''}</span></div></div>
      <div className="main-grid"><div className="results-column"><section className="panel chart-panel"><div className="panel-heading"><div><h2>Portfolio projection</h2><p>{results ? `${results.simulations.toLocaleString()} possible market paths over ${activeResult?.horizon ?? 0} years` : 'Set assumptions, then run a projection'}</p></div>{outdated && <span className="outdated-badge">Out of date · re-run</span>}</div>{running && progress && <div className="progress-panel"><div className="progress-label"><span>{progress.percent}% complete</span><span>Scenario {progress.scenario} of {progress.total}</span><button onClick={() => cancel()} className="cancel-button"><X size={14}/> Cancel</button></div><progress max="100" value={progress.percent} aria-label="Projection progress"/></div>}{totals && activeResult ? <><div className="hero-value-row"><div><span className="metric-label">MEDIAN FINAL VALUE · {adjusted ? "TODAY'S DOLLARS" : 'NOMINAL DOLLARS'}</span><div className="hero-value">{money(totals.median, settings.currency, true)}</div></div><div className="chance-pill"><ArrowUpRight size={14}/>{totals.chance === null ? 'Target not set' : `${totals.chance.toFixed(0)}% chance of reaching target`}</div></div><OutcomeChart result={activeResult} adjusted={adjusted} target={settings.targetToday}/></> : <div className="empty-projection"><BarChart3 size={30}/><strong>No projection yet</strong><span>Choose your assumptions and run a simulation to see the range of outcomes.</span></div>}</section>
       {totals && activeResult && <><div className="stat-grid"><article className="panel stat-card"><div className="stat-top"><span>10th percentile</span><span className="stat-icon down"><ArrowDownRight size={15}/></span></div><strong>{money(totals.bands.p10.at(-1) ?? NaN, settings.currency, true)}</strong><p>Lower range of simulated outcomes</p></article><article className="panel stat-card"><div className="stat-top"><span>90th percentile</span><span className="stat-icon up"><ArrowUpRight size={15}/></span></div><strong>{money(totals.bands.p90.at(-1) ?? NaN, settings.currency, true)}</strong><p>Upper range of simulated outcomes</p></article><article className="panel stat-card contributed"><div className="stat-top"><span>Total contributed</span><span className="stat-icon neutral"><BarChart3 size={14}/></span></div><strong>{money(totals.contributed, settings.currency, true)}</strong><p>{adjusted ? "Today's dollars" : 'Nominal dollars'}</p></article></div><div className="disclaimer"><CircleHelp size={15}/><span><strong>Illustrative, not financial advice.</strong> Simulations use assumptions, not predictions. Real market outcomes may differ.</span></div></>}
       {results && results.scenarios.length > 1 && <div className="scenario-tabs" role="tablist" aria-label="Scenario results">{results.scenarios.map((result, index) => { const scenario = scenarios.find(item => item.id === result.scenarioId); return <button key={result.scenarioId} role="tab" aria-selected={result.scenarioId === activeResult?.scenarioId} onClick={() => setActiveId(result.scenarioId)}>{scenario?.name ?? `Scenario ${index + 1}`}</button> })}<button role="tab" onClick={() => setActiveId('compare')}>Compare</button></div>}
      </div><aside className="panel assumptions"><div className="assumptions-heading"><div className="settings-icon"><SlidersHorizontal size={16}/></div><div><h2>Assumptions</h2><p>Adjust your scenario</p></div></div><div className="scenario-actions"><button onClick={() => addScenario()} disabled={scenarios.length >= 5}><Plus size={14}/>Add</button><button onClick={() => addScenario(true)} disabled={scenarios.length >= 5}><Copy size={13}/>Duplicate</button><button onClick={removeScenario} disabled={scenarios.length <= 1} aria-label="Delete scenario"><Trash2 size={13}/></button></div><div className="setup-actions"><button onClick={saveSetup}>Save</button><button onClick={loadSetup}>Load</button><button onClick={shareSetup}><Link2 size={12}/>Share</button><button onClick={exportSetup}><Download size={12}/>Export</button><label className="setup-import"><Upload size={12}/>Import<input className="sr-only" type="file" accept="application/json,.json" onChange={importSetup}/></label></div><div className="scenario-tabs input-tabs" role="tablist" aria-label="Investment scenarios">{scenarios.map(item => <button key={item.id} role="tab" aria-selected={item.id === activeId} onClick={() => setActiveId(item.id)}>{item.name}</button>)}</div><div className="field-group"><label className="field"><span>Scenario name</span><input className="text-input" maxLength={30} value={activeScenario.name} onChange={event => updateScenario('name', event.target.value)}/></label><NumberField label="Starting investment" value={activeScenario.startingBalance} onChange={value => updateScenario('startingBalance', value)} prefix="$" min={0} max={1_000_000_000} step={1000}/><NumberField label="Annual contribution" value={activeScenario.annualContribution} onChange={value => updateScenario('annualContribution', value)} prefix="$" min={0} max={100_000_000} step={500}/><NumberField label="Contribution growth" value={activeScenario.contributionGrowthPct} onChange={value => updateScenario('contributionGrowthPct', value)} suffix="%" min={-100} max={100} step={0.5}/><NumberField label="Accumulation years" value={activeScenario.accumulationYears} onChange={value => updateScenario('accumulationYears', value)} suffix="years" min={0} max={60} step={1}/><NumberField label="Withdrawal years" value={activeScenario.withdrawalYears} onChange={value => updateScenario('withdrawalYears', value)} suffix="years" min={0} max={60} step={1}/><NumberField label="Annual withdrawal (today's dollars)" value={activeScenario.annualWithdrawalToday} onChange={value => updateScenario('annualWithdrawalToday', value)} prefix="$" min={0} max={100_000_000} step={500}/><NumberField label="Expected annual return" value={activeScenario.expectedReturnPct} onChange={value => updateScenario('expectedReturnPct', value)} suffix="%" min={-99} max={100} step={0.5}/><NumberField label="Annual volatility" value={activeScenario.volatilityPct} onChange={value => updateScenario('volatilityPct', value)} suffix="%" min={0} max={150} step={0.5}/><NumberField label="Annual fee" value={activeScenario.annualFeePct} onChange={value => updateScenario('annualFeePct', value)} suffix="%" min={0} max={20} step={0.1}/><label className="field"><span>Return distribution</span><select className="text-input" value={activeScenario.distribution} onChange={event => updateScenario('distribution', event.target.value)}><option value="lognormal">Lognormal</option><option value="student-t">Student-t</option><option value="historical-bootstrap" disabled={!activeScenario.historicalReturns}>Historical bootstrap{!activeScenario.historicalReturns ? ' (load stock history)' : ''}</option></select>{activeScenario.distribution === 'historical-bootstrap' && activeScenario.historicalReturns && activeScenario.historicalReturns.length < (activeScenario.annualizationFactor ?? 252) * 10 && <small className="simulation-note">Warning: fewer than 10 years of history may provide limited variation.</small>}</label></div><div className="section-rule"/><div className="assumption-section-title">GLOBAL SETTINGS</div><div className="field-group market-fields"><label className="field"><span>Number of simulations</span><select className="text-input" value={settings.simulations} onChange={event => updateSettings('simulations', Number(event.target.value))}>{simulationCounts.map(count => <option key={count} value={count}>{count.toLocaleString()}</option>)}</select><span className="simulation-note">Higher counts give more stable results but take longer. 100,000 runs with 5 scenarios may take several seconds.</span></label><NumberField label="Seed" value={settings.seed} onChange={value => updateSettings('seed', value)} min={0} max={4294967295} step={1}/><NumberField label="Average inflation" value={settings.inflationMeanPct} onChange={value => updateSettings('inflationMeanPct', value)} suffix="%" min={-2} max={100} step={0.1}/><NumberField label="Inflation volatility" value={settings.inflationVolPct} onChange={value => updateSettings('inflationVolPct', value)} suffix="%" min={0} max={100} step={0.1}/><NumberField label="Target (today's dollars)" value={settings.targetToday ?? 0} onChange={value => updateSettings('targetToday', value || undefined)} prefix="$" min={0} max={1_000_000_000} step={1000}/></div><label className="inflation-toggle"><input type="checkbox" checked={adjusted} onChange={event => updateSettings('inflationAdjusted', event.target.checked)}/><span>Inflation-adjusted view</span><small>Instantly switches stored nominal and real results.</small></label><button className="assumption-run" onClick={run}><Play size={14} fill="currentColor"/> {running ? 'Restart projection' : 'Run projection'}</button></aside></div><footer className="page-footer"><span>Educational tool. Projections and analyses are hypothetical and not financial advice.</span><a href="/assumptions">Assumptions &amp; methodology</a></footer></div></section>{toast && <div className="toast" role="status">{toast}</div>}</main>
}
