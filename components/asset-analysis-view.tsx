'use client'

import React, { useState, useEffect, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart2,
  Calendar,
  Check,
  Download,
  FileSpreadsheet,
  FileUp,
  HelpCircle,
  Layers,
  Plus,
  RotateCcw,
  Scale,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import {
  analyzePrices,
  alignAssets,
  benchmarkStats,
  correlation,
  parsePriceCsv,
  portfolioPeriodReturns,
  priceLookupResponseSchema,
  riskFreeRateSchema,
  type AnalyzedAsset,
  type PricePoint,
} from '@/lib/stock-analysis'
import { generateAssetComparisonCsv, downloadCsvFile } from '@/lib/export-utils'
import { MAX_CSV_UPLOAD_BYTES, parseCsvWorkerTask } from '@/lib/csv-client'

const StockCharts = dynamic(
  () => import('./stock-charts').then(mod => mod.StockCharts),
  { ssr: false, loading: () => <div className="py-20 text-center text-xs text-slate-500 font-mono">Loading financial charts…</div> }
)

type DateFormat = 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'
type Rebalance = 'monthly' | 'annually' | 'none'

const fmtPct = (val: number | null, digits = 2) => {
  if (val === null || !Number.isFinite(val)) return 'N/A'
  const prefix = Object.is(val, -0) ? '' : val >= 0 ? '' : '−'
  return `${prefix}${Math.abs(val * 100).toFixed(digits)}%`
}

const fmtRatio = (val: number | null) => {
  if (val === null || !Number.isFinite(val)) return 'N/A'
  return Object.is(val, -0) ? '0.00' : val.toFixed(2)
}

interface AssetAnalysisViewProps {
  currency: string
  onSendToProjection: (
    name: string,
    returns: number[],
    factor: number,
    volatility: number,
    excessKurtosis: number
  ) => void
  onNavigate: (view: string) => void
}

function createInitialSampleAssets(riskFreeRate = 2.0): AnalyzedAsset[] {
  const baseDate = new Date(Date.UTC(2023, 0, 3))
  const spyPoints: PricePoint[] = []
  const bndPoints: PricePoint[] = []
  let spyPrice = 380
  let bndPrice = 72
  let day = 0

  while (spyPoints.length < 252) {
    const d = new Date(baseDate.getTime() + day * 86400000)
    day++
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const dateStr = d.toISOString().slice(0, 10)
      const idx = spyPoints.length
      const spyReturn = 0.0006 + Math.sin(idx * 0.28) * 0.009 + Math.cos(idx * 0.11) * 0.007
      spyPrice = Math.max(10, spyPrice * (1 + spyReturn))
      spyPoints.push({ date: dateStr, close: parseFloat(spyPrice.toFixed(2)) })

      const bndReturn = 0.00016 - Math.sin(idx * 0.28) * 0.0025 + Math.cos(idx * 0.07) * 0.003
      bndPrice = Math.max(5, bndPrice * (1 + bndReturn))
      bndPoints.push({ date: dateStr, close: parseFloat(bndPrice.toFixed(2)) })
    }
  }

  const spy = {
    ...analyzePrices({ id: 'sample-spy', name: 'SPY — S&P 500 ETF', points: spyPoints }, riskFreeRate),
    droppedRows: 0,
  }
  const bnd = {
    ...analyzePrices({ id: 'sample-bnd', name: 'BND — Total Bond ETF', points: bndPoints }, riskFreeRate),
    droppedRows: 0,
  }

  return [spy, bnd]
}

