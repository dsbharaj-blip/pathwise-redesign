'use client'

import React, { useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Compass,
  FileSpreadsheet,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'
import { InteractiveFanChart, formatCurrency } from './interactive-fan-chart'
import { generatePowerBiTableauTimeSeriesCsv, downloadCsvFile } from '@/lib/export-utils'
import type { ThreeViewerMode } from './three-viewer'

const ThreeViewer = dynamic(() => import('./three-viewer').then(m => m.ThreeViewer), {
  ssr: false,
})

interface OverviewViewProps {
  scenarios: Scenario[]
  settings: GlobalSettings
  results: RunResult | null
  running: boolean
  currency: string
  onNavigate: (view: string) => void
  onRunSimulation: () => void
  onLoadPreset: (presetName: string) => void
}

export function OverviewView({
  scenarios,
  settings,
  results,
  running,
  currency,
  onNavigate,
  onRunSimulation,
  onLoadPreset,
}: OverviewViewProps) {
  const [adjusted, setAdjusted] = useState(settings.inflationAdjusted)
  const [threeOpen, setThreeOpen] = useState(false)
  const [threeMode, setThreeMode] = useState<ThreeViewerMode>('surface')

  const activeScenario = scenarios[0]
  const activeResult = results?.scenarios[0]

  const metrics = React.useMemo(() => {
    const startBal = activeScenario.startingBalance
    const expectedReturn = activeScenario.expectedReturnPct
    const vol = activeScenario.volatilityPct
    const horizon = activeScenario.accumulationYears + activeScenario.withdrawalYears

    if (activeResult) {
      const bands = adjusted ? activeResult.real : activeResult.nominal
      const stats = adjusted ? activeResult.realStats : activeResult.nominalStats
      const lastYr = bands.p50.length - 1
      const median = bands.p50[lastYr] ?? 0
      const p10 = bands.p10[lastYr] ?? 0
      const p90 = bands.p90[lastYr] ?? 0
      const p50Se = stats?.p50Se[lastYr] ?? 0

      // Target chance
      let targetChance: number | null = null
      if (settings.targetToday !== undefined && settings.targetToday > 0) {
        let count = 0
        const finals = adjusted ? activeResult.finalReal : activeResult.finalNominal
        for (let i = 0; i < finals.length; i++) {
          if (finals[i] >= settings.targetToday) count++
        }
        targetChance = (count / finals.length) * 100
      }

      // Max stress drawdown across simulated paths (median to p10 spread)
      const stressDrawdown = p90 > 0 ? -((p90 - p10) / p90) * 100 : -25

      return {
        startBal,
        median,
        p10,
        p90,
        p50Se,
        expectedReturn,
        vol,
        targetChance,
        stressDrawdown,
        horizon,
      }
    }

    // Default pre-run estimates based on active scenario parameters
    return {
      startBal,
      median: startBal * Math.pow(1 + expectedReturn / 100, horizon) + (activeScenario.annualContribution * horizon * 0.7),
      p10: startBal * Math.pow(1 + Math.max(-0.02, (expectedReturn - vol) / 100), horizon),
      p90: startBal * Math.pow(1 + (expectedReturn + vol) / 100, horizon) * 1.5,
      p50Se: 0,
      expectedReturn,
      vol,
      targetChance: settings.targetToday ? 68 : null,
      stressDrawdown: -vol * 1.8,
      horizon,
    }
  }, [activeScenario, activeResult, adjusted, settings.targetToday])

  const handleQuickExportPowerBi = () => {
    if (!results) return
    const csv = generatePowerBiTableauTimeSeriesCsv(results, scenarios)
    downloadCsvFile('pathwise_overview_simulation_powerbi.csv', csv)
  }

  return (
    <div className="space-y-6">
      {/* Editorial Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900/90 to-slate-950 border border-white/[0.08] p-6 lg:p-8">
        <div className="relative z-10 max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-sky-400 font-semibold tracking-wide uppercase">
            <Compass className="w-4 h-4 text-sky-400" />
            <span>Pathwise Probabilistic Laboratory</span>
          </div>

          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white font-sans text-balance">
            Understand the possibilities behind your portfolio.
          </h1>

          <p className="text-sm sm:text-base text-slate-300 font-sans leading-relaxed">
            Explore thousands of potential financial futures. Make decisions with probabilities, not predictions.
          </p>

          <div className="pt-3 flex flex-wrap items-center gap-3">
            <button
              onClick={() => onNavigate('simulator')}
              className="btn-primary"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>New Simulation</span>
            </button>

            <button
              onClick={() => onNavigate('assets')}
              className="btn-secondary"
            >
              <TrendingUp className="w-4 h-4 text-sky-400" />
              <span>Explore Portfolio Analytics</span>
            </button>

            {results && (
              <button
                onClick={handleQuickExportPowerBi}
                className="btn-secondary text-xs"
                title="Download formatted dataset for PowerBI and Tableau"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span>Export for PowerBI / Tableau</span>
              </button>
            )}
          </div>
        </div>

        {/* Subtle decorative background ambient glow */}
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-sky-500/10 to-transparent pointer-events-none" />
      </div>

      {/* Institutional Metric Cards Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="metric-tile">
          <div className="metric-tile-label">
            <span>Starting Value</span>
            <BarChart3 className="w-3.5 h-3.5 text-slate-500" />
          </div>
          <div className="metric-tile-value tabular-nums">
            {formatCurrency(metrics.startBal, currency, true)}
          </div>
          <span className="metric-tile-sub">Initial portfolio principal</span>
        </div>

        <div className="metric-tile border-sky-500/30 bg-sky-950/20">
          <div className="metric-tile-label text-sky-400">
            <span>Median Projected</span>
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <div className="metric-tile-value text-sky-300 tabular-nums">
            {formatCurrency(metrics.median, currency, true)}
          </div>
          <span className="metric-tile-sub text-sky-400/70">
            P50 ({metrics.horizon} yrs{metrics.p50Se > 0 ? ` · ±${formatCurrency(metrics.p50Se, currency, true)}` : ''})
          </span>
        </div>

        <div className="metric-tile">
          <div className="metric-tile-label">
            <span>Target Probability</span>
            <Activity className="w-3.5 h-3.5 text-slate-500" />
          </div>
          <div className="metric-tile-value text-emerald-400 tabular-nums">
            {metrics.targetChance !== null ? `${metrics.targetChance.toFixed(0)}%` : 'No Target'}
          </div>
          <span className="metric-tile-sub">
            {settings.targetToday ? `Target: ${formatCurrency(settings.targetToday, currency, true)}` : 'Set target in simulator'}
          </span>
        </div>

        <div className="metric-tile">
          <div className="metric-tile-label">
            <span>Expected Return</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="metric-tile-value text-emerald-400 tabular-nums">
            {metrics.expectedReturn.toFixed(1)}%
          </div>
          <span className="metric-tile-sub">Annual arithmetic mean</span>
        </div>

        <div className="metric-tile">
          <div className="metric-tile-label">
            <span>Annual Volatility</span>
            <Activity className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="metric-tile-value text-amber-300 tabular-nums">
            {metrics.vol.toFixed(1)}%
          </div>
          <span className="metric-tile-sub">Simulated annual standard deviation</span>
        </div>

        <div className="metric-tile">
          <div className="metric-tile-label">
            <span>Model Downside</span>
            <ArrowDownRight className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="metric-tile-value text-rose-400 tabular-nums">
            {metrics.stressDrawdown.toFixed(1)}%
          </div>
          <span className="metric-tile-sub">10th percentile stress tail</span>
        </div>
      </div>

      {/* Main Portfolio Projection Area */}
      <div className="pathwise-card">
        <div className="pathwise-card-header flex-wrap gap-4">
          <div>
            <h2 className="text-base font-semibold text-white font-sans flex items-center gap-2">
              <span>Probabilistic Growth Envelope</span>
              {results && (
                <span className="text-xs px-2 py-0.5 rounded bg-sky-950 text-sky-400 border border-sky-800/50 font-mono">
                  {results.simulations.toLocaleString()} paths computed
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Shaded fan ribbons illustrate the 10th to 90th percentile bounds. Move cursor along the timeline to scrub outcomes.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="segmented-group">
              <button
                onClick={() => setAdjusted(false)}
                className={`segmented-btn ${!adjusted ? 'active' : ''}`}
              >
                Nominal
              </button>
              <button
                onClick={() => setAdjusted(true)}
                className={`segmented-btn ${adjusted ? 'active' : ''}`}
              >
                Inflation-Adjusted
              </button>
            </div>

            <button
              onClick={onRunSimulation}
              disabled={running}
              className="btn-primary text-xs h-8 px-3"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
              <span>{running ? 'Simulating…' : 'Re-Run'}</span>
            </button>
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
              onOpen3D={mode => {
                setThreeMode(mode ?? 'surface')
                setThreeOpen(true)
              }}
            />
          ) : (
            <div className="py-16 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-full bg-sky-950/60 border border-sky-500/30 flex items-center justify-center text-sky-400">
                <Compass className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">No Simulation Executed Yet</h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
                  Run a Monte Carlo simulation to compute up to 100,000 probabilistic paths and unveil your portfolio range.
                </p>
              </div>
              <button onClick={onRunSimulation} className="btn-primary">
                <Play className="w-4 h-4 fill-current" />
                <span>Run First Simulation</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Quick Start Presets & Activity Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 pathwise-card">
          <div className="pathwise-card-header">
            <div>
              <h3 className="text-sm font-semibold text-white">Curated Financial Presets</h3>
              <p className="text-xs text-slate-400">Instant realistic configurations to model common wealth horizons.</p>
            </div>
          </div>
          <div className="pathwise-card-body grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div
              onClick={() => onLoadPreset('balanced')}
              className="p-4 rounded-xl bg-slate-900/60 border border-white/[0.06] hover:border-sky-500/50 hover:bg-slate-900 transition-all cursor-pointer space-y-2 group"
            >
              <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                <span className="font-sans font-semibold text-white group-hover:text-sky-400">Global 60/40</span>
                <span>20 Yrs</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Balanced asset allocation. $25k start, $6k/yr contributions, 7.5% return, 12% vol.
              </p>
              <div className="pt-2 flex items-center text-xs font-semibold text-sky-400 gap-1">
                <span>Load Preset</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </div>

            <div
              onClick={() => onLoadPreset('aggressive')}
              className="p-4 rounded-xl bg-slate-900/60 border border-white/[0.06] hover:border-emerald-500/50 hover:bg-slate-900 transition-all cursor-pointer space-y-2 group"
            >
              <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                <span className="font-sans font-semibold text-white group-hover:text-emerald-400">All-Equity Growth</span>
                <span>30 Yrs</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                High-growth horizon. $10k start, $10k/yr contributions, 9.5% return, 18% vol with fat tails.
              </p>
              <div className="pt-2 flex items-center text-xs font-semibold text-emerald-400 gap-1">
                <span>Load Preset</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </div>

            <div
              onClick={() => onLoadPreset('retirement')}
              className="p-4 rounded-xl bg-slate-900/60 border border-white/[0.06] hover:border-amber-500/50 hover:bg-slate-900 transition-all cursor-pointer space-y-2 group"
            >
              <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                <span className="font-sans font-semibold text-white group-hover:text-amber-400">Retirement Decumulation</span>
                <span>25 Yrs</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Drawdown stress test. $750k start, $36k/yr withdrawal indexed to inflation, 6% return.
              </p>
              <div className="pt-2 flex items-center text-xs font-semibold text-amber-400 gap-1">
                <span>Load Preset</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>
        </div>

        {/* Quick Nav & Capabilities Box */}
        <div className="pathwise-card">
          <div className="pathwise-card-header">
            <div>
              <h3 className="text-sm font-semibold text-white">Platform Modules</h3>
              <p className="text-xs text-slate-400">Fast access to analytics workspaces.</p>
            </div>
          </div>
          <div className="pathwise-card-body space-y-2.5">
            <button
              onClick={() => onNavigate('simulator')}
              className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-900/60 border border-white/[0.06] hover:border-sky-500/40 text-left transition-all"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-sky-950 flex items-center justify-center text-sky-400">
                  <Play className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white">Portfolio Simulator</div>
                  <div className="text-[11px] text-slate-400">Configure parameters & distributions</div>
                </div>
              </div>
              <ArrowUpRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => onNavigate('scenarios')}
              className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-900/60 border border-white/[0.06] hover:border-sky-500/40 text-left transition-all"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-950 flex items-center justify-center text-emerald-400">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white">Scenario Analysis</div>
                  <div className="text-[11px] text-slate-400">Compare Conservative vs Aggressive</div>
                </div>
              </div>
              <ArrowUpRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => onNavigate('assets')}
              className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-900/60 border border-white/[0.06] hover:border-sky-500/40 text-left transition-all"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-950 flex items-center justify-center text-indigo-400">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white">Asset & ETF Analysis</div>
                  <div className="text-[11px] text-slate-400">CSV upload, ticker lookup & Sharpe</div>
                </div>
              </div>
              <ArrowUpRight className="w-4 h-4 text-slate-500" />
            </button>
          </div>
        </div>
      </div>

      {threeOpen && results && (
        <ThreeViewer
          open={threeOpen}
          initialMode={threeMode}
          runResult={results}
          scenarios={scenarios}
          activeScenarioId={activeScenario?.id ?? ''}
          adjusted={adjusted}
          settings={settings}
          currency={currency}
          onClose={() => setThreeOpen(false)}
        />
      )}
    </div>
  )
}
