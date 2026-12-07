'use client'

import React, { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  Printer,
  Share2,
  ShieldCheck,
  Table,
  X,
} from 'lucide-react'
import {
  EXCEL_MAX_ROWS,
  estimateExportRowCounts,
  parseProjectionStartDate,
  type ExportManifest,
  type ExportProgress,
} from '@/lib/bi-export'
import { startBiExportWorkerTask, type BiExportTaskHandle } from '@/lib/export-client'
import {
  downloadBlobFile,
  downloadCsvFile,
  generatePowerBiTableauDistributionCsv,
  generatePowerBiTableauTimeSeriesCsv,
} from '@/lib/export-utils'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'
import { formatCurrency } from './interactive-fan-chart'
import { VirtualTable, type VirtualColumn } from './virtual-table'

interface ReportsExportViewProps {
  scenarios: Scenario[]
  settings: GlobalSettings
  results: RunResult | null
  currency: string
  onNavigate: (view: string) => void
}

const DAX_SNIPPET = `Median Terminal Real Wealth =
CALCULATE(
    MAX(pathwise_timeseries[real_p50]),
    FILTER(
        pathwise_timeseries,
        pathwise_timeseries[year] = MAX(pathwise_scenarios[horizon_years])
    )
)

Scenario Depletion Rate =
AVERAGE(pathwise_path_outcomes[depleted_flag])`

const TABLEAU_SNIPPET = `// Fan Band Midline (Real or Nominal parameter switch)
IF [P_Inflation_Mode] = "Real" THEN [real_p50] ELSE [nominal_p50] END

// 95% Order-Statistic Confidence Interval Width
[real_p50_ci_high] - [real_p50_ci_low]`