export function AssetAnalysisView({
  currency,
  onSendToProjection,
  onNavigate,
}: AssetAnalysisViewProps) {
  const [assets, setAssets] = useState<AnalyzedAsset[]>(() => createInitialSampleAssets(2.0))
  const [draftName, setDraftName] = useState('')
  const [draftCsv, setDraftCsv] = useState('')
  const [dateFormat, setDateFormat] = useState<DateFormat>('YYYY-MM-DD')
  const [riskFreePct, setRiskFreePct] = useState(2.0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [activeTab, setActiveTab] = useState<'overview' | 'charts' | 'benchmark' | 'correlation' | 'portfolio'>('overview')
  const [logScale, setLogScale] = useState(false)
  const [benchmarkId, setBenchmarkId] = useState('sample-spy')

  // Ticker lookup states
  const [ticker, setTicker] = useState('')
  const [loadingTicker, setLoadingTicker] = useState(false)
  const [tickerFeedback, setTickerFeedback] = useState('')
  const [fullHistory, setFullHistory] = useState(false)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const cooldownRef = useRef(0)

  // Portfolio builder states
  const [weights, setWeights] = useState<number[]>([60, 40])
  const [rebalance, setRebalance] = useState<Rebalance>('annually')
  const [portfolioCalculated, setPortfolioCalculated] = useState(false)

  // Drag-and-drop state
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((cooldownRef.current - Date.now()) / 1000))
      setCooldownSeconds(remaining)
    }, 500)
    return () => clearInterval(timer)
  }, [])

  const riskFreeValid = riskFreeRateSchema.safeParse(riskFreePct)
  const effectiveRiskFree = riskFreeValid.success ? riskFreeValid.data : 2.0

  // Aligned assets
  const alignment = useMemo(() => {
    if (!assets.length) return { assets: [] as AnalyzedAsset[], dates: [] as string[], droppedRows: {} as Record<string, number> }
    try {
      return alignAssets(assets.map(a => analyzePrices(a, effectiveRiskFree)))
    } catch {
      return { assets: [] as AnalyzedAsset[], dates: [] as string[], droppedRows: {} as Record<string, number> }
    }
  }, [assets, effectiveRiskFree])

  const loaded = alignment.assets
  const activeBenchmark = loaded.find(a => a.id === benchmarkId)
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)

  // Load sample dataset
  const handleLoadSample = () => {
    const dates = []
    const baseDate = new Date(Date.UTC(2022, 0, 3))
    const sampleRows = ['Date,Close,Adj Close']
    let price = 100
    for (let i = 0; i < 260; i++) {
      const d = new Date(baseDate.getTime() + i * 86400000)
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
        price *= 1 + (Math.sin(i / 10) * 0.01 + 0.0004)
        sampleRows.push(`${d.toISOString().slice(0, 10)},${price.toFixed(2)},${price.toFixed(2)}`)
      }
    }
    setDraftName('Global Equity Index (Sample)')
    setDraftCsv(sampleRows.join('\n'))
    setNotice('Sample 1-year historical dataset loaded into the CSV box. Click "Add Asset" to analyze.')
  }

  // Parse and add CSV inside Web Worker to keep UI responsive on large uploads
  const handleAddCsv = async () => {
    try {
      const id = crypto.randomUUID()
      const assetName = draftName || `Asset ${assets.length + 1}`
      if (assets.some(a => a.name.toLowerCase() === assetName.toLowerCase())) {
        throw new Error('Asset name must be unique.')
      }
      const next = await parseCsvWorkerTask({
        text: draftCsv,
        format: dateFormat,
        name: assetName,
        id,
        riskFreeAnnualPct: effectiveRiskFree,
      })
      if (assets.length) alignAssets([...assets, next])
      setAssets(cur => [...cur, next])
      setWeights(cur => [...cur, 0])
      setDraftName('')
      setDraftCsv('')
      setError('')
      setNotice(`Loaded ${next.name} with ${next.points.length.toLocaleString()} observations.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse CSV file.')
    }
  }

  const handleFileUpload = async (file?: File) => {
    if (!file) return
    if (file.size > MAX_CSV_UPLOAD_BYTES) {
      setError(`File exceeds 50 MB upload limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`)
      return
    }
    const text = await file.text()
    setDraftCsv(text)
    if (!draftName) {
      setDraftName(file.name.replace(/\.[^/.]+$/, '').slice(0, 30))
    }
    setNotice(`Loaded ${file.name}. Review date format and click "Add Asset".`)
    setError('')
  }

  // Alpha Vantage fetch ticker
  const handleFetchTicker = async () => {
    const sym = ticker.trim().toUpperCase()
    if (!sym) return
    if (assets.length >= 5) {
      setTickerFeedback('Maximum 5 assets allowed.')
      return
    }
    if (cooldownSeconds > 0) return

    setLoadingTicker(true)
    setTickerFeedback('')
    cooldownRef.current = Date.now() + 15000
    setCooldownSeconds(15)

    try {
      const res = await fetch(`/api/prices?symbol=${sym}&outputsize=${fullHistory ? 'full' : 'compact'}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Lookup service unavailable.')
      const val = priceLookupResponseSchema.safeParse(data)
      if (!val.success) throw new Error('Invalid upstream response.')

      const id = crypto.randomUUID()
      const parsed = { id, name: val.data.symbol, points: val.data.points }
      if (assets.some(a => a.name.toLowerCase() === parsed.name.toLowerCase())) {
        throw new Error('This ticker is already loaded.')
      }
      const analyzed = analyzePrices(parsed, effectiveRiskFree)
      if (assets.length) alignAssets([...assets, analyzed])
      setAssets(cur => [...cur, analyzed])
      setWeights(cur => [...cur, 0])
      setTicker('')
      setTickerFeedback(`${parsed.name} loaded successfully!`)
    } catch (err) {
      setTickerFeedback(err instanceof Error ? err.message : 'Lookup failed.')
    } finally {
      setLoadingTicker(false)
    }
  }

  const handleRemoveAsset = (id: string) => {
    setAssets(cur => cur.filter(a => a.id !== id))
    setWeights(cur => cur.filter((_, i) => assets[i]?.id !== id))
    if (benchmarkId === id) setBenchmarkId('')
    setPortfolioCalculated(false)
  }

  // Portfolio calculation
  const portfolio = useMemo(() => {
    if (!portfolioCalculated || loaded.length < 2 || Math.abs(totalWeight - 100) > 0.01) return null
    const returns = portfolioPeriodReturns(loaded, weights.map(w => w / 100), rebalance)
    const dates = loaded[0].points.map(p => p.date)
    if (returns.length + 1 !== dates.length || returns.length < 60) return null

    let price = 10000
    const points: PricePoint[] = [{ date: dates[0], close: price }]
    returns.forEach((r, idx) => {
      price *= 1 + r
      if (Number.isFinite(price) && price > 0) {
        points.push({ date: dates[idx + 1], close: price })
      }
    })
    if (points.length < 60) return null
    const asset = analyzePrices({ id: 'portfolio', name: 'Constructed Portfolio', points }, effectiveRiskFree)
    return { asset, returns, points }
  }, [portfolioCalculated, loaded, weights, rebalance, effectiveRiskFree, totalWeight])

  const handleExportComparisonCsv = () => {
    if (!loaded.length) return
    const csv = generateAssetComparisonCsv(loaded)
    downloadCsvFile('pathwise_historical_asset_comparison.csv', csv)
  }

  return (
    <div className="space-y-6">
      {/* Header and Asset Inventory */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-sky-400" />
            <span>Asset & ETF Quantitative Analysis</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Empirical historical returns, drawdown duration, Sharpe ratio, and Value-at-Risk for up to 5 assets.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {loaded.length > 0 && (
            <button
              onClick={handleExportComparisonCsv}
              className="btn-secondary text-xs h-8 px-3"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Comparison CSV</span>
            </button>
          )}

          <div className="flex items-center gap-2 text-xs font-mono text-slate-300 bg-slate-900 border border-white/[0.08] px-3 py-1.5 rounded-lg">
            <span>Risk-Free Rate:</span>
            <input
              type="number"
              min="-2"
              max="20"
              step="0.1"
              value={riskFreePct}
              onChange={e => setRiskFreePct(parseFloat(e.target.value) || 0)}
              className="w-14 bg-transparent text-right font-bold text-sky-400 border-b border-sky-500/40 focus:outline-none"
            />
            <span>%</span>
          </div>
        </div>
      </div>

      {/* Asset Intake Panel: Drag & Drop CSV + Ticker Lookup */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Upload Box */}
        <div className="lg:col-span-8 pathwise-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <FileUp className="w-4 h-4 text-sky-400" />
              <span>Load Historical Price CSV</span>
            </h3>
            <button
              onClick={handleLoadSample}
              className="text-xs text-sky-400 hover:text-sky-300 font-semibold"
            >
              Load Sample Dataset
            </button>
          </div>

          <div
            onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={e => {
              e.preventDefault()
              setIsDragging(false)
              handleFileUpload(e.dataTransfer.files?.[0])
            }}
            className={`border-2 border-dashed rounded-xl p-4 text-center transition-all ${
              isDragging ? 'border-sky-500 bg-sky-950/20' : 'border-white/[0.08] bg-slate-950/40'
            }`}
          >
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={e => handleFileUpload(e.target.files?.[0])}
              className="hidden"
              id="csvFileInput"
            />
            <label htmlFor="csvFileInput" className="cursor-pointer space-y-1 block">
              <FileUp className="w-6 h-6 mx-auto text-slate-400" />
              <div className="text-xs font-semibold text-slate-200">
                Drag &amp; drop price CSV or <span className="text-sky-400 underline">browse computer</span>
              </div>
              <div className="text-[11px] text-slate-500">
                Requires Date and Close (or Adj Close) columns. Max 5 assets.
              </div>
            </label>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              CSV Data <span className="text-[10px] text-slate-500">(Paste or edit comma/semicolon separated text with Date and Close)</span>
            </label>
            <textarea
              rows={4}
              placeholder={'Date,Close,Adj Close\n2024-01-02,100.00,100.00\n2024-01-03,101.25,101.25'}
              value={draftCsv}
              onChange={e => setDraftCsv(e.target.value)}
              className="input-control h-auto py-2 font-mono text-[11px] leading-relaxed w-full resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Asset Name</label>
              <input
                type="text"
                placeholder="e.g. S&amp;P 500 Index"
                value={draftName}
                onChange={e => setDraftName(e.target.value)}
                className="input-control text-xs"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Date Format</label>
              <select
                value={dateFormat}
                onChange={e => setDateFormat(e.target.value as DateFormat)}
                className="input-control text-xs"
              >
                <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY (US)</option>
                <option value="DD/MM/YYYY">DD/MM/YYYY (UK/EU)</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                onClick={handleAddCsv}
                disabled={!draftCsv.trim() || assets.length >= 5}
                className="w-full btn-primary h-[38px] text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Asset ({assets.length}/5)</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-2.5 rounded-lg bg-sky-950/30 border border-sky-500/20 text-sky-300 text-xs flex items-center gap-2">
              <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Ticker Lookup (Alpha Vantage) */}
        <div className="lg:col-span-4 pathwise-card p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-400" />
              <span>Live Ticker Lookup</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Fetch daily closing prices directly via market ticker symbol.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="e.g. SPY, AAPL, QQQ"
                maxLength={10}
                value={ticker}
                onChange={e => setTicker(e.target.value.toUpperCase())}
                onKeyDown={e => { if (e.key === 'Enter') handleFetchTicker() }}
                className="input-control font-mono uppercase text-xs"
              />
              <button
                onClick={handleFetchTicker}
                disabled={loadingTicker || cooldownSeconds > 0 || !ticker.trim() || assets.length >= 5}
                className="btn-primary text-xs px-3 shrink-0"
              >
                {loadingTicker ? 'Fetching…' : cooldownSeconds > 0 ? `${cooldownSeconds}s` : 'Fetch'}
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={fullHistory}
                onChange={e => setFullHistory(e.target.checked)}
                className="accent-sky-500 rounded"
              />
              <span>Full price history (Compact = ~100 trading days)</span>
            </label>

            {tickerFeedback && (
              <p className="text-xs text-sky-400 font-mono">{tickerFeedback}</p>
            )}

            <div className="pt-2 border-t border-white/[0.06] text-[11px] text-slate-500 leading-relaxed">
              Adjusted closing prices are preferred when available to account for dividend reinvestment and stock splits.
            </div>
          </div>
        </div>
      </div>

      {/* Active Assets Pill Strip */}
      {assets.length > 0 && (
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-400 mr-2">Loaded Assets:</span>
            {assets.map((asset, idx) => (
              <div
                key={asset.id}
                className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-950 border border-white/[0.08] text-xs font-mono text-slate-200"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: ['#33836a', '#5878b8', '#d28b46', '#a1668b', '#55a6b7'][idx % 5] }}
                />
                <span className="font-sans font-medium text-white">{asset.name}</span>
                <span className="text-[10px] text-slate-500">
                  ({asset.points.length.toLocaleString()} obs)
                </span>
                <button
                  onClick={() => handleRemoveAsset(asset.id)}
                  className="text-slate-500 hover:text-rose-400 ml-1"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          <div className="text-xs text-slate-400 font-mono">
            {alignment.dates.length > 0
              ? `Common Range: ${alignment.dates[0]} → ${alignment.dates[alignment.dates.length - 1]}`
              : 'Waiting for date overlap (min 60 periods)'}
          </div>
        </div>
      )}

      {/* Sub-tabs for Quantitative Inspection */}
      {loaded.length > 0 && (
        <div className="space-y-4">
          <div className="flex gap-2 border-b border-white/[0.08] pb-2">
            {[
              { id: 'overview', label: 'Historical Metrics' },
              { id: 'charts', label: 'Interactive Visualizations' },
              { id: 'benchmark', label: 'Beta & Alpha Analysis' },
              { id: 'correlation', label: 'Correlation Matrix' },
              { id: 'portfolio', label: 'Portfolio Constructor' },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  activeTab === tab.id
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 1: Historical Metrics Grid */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {loaded.map(asset => {
                const s = asset.stats
                return (
                  <div key={asset.id} className="pathwise-card p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                      <div>
                        <h4 className="text-sm font-bold text-white">{asset.name}</h4>
                        <span className="text-[11px] text-slate-500 font-mono">{asset.frequency.toUpperCase()} ({asset.annualizationFactor} p.a.)</span>
                      </div>
                      <button
                        onClick={() => onSendToProjection(asset.name, asset.returns, asset.annualizationFactor, s.volatility, s.excessKurtosis)}
                        className="btn-secondary text-[11px] h-7 px-2.5 text-sky-400"
                        title="Transfer historical parameters to Simulator"
                      >
                        <Sparkles className="w-3 h-3 text-sky-400" />
                        <span>Send to Simulator</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">CAGR (Annualized)</span>
                        <strong className="text-emerald-400 text-sm">{fmtPct(s.cagr)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Annualized Vol</span>
                        <strong className="text-amber-300 text-sm">{fmtPct(s.volatility)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Max Drawdown</span>
                        <strong className="text-rose-400 text-sm">{fmtPct(s.maxDrawdown)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Sharpe Ratio</span>
                        <strong className="text-sky-300 text-sm">{fmtRatio(s.sharpe)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Sortino Ratio</span>
                        <strong className="text-white">{fmtRatio(s.sortino)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Calmar Ratio</span>
                        <strong className="text-white">{fmtRatio(s.calmar)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">Historical VaR (95%)</span>
                        <strong className="text-rose-400">{fmtPct(s.var95)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-sans block">CVaR (Expected Shortfall)</span>
                        <strong className="text-rose-400">{fmtPct(s.expectedShortfall95)}</strong>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-white/[0.06] text-[11px] text-slate-400 font-sans leading-relaxed">
                      Worst drawdown spanned from <span className="font-mono text-slate-200">{s.drawdownStart || 'N/A'}</span> to trough <span className="font-mono text-slate-200">{s.drawdownTrough || 'N/A'}</span>.
                      {s.drawdownRecovery ? ` Recovered on ${s.drawdownRecovery}.` : ' Not yet recovered.'}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* TAB 2: Charts */}
          {activeTab === 'charts' && (
            <div className="pathwise-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Visual Performance Analytics</h3>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={logScale}
                    onChange={e => setLogScale(e.target.checked)}
                    className="accent-sky-500 rounded"
                  />
                  <span>Logarithmic scale for growth chart</span>
                </label>
              </div>

              <StockCharts assets={loaded} logScale={logScale} />
            </div>
          )}

          {/* TAB 3: Benchmark Analysis */}
          {activeTab === 'benchmark' && (
            <div className="pathwise-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white">Benchmark Regression &amp; Sensitivity</h3>
                  <p className="text-xs text-slate-400">Select an asset to serve as the baseline market index.</p>
                </div>

                <select
                  value={benchmarkId}
                  onChange={e => setBenchmarkId(e.target.value)}
                  className="input-control text-xs w-64"
                >
                  <option value="">Choose Benchmark Asset</option>
                  {loaded.map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>

              {activeBenchmark ? (
                <div className="divide-y divide-white/[0.06]">
                  {loaded
                    .filter(a => a.id !== activeBenchmark.id)
                    .map(a => {
                      const stats = benchmarkStats(a.returns, activeBenchmark.returns, effectiveRiskFree, a.annualizationFactor)
                      return (
                        <div key={a.id} className="py-4 flex flex-wrap items-center justify-between gap-4 font-mono text-xs">
                          <div>
                            <span className="font-sans font-bold text-white text-sm block">{a.name}</span>
                            <span className="text-[11px] text-slate-500">Benchmark: {activeBenchmark.name}</span>
                          </div>
                          <div className="flex items-center gap-6">
                            <div>
                              <span className="text-[10px] text-slate-400 font-sans block">Beta (β)</span>
                              <strong className="text-sky-400 text-sm">{fmtRatio(stats.beta)}</strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 font-sans block">Annual Alpha (α)</span>
                              <strong className="text-emerald-400 text-sm">{fmtPct(stats.alpha)}</strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 font-sans block">Correlation (ρ)</span>
                              <strong className="text-white">{fmtRatio(stats.correlation)}</strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 font-sans block">Tracking Error</span>
                              <strong className="text-amber-300">{fmtPct(stats.trackingError)}</strong>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 font-sans block">Info Ratio</span>
                              <strong className="text-white">{fmtRatio(stats.informationRatio)}</strong>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                </div>
              ) : (
                <div className="py-12 text-center text-slate-500 text-xs">
                  Please select one of the loaded assets from the dropdown above to compute Beta and Alpha.
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Correlation Matrix */}
          {activeTab === 'correlation' && (
            <div className="pathwise-card p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Empirical Return Correlation Matrix</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-center border-collapse text-xs font-mono">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="py-2.5 px-3 text-left">Asset</th>
                      {loaded.map(a => (
                        <th key={a.id} className="py-2.5 px-3">{a.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {loaded.map(a => (
                      <tr key={a.id}>
                        <td className="py-2.5 px-3 text-left font-sans font-medium text-white">{a.name}</td>
                        {loaded.map(b => {
                          const r = correlation(a.returns, b.returns)
                          const color = r === null ? 'transparent' : r >= 0 ? `rgba(16, 185, 129, ${Math.abs(r) * 0.3})` : `rgba(244, 63, 94, ${Math.abs(r) * 0.3})`
                          return (
                            <td key={b.id} style={{ backgroundColor: color }} className="py-2.5 px-3 tabular-nums font-semibold">
                              {fmtRatio(r)}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: Portfolio Constructor */}
          {activeTab === 'portfolio' && (
            <div className="pathwise-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">Weighted Portfolio Constructor</h3>
                  <p className="text-xs text-slate-400">Combine loaded assets into a synthetic asset and export back to simulator.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setWeights(loaded.map(() => Math.round(100 / loaded.length)))}
                    className="btn-secondary text-xs h-7 px-2"
                  >
                    Equal Weight
                  </button>
                  <span className={`text-xs font-mono font-bold ${Math.abs(totalWeight - 100) < 0.01 ? 'text-emerald-400' : 'text-amber-400'}`}>
                    Total: {totalWeight.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                {loaded.map((asset, idx) => (
                  <div key={asset.id} className="p-3 rounded-lg bg-slate-900 border border-white/[0.06] space-y-1">
                    <span className="text-xs font-medium text-white block truncate">{asset.name}</span>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        value={weights[idx] ?? 0}
                        onChange={e => {
                          const val = Math.min(100, Math.max(0, parseFloat(e.target.value) || 0))
                          setWeights(cur => cur.map((w, i) => i === idx ? val : w))
                        }}
                        className="input-control font-mono tabular-nums text-xs pr-6"
                      />
                      <span className="absolute right-2 top-2 text-slate-400 text-xs">%</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span>Rebalancing Frequency:</span>
                  <select
                    value={rebalance}
                    onChange={e => setRebalance(e.target.value as Rebalance)}
                    className="input-control text-xs w-32 h-8"
                  >
                    <option value="annually">Annually</option>
                    <option value="monthly">Monthly</option>
                    <option value="none">Buy &amp; Hold</option>
                  </select>
                </div>

                <button
                  onClick={() => setPortfolioCalculated(true)}
                  disabled={Math.abs(totalWeight - 100) > 0.1}
                  className="btn-primary text-xs h-8 px-4"
                >
                  Compute Portfolio Performance
                </button>
              </div>

              {portfolio && (
                <div className="mt-4 p-4 rounded-xl bg-slate-950/60 border border-white/[0.08] space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-white">Constructed Portfolio Performance</h4>
                      <span className="text-xs text-slate-400 font-mono">
                        CAGR: {fmtPct(portfolio.asset.stats.cagr)} · Vol: {fmtPct(portfolio.asset.stats.volatility)} · Sharpe: {fmtRatio(portfolio.asset.stats.sharpe)}
                      </span>
                    </div>
                    <button
                      onClick={() => onSendToProjection(
                        'Weighted Custom Portfolio',
                        portfolio.returns,
                        portfolio.asset.annualizationFactor,
                        portfolio.asset.stats.volatility,
                        portfolio.asset.stats.excessKurtosis
                      )}
                      className="btn-primary text-xs h-7 px-3 bg-emerald-600 hover:bg-emerald-500"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Send to Simulation Lab</span>
                    </button>
                  </div>
                  <StockCharts assets={[portfolio.asset]} logScale={false} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
