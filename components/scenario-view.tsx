'use client'

import React, { useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart2,
  Check,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  Play,
  Scale,
  Sparkles,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'
import { ScenarioComparisonChart } from './scenario-comparison-chart'
import { formatCurrency } from './interactive-fan-chart'
import { AiAnalystPanel } from './ai-analyst-panel'
import { generatePowerBiTableauTimeSeriesCsv, downloadCsvFile } from '@/lib/export-utils'

const ThreeViewer = dynamic(() => import('./three-viewer').then(m => m.ThreeViewer), {
  ssr: false,
})

interface ScenarioViewProps {
  scenarios: Scenario[]
  settings: GlobalSettings
  results: RunResult | null
  running: boolean
  currency: string
  onSelectScenario: (id: string) => void
  onAddScenario: (duplicate?: boolean) => void
  onRunSimulation: () => void
  onNavigate: (view: string) => void
}

export function ScenarioView({
  scenarios,
  settings,
  results,
  running,
  currency,
  onSelectScenario,
  onAddScenario,
  onRunSimulation,
  onNavigate,
}: ScenarioViewProps) {
  const [adjusted, setAdjusted] = useState(settings.inflationAdjusted)
  const [threeOpen, setThreeOpen] = useState(false)

  // Side-by-side scenario metric comparisons
  const comparisonData = React.useMemo(() => {
    return scenarios.map((scenario, idx) => {
      const res = results?.scenarios.find(r => r.scenarioId === scenario.id)
      const bands = res ? (adjusted ? res.real : res.nominal) : null
      const median = bands ? (bands.p50[bands.p50.length - 1] ?? 0) : null
      const p10 = bands ? (bands.p10[bands.p10.length - 1] ?? 0) : null
      const p90 = bands ? (bands.p90[bands.p90.length - 1] ?? 0) : null
      const mean = bands ? (bands.mean[bands.mean.length - 1] ?? 0) : null

      let targetProbability: number | null = null
      if (res && settings.targetToday) {
        const finals = adjusted ? res.finalReal : res.finalNominal
        let count = 0
        for (let i = 0; i < finals.length; i++) {
          if (finals[i] >= settings.targetToday) count++
        }
        targetProbability = (count / finals.length) * 100
      }

      let depletionRisk = 0
      if (res && res.depletionYears && res.depletionYears.length > 0) {
        let count = 0
        for (let i = 0; i < res.depletionYears.length; i++) {
          if (res.depletionYears[i] > 0) count++
        }
        depletionRisk = (count / res.depletionYears.length) * 100
      }

      const stats = res ? (adjusted ? res.realStats : res.nominalStats) : null
      const p50Se = stats ? (stats.p50Se[stats.p50Se.length - 1] ?? 0) : null
      const probBelowRealInvested = res ? res.probBelowRealInvested * 100 : null

      return {
        scenario,
        index: idx,
        median,
        p10,
        p90,
        mean,
        p50Se,
        probBelowRealInvested,
        targetProbability,
        depletionRisk,
        horizon: scenario.accumulationYears + scenario.withdrawalYears,
      }
    })
  }, [scenarios, results, adjusted, settings.targetToday])

  const handleExportPowerBi = () => {
    if (!results) return
    const csv = generatePowerBiTableauTimeSeriesCsv(results, scenarios)
    downloadCsvFile('pathwise_scenarios_comparison_powerbi.csv', csv)
  }

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
            <Layers className="w-5 h-5 text-sky-400" />
            <span>Scenario Analysis & Stress Comparison</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Evaluate tradeoffs across return targets, volatility profiles, and withdrawal stress tests.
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
              Real ($ Today)
            </button>
          </div>

          {results && (
            <button
              onClick={handleExportPowerBi}
              className="btn-secondary text-xs h-8 px-3"
              title="Download comparison dataset for PowerBI / Tableau"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span>Export PowerBI</span>
            </button>
          )}

          <button
            onClick={() => onAddScenario(true)}
            disabled={scenarios.length >= 5}
            className="btn-secondary text-xs h-8 px-3"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Scenario</span>
          </button>

          <button
            onClick={onRunSimulation}
            disabled={running}
            className="btn-primary text-xs h-8 px-3"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{running ? 'Simulating…' : 'Re-Run All'}</span>
          </button>
        </div>
      </div>

      {/* Main Multi-Scenario Overlay Chart */}
      <div className="pathwise-card">
        <div className="pathwise-card-header">
          <div>
            <h3 className="text-sm font-semibold text-white">Overlapping Projection Trajectories</h3>
            <p className="text-xs text-slate-400">
              Solid lines indicate median (P50) paths; shaded ribbons represent 10th to 90th percentile ranges.
            </p>
          </div>
        </div>

        <div className="pathwise-card-body">
          {results && results.scenarios.length > 0 ? (
            <ScenarioComparisonChart
              runResult={results}
              scenarios={scenarios}
              adjusted={adjusted}
              currency={currency}
              height={380}
              onOpen3D={() => setThreeOpen(true)}
            />
          ) : (
            <div className="py-20 text-center space-y-3">
              <Layers className="w-10 h-10 mx-auto text-slate-600 animate-pulse" />
              <div className="text-sm font-semibold text-slate-300">No Simulation Data Available</div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Run a simulation in the simulator to generate multi-scenario projection ribbons.
              </p>
              <button onClick={onRunSimulation} className="btn-primary text-xs">
                Run Simulation Now
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Side-by-Side Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {comparisonData.map(({ scenario, median, p10, p90, targetProbability, depletionRisk, horizon, index }) => (
          <div
            key={scenario.id}
            className="pathwise-card p-4 space-y-3 border-t-4"
            style={{
              borderTopColor: ['#0ea5e9', '#10b981', '#f59e0b', '#a855f7', '#f43f5e'][index % 5],
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white text-sm truncate">{scenario.name}</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-white/[0.06]">
                {horizon} Yrs
              </span>
            </div>

            <div className="space-y-1.5 text-xs font-mono">
              <div className="flex justify-between">
                <span className="text-slate-400">Principal:</span>
                <span className="text-white tabular-nums">{formatCurrency(scenario.startingBalance, currency, true)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Annual Return:</span>
                <span className="text-emerald-400 font-semibold">{scenario.expectedReturnPct.toFixed(1)}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Volatility:</span>
                <span className="text-amber-300 font-semibold">{scenario.volatilityPct.toFixed(1)}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Annual Fee:</span>
                <span className="text-slate-300">{scenario.annualFeePct.toFixed(2)}%</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-white/[0.06]">
                <span className="text-sky-400 font-medium font-sans">Median Final:</span>
                <strong className="text-sky-300 font-bold tabular-nums">
                  {median !== null ? formatCurrency(median, currency, true) : 'Pending'}
                </strong>
              </div>
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>10th (Stress):</span>
                <span className="text-rose-400 tabular-nums">
                  {p10 !== null ? formatCurrency(p10, currency, true) : '—'}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>90th (Bull):</span>
                <span className="text-emerald-400 tabular-nums">
                  {p90 !== null ? formatCurrency(p90, currency, true) : '—'}
                </span>
              </div>
              {settings.targetToday && (
                <div className="flex justify-between text-[11px] pt-1 border-t border-white/[0.06]">
                  <span className="text-slate-400 font-sans">Target Probability:</span>
                  <strong className="text-emerald-400 font-bold">
                    {targetProbability !== null ? `${targetProbability.toFixed(0)}%` : '—'}
                  </strong>
                </div>
              )}
            </div>

            <button
              onClick={() => {
                onSelectScenario(scenario.id)
                onNavigate('simulator')
              }}
              className="w-full mt-2 py-1.5 rounded bg-slate-900/80 hover:bg-slate-800 text-[11px] font-semibold text-sky-400 border border-white/[0.06] text-center transition-all block"
            >
              Open in Simulator
            </button>
          </div>
        ))}
      </div>

      {/* Comprehensive Comparison Matrix Table */}
      <div className="pathwise-card overflow-hidden">
        <div className="pathwise-card-header">
          <h3 className="text-sm font-semibold text-white">Comparative Quantitative Matrix</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-sans">
            <thead>
              <tr className="border-b border-white/[0.08] bg-slate-950/60 text-slate-400 text-[11px] font-semibold">
                <th className="py-3 px-4">Metric / Parameter</th>
                {comparisonData.map(({ scenario, index }) => (
                  <th key={scenario.id} className="py-3 px-4 text-right font-mono text-white">
                    <span
                      className="inline-block w-2 h-2 rounded-full mr-1.5"
                      style={{ backgroundColor: ['#0ea5e9', '#10b981', '#f59e0b', '#a855f7', '#f43f5e'][index % 5] }}
                    />
                    {scenario.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] font-mono text-slate-300">
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Starting Balance</td>
                {comparisonData.map(({ scenario }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right tabular-nums">
                    {formatCurrency(scenario.startingBalance, currency)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Annual Contribution</td>
                {comparisonData.map(({ scenario }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right tabular-nums">
                    {formatCurrency(scenario.annualContribution, currency)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Expected Annual Return</td>
                {comparisonData.map(({ scenario }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-emerald-400 font-semibold tabular-nums">
                    {scenario.expectedReturnPct.toFixed(2)}%
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Annual Volatility</td>
                {comparisonData.map(({ scenario }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-amber-300 font-semibold tabular-nums">
                    {scenario.volatilityPct.toFixed(2)}%
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Distribution Model</td>
                {comparisonData.map(({ scenario }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right capitalize text-slate-300">
                    {scenario.distribution}
                  </td>
                ))}
              </tr>
              <tr className="bg-sky-950/20 font-semibold">
                <td className="py-3 px-4 font-sans text-sky-400">Median Final Value (P50)</td>
                {comparisonData.map(({ scenario, median }) => (
                  <td key={scenario.id} className="py-3 px-4 text-right text-sky-300 font-bold tabular-nums">
                    {median !== null ? formatCurrency(median, currency) : 'N/A'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">10th Percentile (Stress Downside)</td>
                {comparisonData.map(({ scenario, p10 }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-rose-400 tabular-nums">
                    {p10 !== null ? formatCurrency(p10, currency) : 'N/A'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">90th Percentile (Bull Upside)</td>
                {comparisonData.map(({ scenario, p90 }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-emerald-400 tabular-nums">
                    {p90 !== null ? formatCurrency(p90, currency) : 'N/A'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Target Achievement Probability</td>
                {comparisonData.map(({ scenario, targetProbability }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-emerald-300 font-bold tabular-nums">
                    {targetProbability !== null ? `${targetProbability.toFixed(1)}%` : 'No Target'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Early Depletion Risk</td>
                {comparisonData.map(({ scenario, depletionRisk }) => (
                  <td key={scenario.id} className={`py-2.5 px-4 text-right tabular-nums ${depletionRisk > 5 ? 'text-rose-400 font-bold' : 'text-slate-400'}`}>
                    {depletionRisk.toFixed(1)}%
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Prob. End &lt; Real Invested</td>
                {comparisonData.map(({ scenario, probBelowRealInvested }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-slate-300 tabular-nums">
                    {probBelowRealInvested !== null ? `${probBelowRealInvested.toFixed(1)}%` : 'N/A'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-sans text-slate-400">Median MC Standard Error</td>
                {comparisonData.map(({ scenario, p50Se }) => (
                  <td key={scenario.id} className="py-2.5 px-4 text-right text-slate-400 tabular-nums">
                    {p50Se !== null ? `±${formatCurrency(p50Se, currency, true)}` : 'N/A'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <AiAnalystPanel
        scenarios={scenarios}
        settings={settings}
        results={results}
        adjusted={adjusted}
        currency={currency}
      />

      {threeOpen && results && (
        <ThreeViewer
          open={threeOpen}
          initialMode="ribbons"
          runResult={results}
          scenarios={scenarios}
          activeScenarioId={scenarios[0]?.id ?? ''}
          adjusted={adjusted}
          settings={settings}
          currency={currency}
          onClose={() => setThreeOpen(false)}
        />
      )}
    </div>
  )
}
