'use client'

import React, { useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Info,
  Layers,
  Link2,
  Play,
  Plus,
  RotateCcw,
  Save,
  Share2,
  ShieldAlert,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'
import { InteractiveFanChart, formatCurrency } from './interactive-fan-chart'
import { InteractiveHistogram } from './interactive-histogram'
import { AiAnalystPanel } from './ai-analyst-panel'
import { generatePowerBiTableauTimeSeriesCsv, generatePowerBiTableauDistributionCsv, downloadCsvFile } from '@/lib/export-utils'
import type { ThreeViewerMode } from './three-viewer'

const ThreeViewer = dynamic(() => import('./three-viewer').then(m => m.ThreeViewer), {
  ssr: false,
})

function AnimatedMetric({ value, currency, compact = true }: { value: number; currency: string; compact?: boolean }) {
  const [display, setDisplay] = React.useState(value)
  const prevRef = React.useRef(value)

  React.useEffect(() => {
    const startVal = prevRef.current
    prevRef.current = value
    if (
      typeof window === 'undefined' ||
      !Number.isFinite(startVal) ||
      !Number.isFinite(value) ||
      startVal === value ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplay(value)
      return
    }
    const duration = 380
    const startTime = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(startVal + (value - startVal) * eased)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])

  return <>{formatCurrency(display, currency, compact)}</>
}

interface SimulatorViewProps {
  scenarios: Scenario[]
  settings: GlobalSettings
  results: RunResult | null
  running: boolean
  progress: { percent: number; scenario: number; total: number } | null
  currency: string
  activeScenarioId: string
  outdated: boolean
  onSelectScenario: (id: string) => void
  onUpdateScenario: (id: string, updates: Partial<Scenario>) => void
  onAddScenario: (duplicate?: boolean) => void
  onRemoveScenario: (id: string) => void
  onUpdateSettings: (updates: Partial<GlobalSettings>) => void
  onRunSimulation: () => void
  onCancelSimulation: () => void
  onSaveSetup: () => void
  onShareSetup: () => void
  onExportJson: () => void
  onNavigate: (view: string) => void
}

export function SimulatorView({
  scenarios,
  settings,
  results,
  running,
  progress,
  currency,
  activeScenarioId,
  outdated,
  onSelectScenario,
  onUpdateScenario,
  onAddScenario,
  onRemoveScenario,
  onUpdateSettings,
  onRunSimulation,
  onCancelSimulation,
  onSaveSetup,
  onShareSetup,
  onExportJson,
  onNavigate,
}: SimulatorViewProps) {
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showMethodologyHelp, setShowMethodologyHelp] = useState(false)
  const [exportFormat, setExportFormat] = useState<'timeSeries' | 'distribution'>('timeSeries')
  const [hoveredYear, setHoveredYear] = useState<number | null>(null)
  const [threeOpen, setThreeOpen] = useState(false)
  const [threeMode, setThreeMode] = useState<ThreeViewerMode>('surface')

  const activeScenario = scenarios.find(s => s.id === activeScenarioId) ?? scenarios[0]
  const activeResult = results?.scenarios.find(s => s.scenarioId === activeScenario.id) ?? results?.scenarios[0]
  const adjusted = settings.inflationAdjusted

  // Calculated results summary
  const summary = React.useMemo(() => {
    if (!activeResult) return null

    const bands = adjusted ? activeResult.real : activeResult.nominal
    const stats = adjusted ? activeResult.realStats : activeResult.nominalStats
    const lastYr = bands.p50.length - 1
    const median = bands.p50[lastYr] ?? 0
    const mean = bands.mean[lastYr] ?? 0
    const p10 = bands.p10[lastYr] ?? 0
    const p90 = bands.p90[lastYr] ?? 0
    const p25 = bands.p25[lastYr] ?? 0
    const p75 = bands.p75[lastYr] ?? 0
    const stdDev = stats?.stdDev[lastYr] ?? 0
    const meanSe = stats?.meanSe[lastYr] ?? 0
    const p50Se = stats?.p50Se[lastYr] ?? 0
    const p50CiLow = stats?.p50CiLow[lastYr] ?? median
    const p50CiHigh = stats?.p50CiHigh[lastYr] ?? median

    // Target calculation
    let targetProbability: number | null = null
    const finals = adjusted ? activeResult.finalReal : activeResult.finalNominal
    if (settings.targetToday !== undefined && settings.targetToday > 0 && finals.length > 0) {
      let count = 0
      for (let i = 0; i < finals.length; i++) {
        if (finals[i] >= settings.targetToday) count++
      }
      targetProbability = (count / finals.length) * 100
    }

    const depletionProbability = activeResult.probDepletion * 100
    const belowRealInvestedProbability = activeResult.probBelowRealInvested * 100
    const contributed = adjusted ? activeResult.totalContributedReal : activeResult.totalContributedNominal
    const iqr = p75 - p25

    // Median Annualized TWR & Max Drawdown TW across paths
    let medianTwr = 0
    let medianMaxDd = 0
    if (activeResult.annualizedTWR.length > 0) {
      const twrCopy = Float64Array.from(activeResult.annualizedTWR).sort()
      const ddCopy = Float64Array.from(activeResult.maxDrawdownTW).sort()
      const mid = Math.floor((twrCopy.length - 1) / 2)
      medianTwr = twrCopy[mid] * 100
      medianMaxDd = ddCopy[mid] * 100
    }

    return {
      median,
      mean,
      p10,
      p90,
      p25,
      p75,
      iqr,
      stdDev,
      meanSe,
      p50Se,
      p50CiLow,
      p50CiHigh,
      targetProbability,
      depletionProbability,
      belowRealInvestedProbability,
      medianTwr,
      medianMaxDd,
      contributed,
    }
  }, [activeResult, adjusted, settings.targetToday])

  // PowerBI / Tableau export handler
  const handleDownloadPowerBi = () => {
    if (!results) return
    if (exportFormat === 'timeSeries') {
      const csv = generatePowerBiTableauTimeSeriesCsv(results, scenarios, settings.projectionStartDate)
      downloadCsvFile(`pathwise_simulation_time_series_powerbi_${activeScenario.name.toLowerCase().replace(/\s+/g, '_')}.csv`, csv, false)
    } else {
      const csv = generatePowerBiTableauDistributionCsv(results, scenarios, 10000)
      downloadCsvFile(`pathwise_simulation_raw_distribution_powerbi_${activeScenario.name.toLowerCase().replace(/\s+/g, '_')}.csv`, csv, false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Banner and Outdated Alert */}
      {outdated && (
        <div className="flex items-center justify-between p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-300 text-xs font-sans">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Assumptions have been modified since the last simulation run. Results displayed below are out of date.</span>
          </div>
          <button
            onClick={onRunSimulation}
            disabled={running}
            className="btn-primary text-xs h-7 px-3 bg-amber-600 hover:bg-amber-500"
          >
            Re-Run Now
          </button>
        </div>
      )}

      {/* Main Workspace Grid: Configuration Panel + Results Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Simulation Configuration (4 cols) */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-4">
          <div className="pathwise-card">
            <div className="pathwise-card-header flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-white">Scenario Parameters</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => onAddScenario(false)}
                  disabled={scenarios.length >= 5}
                  className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-white/[0.08] text-[11px] text-slate-300 flex items-center gap-1"
                  title="Add Scenario (up to 5)"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add</span>
                </button>
                <button
                  onClick={() => onAddScenario(true)}
                  disabled={scenarios.length >= 5}
                  className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-white/[0.08] text-[11px] text-slate-300 flex items-center gap-1"
                  title="Duplicate Active Scenario"
                >
                  <Layers className="w-3 h-3" />
                  <span>Duplicate</span>
                </button>
                {scenarios.length > 1 && (
                  <button
                    onClick={() => onRemoveScenario(activeScenario.id)}
                    className="p-1 rounded bg-slate-900 hover:bg-rose-950/60 border border-white/[0.08] text-rose-400"
                    title="Delete Scenario"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Scenario Tabs */}
            <div className="px-4 pt-3 flex gap-1.5 overflow-x-auto border-b border-white/[0.06] pb-2">
              {scenarios.map(s => (
                <button
                  key={s.id}
                  onClick={() => onSelectScenario(s.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
                    s.id === activeScenario.id
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                >
                  {s.name}
                </button>
              ))}
            </div>

            <div className="p-4 space-y-4">
              {/* Scenario Name */}
              <div>
                <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                  Scenario Identifier
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={activeScenario.name}
                  onChange={e => onUpdateScenario(activeScenario.id, { name: e.target.value })}
                  className="input-control font-medium"
                />
              </div>

              {/* SECTION A: Portfolio Parameters */}
              <div className="pt-2 border-t border-white/[0.06] space-y-3">
                <span className="text-[10px] font-bold text-sky-400 tracking-wider uppercase block">
                  A · Portfolio Principal & Cashflows
                </span>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Starting Balance</label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-2 text-slate-400 text-xs">$</span>
                      <input
                        type="number"
                        min="0"
                        max="1000000000"
                        step="1000"
                        value={activeScenario.startingBalance}
                        onChange={e => onUpdateScenario(activeScenario.id, { startingBalance: Number(e.target.value) || 0 })}
                        className="input-control pl-6 font-mono tabular-nums text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Annual Contribution</label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-2 text-slate-400 text-xs">$</span>
                      <input
                        type="number"
                        min="0"
                        max="10000000"
                        step="500"
                        value={activeScenario.annualContribution}
                        onChange={e => onUpdateScenario(activeScenario.id, { annualContribution: Number(e.target.value) || 0 })}
                        className="input-control pl-6 font-mono tabular-nums text-xs"
                      />
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono mt-0.5 block">
                      ≈ ${Math.round(activeScenario.annualContribution / 12).toLocaleString()}/mo
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Accumulation Years</label>
                    <input
                      type="number"
                      min="0"
                      max="60"
                      value={activeScenario.accumulationYears}
                      onChange={e => onUpdateScenario(activeScenario.id, { accumulationYears: Math.min(60, Math.max(0, parseInt(e.target.value) || 0)) })}
                      className="input-control font-mono tabular-nums text-xs"
                    />
                  </div>

                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Contribution Growth</label>
                    <div className="relative">
                      <input
                        type="number"
                        min="-20"
                        max="30"
                        step="0.5"
                        value={activeScenario.contributionGrowthPct}
                        onChange={e => onUpdateScenario(activeScenario.id, { contributionGrowthPct: parseFloat(e.target.value) || 0 })}
                        className="input-control font-mono tabular-nums text-xs pr-6"
                      />
                      <span className="absolute right-2.5 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION B: Market Assumptions */}
              <div className="pt-2 border-t border-white/[0.06] space-y-3">
                <span className="text-[10px] font-bold text-sky-400 tracking-wider uppercase block">
                  B · Market Return & Volatility
                </span>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Expected Return (p.a.)</label>
                    <div className="relative">
                      <input
                        type="number"
                        min="-20"
                        max="50"
                        step="0.25"
                        value={activeScenario.expectedReturnPct}
                        onChange={e => onUpdateScenario(activeScenario.id, { expectedReturnPct: parseFloat(e.target.value) || 0 })}
                        className="input-control font-mono tabular-nums text-xs pr-6 text-emerald-400"
                      />
                      <span className="absolute right-2.5 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Annual Volatility</label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        value={activeScenario.volatilityPct}
                        onChange={e => onUpdateScenario(activeScenario.id, { volatilityPct: parseFloat(e.target.value) || 0 })}
                        className="input-control font-mono tabular-nums text-xs pr-6 text-amber-300"
                      />
                      <span className="absolute right-2.5 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Annual Fee</label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="10"
                        step="0.05"
                        value={activeScenario.annualFeePct}
                        onChange={e => onUpdateScenario(activeScenario.id, { annualFeePct: parseFloat(e.target.value) || 0 })}
                        className="input-control font-mono tabular-nums text-xs pr-6"
                      />
                      <span className="absolute right-2.5 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Average Inflation</label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="20"
                        step="0.1"
                        value={settings.inflationMeanPct}
                        onChange={e => onUpdateSettings({ inflationMeanPct: parseFloat(e.target.value) || 0 })}
                        className="input-control font-mono tabular-nums text-xs pr-6"
                      />
                      <span className="absolute right-2.5 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION C: Simulation Methodology */}
              <div className="pt-2 border-t border-white/[0.06] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-sky-400 tracking-wider uppercase block">
                    C · Statistical Methodology
                  </span>
                  <button
                    onClick={() => setShowMethodologyHelp(!showMethodologyHelp)}
                    className="text-[11px] text-sky-400 hover:text-sky-300 flex items-center gap-1"
                  >
                    <HelpCircle className="w-3 h-3" />
                    <span>Explain</span>
                  </button>
                </div>

                <select
                  value={activeScenario.distribution}
                  onChange={e => onUpdateScenario(activeScenario.id, { distribution: e.target.value as any })}
                  className="input-control font-medium"
                >
                  <option value="lognormal">Lognormal Distribution (Standard)</option>
                  <option value="student-t">Student-t Distribution (Fat Tails / Shocks)</option>
                  <option value="historical-bootstrap" disabled={!activeScenario.historicalReturns?.length}>
                    Historical Bootstrap {activeScenario.historicalReturns?.length ? '(Loaded)' : '(Load in Asset Analysis)'}
                  </option>
                </select>

                {showMethodologyHelp && (
                  <div className="p-3 rounded-lg bg-sky-950/40 border border-sky-500/20 text-xs text-sky-200/90 leading-relaxed space-y-1.5 font-sans">
                    <p>
                      <strong>Lognormal:</strong> Standard continuous geometric Brownian motion. Portfolio cannot drop below -100%. Matches entered arithmetic mean & volatility.
                    </p>
                    <p>
                      <strong>Student-t:</strong> Models market crashes, shocks, and fat-tailed return shocks via degrees of freedom ({activeScenario.degreesOfFreedom || 5} df).
                    </p>
                    <p>
                      <strong>Bootstrap:</strong> Resamples directly from observed historical periodic return bars with replacement.
                    </p>
                  </div>
                )}

                {activeScenario.distribution === 'student-t' && (
                  <div className="p-3 rounded-lg bg-slate-900 border border-white/[0.06] space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">Degrees of Freedom (Fat Tails)</span>
                      <strong className="text-sky-400 font-mono">{activeScenario.degreesOfFreedom || 5}</strong>
                    </div>
                    <input
                      type="range"
                      min="3"
                      max="10"
                      step="1"
                      value={activeScenario.degreesOfFreedom || 5}
                      onChange={e => onUpdateScenario(activeScenario.id, { degreesOfFreedom: parseInt(e.target.value) || 5 })}
                      className="w-full accent-sky-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                      <span>3 (Heavy Tails / Crisis)</span>
                      <span>10 (Near Normal)</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Progressive Disclosure: Advanced Parameters */}
              <div className="pt-2 border-t border-white/[0.06]">
                <button
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <span>Advanced Parameters (Withdrawals, Seed, Target)</span>
                  </span>
                  {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {showAdvanced && (
                  <div className="mt-3 space-y-3 p-3 rounded-lg bg-slate-900/60 border border-white/[0.06]">
                    {/* SECTION E: Withdrawals */}
                    <div>
                      <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block mb-2">
                        E · Retirement & Withdrawal Phase
                      </span>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs text-slate-300 block mb-1">Withdrawal Years</label>
                          <input
                            type="number"
                            min="0"
                            max="60"
                            value={activeScenario.withdrawalYears}
                            onChange={e => onUpdateScenario(activeScenario.id, { withdrawalYears: Math.min(60, Math.max(0, parseInt(e.target.value) || 0)) })}
                            className="input-control font-mono tabular-nums text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-slate-300 block mb-1">Annual Spending ($)</label>
                          <input
                            type="number"
                            min="0"
                            max="5000000"
                            step="1000"
                            value={activeScenario.annualWithdrawalToday}
                            onChange={e => onUpdateScenario(activeScenario.id, { annualWithdrawalToday: Number(e.target.value) || 0 })}
                            className="input-control font-mono tabular-nums text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* SECTION F: Target & Seed */}
                    <div className="pt-2 border-t border-white/[0.06]">
                      <span className="text-[10px] font-bold text-sky-400 uppercase tracking-wider block mb-2">
                        F · Financial Target & Random Seed
                      </span>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs text-slate-300 block mb-1">Target Goal ($ today)</label>
                          <input
                            type="number"
                            min="0"
                            max="1000000000"
                            step="5000"
                            value={settings.targetToday ?? 0}
                            onChange={e => onUpdateSettings({ targetToday: Number(e.target.value) || undefined })}
                            className="input-control font-mono tabular-nums text-xs"
                            placeholder="Optional"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-slate-300 block mb-1">PRNG Seed</label>
                          <input
                            type="number"
                            min="0"
                            max="4294967295"
                            value={settings.seed}
                            onChange={e => onUpdateSettings({ seed: parseInt(e.target.value) || 20260301 })}
                            className="input-control font-mono tabular-nums text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Simulation Counts */}
                    <div className="pt-2 border-t border-white/[0.06]">
                      <label className="text-xs text-slate-300 block mb-1">Simulation Iterations</label>
                      <select
                        value={settings.simulations}
                        onChange={e => onUpdateSettings({ simulations: Number(e.target.value) as any })}
                        className="input-control font-mono text-xs"
                      >
                        <option value="10000">10,000 paths (Rapid)</option>
                        <option value="25000">25,000 paths (Balanced)</option>
                        <option value="50000">50,000 paths (High Precision)</option>
                        <option value="100000">100,000 paths (Institutional Deep Run)</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons: Run Simulation, Cancel, Save */}
              <div className="pt-3 space-y-2">
                {running ? (
                  <button
                    onClick={onCancelSimulation}
                    className="w-full flex items-center justify-center gap-2 h-10 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-all shadow-md"
                  >
                    <X className="w-4 h-4" />
                    <span>Cancel Simulation ({progress?.percent ?? 0}%)</span>
                  </button>
                ) : (
                  <button
                    onClick={onRunSimulation}
                    className="w-full btn-primary h-10 font-bold"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Run Simulation ({settings.simulations.toLocaleString()} paths)</span>
                  </button>
                )}

                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    onClick={onSaveSetup}
                    className="flex-1 btn-secondary text-xs h-8 px-2"
                    title="Save scenario setup in browser"
                  >
                    <Save className="w-3.5 h-3.5 text-slate-400" />
                    <span>Save</span>
                  </button>
                  <button
                    onClick={onShareSetup}
                    className="flex-1 btn-secondary text-xs h-8 px-2"
                    title="Copy shareable link"
                  >
                    <Share2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Share</span>
                  </button>
                  <button
                    onClick={onExportJson}
                    className="flex-1 btn-secondary text-xs h-8 px-2"
                    title="Export JSON configuration"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-400" />
                    <span>JSON</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Analytical Results Dashboard (8 cols) */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-6">
          {/* Results Summary Ribbon */}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="metric-tile border-sky-500/40 bg-sky-950/20" title={`95% Order-Statistic CI: ${formatCurrency(summary.p50CiLow, currency)} – ${formatCurrency(summary.p50CiHigh, currency)}`}>
                <span className="metric-tile-label text-sky-400">
                  {hoveredYear !== null && activeResult ? `Year ${hoveredYear} (P50)` : 'Median Final (P50)'}
                </span>
                <span className="metric-tile-value text-sky-300 font-mono text-xl tabular-nums">
                  {hoveredYear !== null && activeResult ? (
                    <AnimatedMetric value={(adjusted ? activeResult.real.p50[hoveredYear] : activeResult.nominal.p50[hoveredYear]) ?? summary.median} currency={currency} />
                  ) : (
                    <AnimatedMetric value={summary.median} currency={currency} />
                  )}
                </span>
                <span className="metric-tile-sub text-sky-400/80">±{formatCurrency(summary.p50Se, currency, true)} MC SE</span>
              </div>

              <div className="metric-tile" title={`Std Dev: ${formatCurrency(summary.stdDev, currency)}`}>
                <span className="metric-tile-label">
                  {hoveredYear !== null && activeResult ? `Year ${hoveredYear} Mean` : 'Mean (Average)'}
                </span>
                <span className="metric-tile-value text-amber-300 font-mono text-xl tabular-nums">
                  {hoveredYear !== null && activeResult ? (
                    <AnimatedMetric value={(adjusted ? activeResult.real.mean[hoveredYear] : activeResult.nominal.mean[hoveredYear]) ?? summary.mean} currency={currency} />
                  ) : (
                    <AnimatedMetric value={summary.mean} currency={currency} />
                  )}
                </span>
                <span className="metric-tile-sub">±{formatCurrency(summary.meanSe, currency, true)} MC SE</span>
              </div>

              <div className="metric-tile">
                <span className="metric-tile-label text-rose-400">
                  {hoveredYear !== null && activeResult ? `Year ${hoveredYear} (P10)` : 'Downside (P10)'}
                </span>
                <span className="metric-tile-value text-rose-400 font-mono text-xl tabular-nums">
                  {hoveredYear !== null && activeResult ? (
                    <AnimatedMetric value={(adjusted ? activeResult.real.p10[hoveredYear] : activeResult.nominal.p10[hoveredYear]) ?? summary.p10} currency={currency} />
                  ) : (
                    <AnimatedMetric value={summary.p10} currency={currency} />
                  )}
                </span>
                <span className="metric-tile-sub">10th percentile stress</span>
              </div>

              <div className="metric-tile">
                <span className="metric-tile-label text-emerald-400">
                  {hoveredYear !== null && activeResult ? `Year ${hoveredYear} (P90)` : 'Upside (P90)'}
                </span>
                <span className="metric-tile-value text-emerald-400 font-mono text-xl tabular-nums">
                  {hoveredYear !== null && activeResult ? (
                    <AnimatedMetric value={(adjusted ? activeResult.real.p90[hoveredYear] : activeResult.nominal.p90[hoveredYear]) ?? summary.p90} currency={currency} />
                  ) : (
                    <AnimatedMetric value={summary.p90} currency={currency} />
                  )}
                </span>
                <span className="metric-tile-sub">90th percentile bull</span>
              </div>

              <div className="metric-tile">
                <span className="metric-tile-label">Target Reach</span>
                <span className="metric-tile-value text-emerald-300 font-mono text-xl tabular-nums">
                  {summary.targetProbability !== null ? `${summary.targetProbability.toFixed(0)}%` : 'No Target'}
                </span>
                <span className="metric-tile-sub">
                  {settings.targetToday ? formatCurrency(settings.targetToday, currency, true) : 'Not configured'}
                </span>
              </div>

              <div className="metric-tile">
                <span className="metric-tile-label text-rose-400">Depletion Risk</span>
                <span className={`metric-tile-value font-mono text-xl tabular-nums ${summary.depletionProbability > 5 ? 'text-rose-400' : 'text-slate-300'}`}>
                  {summary.depletionProbability.toFixed(1)}%
                </span>
                <span className="metric-tile-sub">Zero balance probability</span>
              </div>
            </div>
          )}

          {/* Monte Carlo Fan Chart Card */}
          <div className="pathwise-card">
            <div className="pathwise-card-header flex-wrap gap-4">
              <div>
                <h3 className="text-base font-semibold text-white font-sans flex items-center gap-2">
                  <span>Simulated Trajectory Envelope</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-sky-950 text-sky-400 border border-sky-800/40 font-mono">
                    {activeScenario.name} · {activeScenario.accumulationYears + activeScenario.withdrawalYears} Yrs
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Hover or drag across the timeline to scrub percentile distributions at each observation year.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="segmented-group">
                  <button
                    onClick={() => onUpdateSettings({ inflationAdjusted: false })}
                    className={`segmented-btn ${!adjusted ? 'active' : ''}`}
                  >
                    Nominal
                  </button>
                  <button
                    onClick={() => onUpdateSettings({ inflationAdjusted: true })}
                    className={`segmented-btn ${adjusted ? 'active' : ''}`}
                  >
                    Real ($ Today)
                  </button>
                </div>
              </div>
            </div>

            <div className="pathwise-card-body">
              {activeResult ? (
                <InteractiveFanChart
                  result={activeResult}
                  adjusted={adjusted}
                  target={settings.targetToday}
                  currency={currency}
                  height={380}
                  hoveredYearExternal={hoveredYear}
                  onYearHover={setHoveredYear}
                  onOpen3D={mode => {
                    setThreeMode(mode ?? 'surface')
                    setThreeOpen(true)
                  }}
                />
              ) : (
                <div className="py-20 text-center space-y-3">
                  <BarChart3 className="w-10 h-10 mx-auto text-slate-600 animate-pulse" />
                  <div className="text-sm font-semibold text-slate-300">Ready to Compute Simulation</div>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Click &quot;Run Simulation&quot; in the left parameter panel to step through {settings.simulations.toLocaleString()} market paths.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Outcome Distribution Histogram */}
          {activeResult && (
            <div className="pathwise-card">
              <div className="pathwise-card-header flex-wrap gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">Final Value Outcome Distribution</h3>
                  <p className="text-xs text-slate-400">
                    Density histogram across all {activeResult.finalNominal.length.toLocaleString()} simulated paths at year {activeResult.horizon}.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Export:</span>
                  <select
                    value={exportFormat}
                    onChange={e => setExportFormat(e.target.value as any)}
                    className="input-control text-xs h-7 py-0 w-auto"
                  >
                    <option value="timeSeries">Time-Series Percentiles (PowerBI/Tableau)</option>
                    <option value="distribution">Raw Outcome Samples (PowerBI/Tableau)</option>
                  </select>
                  <button
                    onClick={handleDownloadPowerBi}
                    className="btn-secondary text-xs h-7 px-3 bg-emerald-950/40 border-emerald-500/30 text-emerald-300 hover:bg-emerald-900/50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Download CSV</span>
                  </button>
                </div>
              </div>

              <div className="pathwise-card-body">
                <InteractiveHistogram
                  finalValues={adjusted ? activeResult.finalReal : activeResult.finalNominal}
                  target={settings.targetToday}
                  currency={currency}
                  height={220}
                  onOpen3D={() => {
                    setThreeMode('forest')
                    setThreeOpen(true)
                  }}
                />
              </div>
            </div>
          )}

          {/* AI Quantitative Portfolio Commentary */}
          <AiAnalystPanel
            scenarios={scenarios}
            settings={settings}
            results={results}
            adjusted={adjusted}
            currency={currency}
          />

          {/* Statistical Transparency & Risk Analysis Grid */}
          {activeResult && summary && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-white/[0.06] space-y-2">
                <h4 className="text-xs font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-sky-400" />
                  <span>Dispersion &amp; Risk Statistics</span>
                </h4>
                <div className="space-y-1.5 text-xs font-mono text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Median 95% Order-Stat CI:</span>
                    <strong className="text-sky-300">{formatCurrency(summary.p50CiLow, currency, true)} – {formatCurrency(summary.p50CiHigh, currency, true)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Interquartile / 80% Spread:</span>
                    <strong className="text-white">{formatCurrency(summary.iqr, currency, true)} / {formatCurrency(summary.p90 - summary.p10, currency, true)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Prob. End &lt; Real Invested:</span>
                    <strong className={summary.belowRealInvestedProbability > 15 ? 'text-amber-300' : 'text-emerald-400'}>{summary.belowRealInvestedProbability.toFixed(1)}%</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Median Ann. TWR / Max TW DD:</span>
                    <strong className="text-white">{summary.medianTwr.toFixed(2)}% / {summary.medianMaxDd.toFixed(1)}%</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Total Contributed Principal:</span>
                    <strong className="text-sky-300">{formatCurrency(summary.contributed, currency, true)}</strong>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/60 border border-white/[0.06] space-y-2">
                <h4 className="text-xs font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                  <span>Model Invariant &amp; Methodology Check</span>
                </h4>
                <div className="space-y-1 text-xs text-slate-400 font-sans leading-relaxed">
                  <p>
                    Engine: <strong className="text-slate-200">{activeScenario.distribution.toUpperCase()}</strong> · PRNG: <strong className="text-slate-200">xoshiro128** (CRN)</strong> · Seed: <strong className="text-slate-200">{settings.seed}</strong>
                  </p>
                  <p>
                    Compounded annual arithmetic return net of {activeScenario.annualFeePct}% fees: <strong className="text-slate-200">{(activeScenario.expectedReturnPct - activeScenario.annualFeePct).toFixed(2)}%</strong> · Float64 + Kahan summation.
                  </p>
                  <p className="text-[11px] text-slate-500 pt-1">
                    Simulations represent hypothetical mathematical models and are not guarantees of future performance.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {threeOpen && results && (
        <ThreeViewer
          open={threeOpen}
          initialMode={threeMode}
          runResult={results}
          scenarios={scenarios}
          activeScenarioId={activeScenario.id}
          adjusted={adjusted}
          settings={settings}
          currency={currency}
          onClose={() => setThreeOpen(false)}
        />
      )}
    </div>
  )
}