export function ReportsExportView({
  scenarios,
  settings,
  results,
  currency,
}: ReportsExportViewProps) {
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedGuide, setCopiedGuide] = useState<'dax' | 'tableau' | null>(null)
  const [includeBom, setIncludeBom] = useState(false)
  const [projectionStartDate, setProjectionStartDate] = useState(() =>
    parseProjectionStartDate(settings.projectionStartDate),
  )
  const [outcomeLimit, setOutcomeLimit] = useState<number | 'all'>('all')
  const [sampleCount, setSampleCount] = useState(25)
  const [compressLevel, setCompressLevel] = useState<0 | 1 | 6>(1)
  const [exportingZip, setExportingZip] = useState(false)
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null)
  const [lastManifest, setLastManifest] = useState<ExportManifest | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [showBiGuide, setShowBiGuide] = useState(true)
  const [showOutcomePreview, setShowOutcomePreview] = useState(false)

  const taskRef = useRef<BiExportTaskHandle | null>(null)

  const activeScenario = scenarios[0]
  const activeResult = results?.scenarios[0]

  const virtualOutcomeRows = useMemo(() => {
    if (!showOutcomePreview || !activeResult) return []
    const len = activeResult.finalNominal.length
    const rows: {
      pathIndex: number
      finalNominal: number
      finalReal: number
      twr: number
      maxDd: number
      depletionYear: number
    }[] = new Array(len)
    for (let i = 0; i < len; i++) {
      rows[i] = {
        pathIndex: i,
        finalNominal: activeResult.finalNominal[i],
        finalReal: activeResult.finalReal[i],
        twr: activeResult.annualizedTWR[i],
        maxDd: activeResult.maxDrawdownTW[i],
        depletionYear: activeResult.depletionYears[i],
      }
    }
    return rows
  }, [showOutcomePreview, activeResult])

  const virtualOutcomeCols = useMemo<VirtualColumn<{
    pathIndex: number
    finalNominal: number
    finalReal: number
    twr: number
    maxDd: number
    depletionYear: number
  }>[]>(
    () => [
      { key: 'path', header: 'Path #', render: r => `#${r.pathIndex}` },
      { key: 'nom', header: 'Final Nominal', align: 'right', render: r => formatCurrency(r.finalNominal, currency) },
      { key: 'real', header: 'Final Real', align: 'right', render: r => formatCurrency(r.finalReal, currency) },
      { key: 'twr', header: 'Ann. TWR', align: 'right', render: r => `${(r.twr * 100).toFixed(2)}%` },
      { key: 'dd', header: 'Max TW DD', align: 'right', render: r => `${(r.maxDd * 100).toFixed(1)}%` },
      { key: 'dep', header: 'Depletion Yr', align: 'right', render: r => (r.depletionYear > 0 ? `Yr ${r.depletionYear}` : '—') },
    ],
    [currency],
  )

  const rowEstimates = useMemo(() => {
    if (!results) return null
    return estimateExportRowCounts(results, {
      outcomeMaxPathsPerScenario: outcomeLimit,
      samplePathsPerScenario: sampleCount,
      includeGrid: true,
      includeOutcomes: true,
      includeSamplePaths: true,
    })
  }, [results, outcomeLimit, sampleCount])

  const handleDownloadZipBundle = async () => {
    if (!results || exportingZip) return
    setExportError(null)
    setExportingZip(true)
    setExportProgress({ percent: 0, currentFile: 'Preparing stream…', bytesWritten: 0 })

    const handle = startBiExportWorkerTask(
      results,
      scenarios,
      {
        includeBom,
        projectionStartDate,
        outcomeMaxPathsPerScenario: outcomeLimit,
        samplePathsPerScenario: sampleCount,
        compressLevel,
      },
      progress => setExportProgress(progress),
    )
    taskRef.current = handle

    try {
      const { zipBytes, manifest } = await handle.promise
      setLastManifest(manifest)
      const buf =
        zipBytes.byteOffset === 0 && zipBytes.byteLength === zipBytes.buffer.byteLength
          ? (zipBytes.buffer as ArrayBuffer)
          : zipBytes.slice().buffer
      const blob = new Blob([buf], { type: 'application/zip' })
      downloadBlobFile(`pathwise_bi_bundle_${projectionStartDate}.zip`, blob)
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setExportError(err instanceof Error ? err.message : 'Unable to generate BI ZIP bundle.')
      }
    } finally {
      taskRef.current = null
      setExportingZip(false)
    }
  }

  const handleCancelZip = () => {
    taskRef.current?.cancel()
    taskRef.current = null
    setExportingZip(false)
    setExportProgress(null)
  }

  const handleDownloadTimeSeries = () => {
    if (!results) return
    const csv = generatePowerBiTableauTimeSeriesCsv(results, scenarios, projectionStartDate)
    downloadCsvFile('pathwise_powerbi_tableau_time_series.csv', csv, includeBom)
  }

  const handleDownloadRawDistribution = () => {
    if (!results) return
    const cap = outcomeLimit === 'all' ? results.simulations : outcomeLimit
    const csv = generatePowerBiTableauDistributionCsv(results, scenarios, cap)
    downloadCsvFile('pathwise_powerbi_tableau_raw_distribution.csv', csv, includeBom)
  }

  const handleDownloadSetupJson = () => {
    const blob = new Blob([JSON.stringify({ scenarios, settings }, null, 2)], {
      type: 'application/json',
    })
    downloadBlobFile('pathwise_simulation_setup.json', blob)
  }

  const handlePrintReport = () => {
    window.print()
  }

  const handleCopyShareLink = () => {
    try {
      const encoded = btoa(
        Array.from(new TextEncoder().encode(JSON.stringify({ scenarios, settings })), b =>
          String.fromCharCode(b),
        ).join(''),
      )
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '')
      const url = `${window.location.origin}/monte-carlo?s=${encoded}`
      navigator.clipboard.writeText(url)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 3000)
    } catch {}
  }

  const copySnippet = (type: 'dax' | 'tableau', content: string) => {
    navigator.clipboard.writeText(content)
    setCopiedGuide(type)
    setTimeout(() => setCopiedGuide(null), 2000)
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            <span>Reports, Power BI &amp; Tableau Data Center</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Export exact IEEE-754 Float64 normalized tables, data dictionaries, and SHA-256 verified ZIP bundles for Power BI, Tableau, Python, and governance briefings.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button onClick={handlePrintReport} className="btn-secondary text-xs h-8 px-3">
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF Report</span>
          </button>

          <button onClick={handleCopyShareLink} className="btn-secondary text-xs h-8 px-3">
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Link Copied!' : 'Share Setup'}</span>
          </button>
        </div>
      </div>

      {/* Streaming BI Bundle ZIP Card */}
      <div className="pathwise-card p-6 space-y-5 border-l-4 border-l-indigo-500">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider font-mono">
              Complete BI Star-Schema Bundle · 6 CSVs + Data Dictionary + SHA-256 Manifest
            </span>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Archive className="w-4 h-4 text-indigo-400" />
              <span>Pathwise BI Relational Archive (.zip)</span>
            </h3>
            <p className="text-xs text-slate-300 max-w-2xl">
              Streams normalized Float64 tables inside a Web Worker with RFC 4180 quoting, CWE-1236 spreadsheet formula protection, and per-file SHA-256 checksums.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {exportingZip ? (
              <button
                onClick={handleCancelZip}
                className="btn-secondary text-xs h-10 px-4 border-rose-500/40 text-rose-300 hover:bg-rose-950/60"
              >
                <X className="w-4 h-4" />
                <span>Cancel Export</span>
              </button>
            ) : (
              <button
                onClick={handleDownloadZipBundle}
                disabled={!results}
                className="btn-primary h-10 px-5 bg-indigo-600 hover:bg-indigo-500 font-bold text-xs"
              >
                <Download className="w-4 h-4" />
                <span>Download Complete BI Bundle (ZIP)</span>
              </button>
            )}
          </div>
        </div>

        {/* Export Configuration Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-900/70 border border-white/[0.06]">
          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Projection Start Date
            </label>
            <input
              type="date"
              value={projectionStartDate}
              onChange={e => setProjectionStartDate(parseProjectionStartDate(e.target.value))}
              className="input-control text-xs font-mono"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Outcome Rows / Scenario
            </label>
            <select
              value={outcomeLimit === 'all' ? 'all' : String(outcomeLimit)}
              onChange={e => setOutcomeLimit(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="input-control text-xs font-mono"
            >
              <option value="all">All Paths ({results?.simulations.toLocaleString() ?? 'All'})</option>
              <option value="10000">10,000 paths (Balanced)</option>
              <option value="25000">25,000 paths</option>
              <option value="50000">50,000 paths</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Sample Trajectories (1–250)
            </label>
            <input
              type="number"
              min={1}
              max={250}
              value={sampleCount}
              onChange={e => setSampleCount(Math.min(250, Math.max(1, parseInt(e.target.value, 10) || 25)))}
              className="input-control text-xs font-mono tabular-nums"
            />
          </div>

          <div className="flex flex-col justify-between gap-2">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                ZIP Compression
              </label>
              <select
                value={compressLevel}
                onChange={e => setCompressLevel(Number(e.target.value) as 0 | 1 | 6)}
                className="input-control text-xs font-mono"
              >
                <option value={1}>Fast Deflate (Level 1)</option>
                <option value={6}>Compact Deflate (Level 6)</option>
                <option value={0}>Store (Level 0, Fastest)</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={includeBom}
                onChange={e => setIncludeBom(e.target.checked)}
                className="rounded border-slate-600 accent-indigo-500"
              />
              <span>Include UTF-8 BOM (legacy Excel)</span>
            </label>
          </div>
        </div>

        {/* Excel Row Limit Warning */}
        {rowEstimates?.exceedsExcelLimit && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-950/30 border border-amber-500/30 text-amber-200 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold">Exceeds Microsoft Excel 1,048,576-row sheet limit:</strong>{' '}
              The largest CSV table has <span className="font-mono">{rowEstimates.maxSingleTableRows.toLocaleString()}</span> rows. Load the archive via <strong>Power BI Desktop</strong>, <strong>Power Query</strong>, <strong>Tableau</strong>, or <strong>Python/DuckDB</strong>, or set <em>Outcome Rows / Scenario</em> to 10,000–50,000 for direct Excel sheets (max {EXCEL_MAX_ROWS.toLocaleString()} rows).
            </div>
          </div>
        )}

        {/* Progress Bar */}
        {exportingZip && exportProgress && (
          <div className="p-3 rounded-lg bg-indigo-950/30 border border-indigo-500/30 space-y-2">
            <div className="flex justify-between text-xs font-mono text-indigo-200">
              <span>Packing: {exportProgress.currentFile}</span>
              <span>
                {exportProgress.percent}% · {(exportProgress.bytesWritten / 1024).toFixed(0)} KB written
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(4, exportProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {exportError && (
          <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300">
            {exportError}
          </div>
        )}

        {/* File Inventory & Manifest Preview */}
        {rowEstimates && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-[11px] font-mono">
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">timeseries.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.timeseriesRows.toLocaleString()} rows</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">percentile_grid.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.gridRows.toLocaleString()} rows</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">path_outcomes.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.outcomeRows.toLocaleString()} rows</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">sample_paths.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.sampleRows.toLocaleString()} rows</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">scenarios.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.scenariosRows} rows</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">run_metadata.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.metadataRows} row</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/[0.05]">
              <div className="text-slate-400 truncate">data_dictionary.csv</div>
              <div className="text-white font-bold mt-0.5">{rowEstimates.dictionaryRows} cols</div>
            </div>
          </div>
        )}

        {lastManifest && (
          <div className="p-3 rounded-lg bg-emerald-950/25 border border-emerald-500/25 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Export verified ({lastManifest.files.length} tables + <code className="font-mono">manifest.json</code> · schema v{lastManifest.schema_version}).
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              Total uncompressed CSV bytes:{' '}
              {lastManifest.files.reduce((acc, f) => acc + f.bytes, 0).toLocaleString()} B
            </span>
          </div>
        )}
      </div>

      {/* Quick Single-File CSV Downloads */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="pathwise-card p-6 space-y-4 border-l-4 border-l-emerald-500">
          <div className="flex items-start justify-between">
            <div className="space-y-1">
              <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider font-mono">
                Dataset 01 · Tidy Time-Series
              </span>
              <h3 className="text-base font-bold text-white">Power BI &amp; Tableau Time-Series CSV</h3>
            </div>
            <div className="p-2 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-400">
              <Table className="w-5 h-5" />
            </div>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed font-sans">
            Single-file long-form format containing year-by-year exact Float64 nominal &amp; real percentile bands (P10–P90, Mean), CPI index, and depletion probability for every scenario.
          </p>

          <button
            onClick={handleDownloadTimeSeries}
            disabled={!results}
            className="w-full btn-primary h-10 bg-emerald-600 hover:bg-emerald-500 font-bold text-xs"
          >
            <Download className="w-4 h-4" />
            <span>Download Time-Series Dataset (CSV)</span>
          </button>
        </div>

        <div className="pathwise-card p-6 space-y-4 border-l-4 border-l-sky-500">
          <div className="flex items-start justify-between">
            <div className="space-y-1">
              <span className="text-[10px] font-bold text-sky-400 uppercase tracking-wider font-mono">
                Dataset 02 · Outcome Distribution
              </span>
              <h3 className="text-base font-bold text-white">Raw Path Outcome Distribution CSV</h3>
            </div>
            <div className="p-2 rounded-lg bg-sky-950/60 border border-sky-500/30 text-sky-400">
              <Database className="w-5 h-5" />
            </div>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed font-sans">
            Export raw simulation terminal values, annualized time-weighted returns, max TW drawdowns, target achievement flags, and depletion years for custom histograms and violin plots.
          </p>

          <button
            onClick={handleDownloadRawDistribution}
            disabled={!results}
            className="w-full btn-primary h-10 bg-sky-600 hover:bg-sky-500 font-bold text-xs"
          >
            <Download className="w-4 h-4" />
            <span>Download Raw Outcome Distribution (CSV)</span>
          </button>
        </div>
      </div>

      {/* Power BI & Tableau Integration Guide */}
      <div className="pathwise-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-sky-400" />
            <span>Power BI &amp; Tableau Star-Schema Guide</span>
          </h3>
          <button
            onClick={() => setShowBiGuide(v => !v)}
            className="btn-secondary text-xs h-7 px-3"
          >
            {showBiGuide ? 'Hide Guide' : 'Show Guide'}
          </button>
        </div>

        {showBiGuide && (
          <div className="space-y-4 text-xs text-slate-300">
            <div className="p-3.5 rounded-xl bg-slate-900/70 border border-white/[0.06] space-y-1.5">
              <div className="font-semibold text-white">Recommended Star-Schema Model Relationships</div>
              <p className="text-slate-400">
                Import <code className="text-sky-300 font-mono">pathwise_scenarios.csv</code> as your dimension table and link{' '}
                <code className="text-sky-300 font-mono">pathwise_timeseries.csv</code>,{' '}
                <code className="text-sky-300 font-mono">pathwise_percentile_grid.csv</code>,{' '}
                <code className="text-sky-300 font-mono">pathwise_path_outcomes.csv</code>, and{' '}
                <code className="text-sky-300 font-mono">pathwise_sample_paths.csv</code> on{' '}
                <code className="text-emerald-300 font-mono">scenario_id</code> (1-to-many). Use lowercase{' '}
                <code className="font-mono">snake_case</code> headers directly; full types and units live in <code className="font-mono">data_dictionary.csv</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-amber-300">Power BI DAX Measures</span>
                  <button
                    onClick={() => copySnippet('dax', DAX_SNIPPET)}
                    className="text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                  >
                    {copiedGuide === 'dax' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedGuide === 'dax' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
                  {DAX_SNIPPET}
                </pre>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sky-300">Tableau Calculated Fields</span>
                  <button
                    onClick={() => copySnippet('tableau', TABLEAU_SNIPPET)}
                    className="text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                  >
                    {copiedGuide === 'tableau' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedGuide === 'tableau' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
                  {TABLEAU_SNIPPET}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Virtualized Path Outcomes Table Inspector */}
      {activeResult && (
        <div className="pathwise-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">Virtualized Path Outcomes Inspector</h3>
              <p className="text-xs text-slate-400">
                Inspect all {activeResult.finalNominal.length.toLocaleString()} Float64 Monte Carlo outcomes for {activeScenario.name} with windowed virtual scrolling.
              </p>
            </div>
            <button
              onClick={() => setShowOutcomePreview(v => !v)}
              className="btn-secondary text-xs h-8 px-3"
            >
              {showOutcomePreview ? 'Hide Inspector' : `Inspect ${activeResult.finalNominal.length.toLocaleString()} Paths`}
            </button>
          </div>
          {showOutcomePreview && (
            <VirtualTable
              rows={virtualOutcomeRows}
              columns={virtualOutcomeCols}
              height={320}
              rowHeight={34}
              caption={`${activeScenario.name} · Terminal Path Outcomes`}
            />
          )}
        </div>
      )}

      {/* JSON Backup & Institutional Briefing Preview */}
      <div className="pathwise-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between border-b border-white/[0.08] pb-4 gap-3">
          <div>
            <h3 className="text-base font-bold text-white">Executive Simulation Briefing Report</h3>
            <p className="text-xs text-slate-400">
              Printable institutional summary formatted for portfolio presentations and governance reviews.
            </p>
          </div>

          <button onClick={handleDownloadSetupJson} className="btn-secondary text-xs h-8 px-3">
            <Download className="w-3.5 h-3.5" />
            <span>Export Setup JSON</span>
          </button>
        </div>

        {/* Report Content */}
        <div className="p-6 rounded-xl bg-slate-950/60 border border-white/[0.08] space-y-6 text-slate-300 font-sans">
          <div className="flex flex-wrap justify-between items-start gap-4 border-b border-white/[0.06] pb-4">
            <div>
              <div className="text-xs font-mono text-sky-400 font-bold uppercase">Pathwise Financial Analytics</div>
              <h4 className="text-lg font-bold text-white mt-1">Portfolio Projection Assessment: {activeScenario.name}</h4>
              <p className="text-xs text-slate-400">
                Generated on {new Date().toLocaleDateString(undefined, { dateStyle: 'full' })}
              </p>
            </div>
            <div className="text-right text-xs font-mono text-slate-400">
              <div>
                Simulations: <strong className="text-white font-bold">{settings.simulations.toLocaleString()} paths</strong>
              </div>
              <div>
                Distribution: <strong className="text-white uppercase">{activeScenario.distribution}</strong>
              </div>
              <div>
                PRNG Seed: <strong className="text-white">{settings.seed}</strong>
              </div>
            </div>
          </div>

          {/* Key Parameters Table */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono">
            <div className="p-3 rounded-lg bg-slate-900 border border-white/[0.06]">
              <span className="text-[10px] text-slate-400 font-sans block">Starting Capital</span>
              <strong className="text-white text-sm">{formatCurrency(activeScenario.startingBalance, currency)}</strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-white/[0.06]">
              <span className="text-[10px] text-slate-400 font-sans block">Annual Cashflow</span>
              <strong className="text-white text-sm">{formatCurrency(activeScenario.annualContribution, currency)}/yr</strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-white/[0.06]">
              <span className="text-[10px] text-slate-400 font-sans block">Expected Return / Vol</span>
              <strong className="text-emerald-400 text-sm">
                {activeScenario.expectedReturnPct}% / {activeScenario.volatilityPct}%
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-white/[0.06]">
              <span className="text-[10px] text-slate-400 font-sans block">Horizon Years</span>
              <strong className="text-white text-sm">
                {activeScenario.accumulationYears + activeScenario.withdrawalYears} Years
              </strong>
            </div>
          </div>

          {/* Key Percentiles Table */}
          {activeResult && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-slate-400 text-[11px] text-left">
                    <th className="py-2">Metric</th>
                    <th className="py-2 text-right">Nominal Terminal ($)</th>
                    <th className="py-2 text-right">Inflation-Adjusted ($ Today)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-slate-200">
                  <tr>
                    <td className="py-2.5 font-sans font-medium text-emerald-400">90th Percentile (Optimistic)</td>
                    <td className="py-2.5 text-right tabular-nums">
                      {formatCurrency(activeResult.nominal.p90.at(-1) ?? 0, currency)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {formatCurrency(activeResult.real.p90.at(-1) ?? 0, currency)}
                    </td>
                  </tr>
                  <tr className="bg-sky-950/20 font-bold">
                    <td className="py-2.5 font-sans text-sky-400">50th Percentile (Median Base Case)</td>
                    <td className="py-2.5 text-right text-sky-300 tabular-nums">
                      {formatCurrency(activeResult.nominal.p50.at(-1) ?? 0, currency)}
                    </td>
                    <td className="py-2.5 text-right text-sky-300 tabular-nums">
                      {formatCurrency(activeResult.real.p50.at(-1) ?? 0, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-sans text-slate-300">Mean (Arithmetic Average)</td>
                    <td className="py-2.5 text-right tabular-nums">
                      {formatCurrency(activeResult.nominal.mean.at(-1) ?? 0, currency)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {formatCurrency(activeResult.real.mean.at(-1) ?? 0, currency)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-sans font-medium text-rose-400">10th Percentile (Stress Downside)</td>
                    <td className="py-2.5 text-right text-rose-400 tabular-nums">
                      {formatCurrency(activeResult.nominal.p10.at(-1) ?? 0, currency)}
                    </td>
                    <td className="py-2.5 text-right text-rose-400 tabular-nums">
                      {formatCurrency(activeResult.real.p10.at(-1) ?? 0, currency)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-4 border-t border-white/[0.06] text-[11px] text-slate-500 font-sans leading-relaxed">
            <strong>Disclaimer:</strong> This document was generated automatically by Pathwise for educational and exploratory purposes only. Projections are hypothetical, depend entirely on user assumptions, and do not constitute financial, investment, legal or tax advice. Past returns and simulated statistical distributions are not indicative of future market performance.
          </div>
        </div>
      </div>
    </div>
  )
}
