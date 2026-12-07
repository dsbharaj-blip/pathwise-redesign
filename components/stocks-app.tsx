'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertCircle, ArrowDownRight, ArrowUpRight, BarChart3, CircleHelp, Download, FileUp, Plus, RefreshCw, Scale, Trash2 } from 'lucide-react'
import { analyzePrices, alignAssets, benchmarkStats, correlation, parsePriceCsv, portfolioPeriodReturns, priceLookupResponseSchema, riskFreeRateSchema, type AnalyzedAsset, type PricePoint } from '@/lib/stock-analysis'

const StockCharts = dynamic(() => import('./stock-charts').then(module => module.StockCharts), { ssr: false, loading: () => <div className="charts-loading">Preparing charts…</div> })
const warningText = 'Historical results do not predict future returns. Short histories can be misleading. Consider using a more conservative return.'
type DateFormat = 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'
type Rebalance = 'monthly' | 'annually' | 'none'
const currency = (value: number | null, digits = 2) => value === null || !Number.isFinite(value) ? 'n/a' : `${Object.is(value, -0) ? 0 : value >= 0 ? '' : '−'}${Math.abs(value * 100).toFixed(digits)}%`
const ratio = (value: number | null) => value === null || !Number.isFinite(value) ? 'n/a' : Object.is(value, -0) ? '0.00' : value.toFixed(2)
const dateRange = (points: PricePoint[]) => points.length ? `${points[0].date} – ${points.at(-1)!.date}` : 'n/a'
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) { return <div className="stock-metric"><span>{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</div> }
function Summary({ asset }: { asset: AnalyzedAsset }) { const s = asset.stats; const annualArithmetic = mean(asset.returns) * asset.annualizationFactor * 100; return <p className="plain-summary">Over the period shown, {asset.name} grew at an annualized rate of {currency(s.cagr)} with annualized volatility of {currency(s.volatility)} and a worst drawdown of {currency(s.maxDrawdown)}. Historical performance is not a forecast.</p> }

export default function StocksApp() {
  const [assets, setAssets] = useState<AnalyzedAsset[]>([])
  const [draftName, setDraftName] = useState('')
  const [draftCsv, setDraftCsv] = useState('')
  const [dateFormat, setDateFormat] = useState<DateFormat>('YYYY-MM-DD')
  const [riskFreePct, setRiskFreePct] = useState(2)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [benchmarkId, setBenchmarkId] = useState('')
  const [logScale, setLogScale] = useState(false)
  const [ticker, setTicker] = useState('')
  const [loadingTicker, setLoadingTicker] = useState(false)
  const [tickerFeedback, setTickerFeedback] = useState('')
  const [fullHistory, setFullHistory] = useState(false)
  const [lookupCount, setLookupCount] = useState(0)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const inFlightLookup = useRef<{ key: string; controller: AbortController } | null>(null)
  const cooldownUntilRef = useRef(0)
  useEffect(() => {
    try { setLookupCount(Number(window.sessionStorage.getItem('stock-analysis-lookups')) || 0) } catch {}
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((cooldownUntilRef.current - Date.now()) / 1000))
      setCooldownSeconds(current => current === remaining ? current : remaining)
    }, 250)
    return () => {
      window.clearInterval(interval)
      inFlightLookup.current?.controller.abort()
    }
  }, [])
  const [weights, setWeights] = useState<number[]>([])
  const [rebalance, setRebalance] = useState<Rebalance>('annually')
  const [portfolioReady, setPortfolioReady] = useState(false)
  const [tab, setTab] = useState<'overview' | 'charts'>('overview')
  const riskFreeValidation = riskFreeRateSchema.safeParse(riskFreePct)
  const effectiveRiskFreePct = riskFreeValidation.success ? riskFreeValidation.data : 2

  const alignment = useMemo(() => {
    if (!assets.length) return { assets: [] as AnalyzedAsset[], dates: [] as string[], droppedRows: {} as Record<string, number> }
    try { return alignAssets(assets.map(asset => analyzePrices(asset, effectiveRiskFreePct))) }
    catch { return { assets: [] as AnalyzedAsset[], dates: [] as string[], droppedRows: {} as Record<string, number> } }
  }, [assets, riskFreePct])
  const loaded = alignment.assets
  const enoughMonthly = loaded.some(asset => asset.frequency === 'monthly' && asset.points.length >= 24)
  const activeBenchmark = loaded.find(asset => asset.id === benchmarkId)
  const weightsTotal = weights.reduce((sum, value) => sum + value, 0)

  const addCsv = () => {
    try {
      const id = crypto.randomUUID()
      const parsed = parsePriceCsv(draftCsv, dateFormat, draftName || `Asset ${assets.length + 1}`, id)
      if (assets.some(asset => asset.name.toLowerCase() === parsed.name.toLowerCase())) throw new Error('Choose a unique asset name.')
      const nextAsset = { ...analyzePrices({ id, name: parsed.name, points: parsed.points }, effectiveRiskFreePct), droppedRows: parsed.droppedRows }
      if (assets.length) alignAssets([...assets, nextAsset])
      setAssets(current => [...current, nextAsset]); setWeights(current => [...current, 0]); setDraftName(''); setDraftCsv(''); setError(''); setNotice(`${parsed.name} loaded with ${parsed.points.length.toLocaleString()} valid observations.`)
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Unable to parse this CSV.') }
  }
  const removeAsset = (id: string) => {
    setAssets(current => current.filter(asset => asset.id !== id))
    setWeights(current => current.filter((_, index) => assets[index]?.id !== id))
    if (benchmarkId === id) setBenchmarkId('')
    setPortfolioReady(false)
  }
  const uploadCsv = async (file?: File) => { if (!file) return; setDraftCsv(await file.text()); setError(''); setNotice(`${file.name} loaded into the CSV editor. Review it, then add the asset.`) }
  const downloadSample = () => {
    const rows = ['Date,Close,Adj Close', '2024-01-02,100.00,100.00', '2024-01-03,101.25,101.25', ...Array.from({ length: 59 }, (_, index) => { const date = new Date(Date.UTC(2024, 0, 4 + index)); return `${date.toISOString().slice(0, 10)},${(102 + index * .3).toFixed(2)},${(102 + index * .3).toFixed(2)}` })]
    const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'sample-prices.csv'; anchor.click(); URL.revokeObjectURL(url)
  }
  const fetchTicker = async () => {
    const symbol = ticker.trim().toUpperCase()
    if (!symbol) { setTickerFeedback('Enter a ticker symbol.'); return }
    if (assets.length >= 5) { setTickerFeedback('Remove an asset before loading another.'); return }
    if (cooldownUntilRef.current > Date.now()) return
    const key = `${symbol}:${fullHistory ? 'full' : 'compact'}`
    if (inFlightLookup.current) {
      if (inFlightLookup.current.key === key) return
      return
    }
    const controller = new AbortController()
    const request = { key, controller }
    inFlightLookup.current = request
    cooldownUntilRef.current = Date.now() + 15000
    setCooldownSeconds(15)
    setLookupCount(count => {
      const next = count + 1
      try { window.sessionStorage.setItem('stock-analysis-lookups', String(next)) } catch {}
      return next
    })
    setLoadingTicker(true)
    setTickerFeedback('')
    try {
      const params = new URLSearchParams({ symbol, outputsize: fullHistory ? 'full' : 'compact' })
      const response = await fetch(`/api/prices?${params}`, { signal: controller.signal })
      const data = await response.json()
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Upstream service unavailable')
      const validated = priceLookupResponseSchema.safeParse(data)
      if (!validated.success) throw new Error('Upstream service unavailable')
      const id = crypto.randomUUID()
      const parsed = { id, name: validated.data.symbol.slice(0, 30), points: validated.data.points }
      if (assets.some(asset => asset.name.toLowerCase() === parsed.name.toLowerCase())) throw new Error('This ticker is already loaded.')
      const nextAsset = analyzePrices(parsed, effectiveRiskFreePct)
      if (assets.length) alignAssets([...assets, nextAsset])
      setAssets(current => [...current, nextAsset])
      setWeights(current => [...current, 0])
      setTicker('')
      setTickerFeedback(validated.data.adjusted === false ? `${parsed.name} loaded. Raw Close prices are not adjusted for splits and dividends; adjusted CSV data is preferred.` : `${parsed.name} loaded.`)
    } catch (issue) {
      if (!(issue instanceof DOMException && issue.name === 'AbortError')) setTickerFeedback(issue instanceof Error ? issue.message : 'Upstream service unavailable')
    } finally {
      if (inFlightLookup.current === request) {
        inFlightLookup.current = null
        setLoadingTicker(false)
      }
    }
  }
  const exportCsv = () => {
    const headers = ['Asset', 'CAGR', 'Annualized volatility', 'Best period', 'Worst period', 'Positive periods', 'Maximum drawdown', 'Current drawdown', 'Sharpe', 'Sortino', 'Calmar', 'VaR 95%', 'CVaR 95%', 'Skewness', 'Excess kurtosis']
    const rows = loaded.map(asset => { const s = asset.stats; return [asset.name, s.cagr, s.volatility, s.bestPeriod, s.worstPeriod, s.positivePeriods / 100, s.maxDrawdown, s.currentDrawdown, s.sharpe ?? '', s.sortino ?? '', s.calmar ?? '', s.var95, s.expectedShortfall95, s.skewness, s.excessKurtosis] })
    const csv = [headers, ...rows].map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'stock-analysis.csv'; anchor.click(); URL.revokeObjectURL(url)
  }
  const sendToProjection = (name: string, returns: number[], factor: number, volatility: number, excessKurtosis: number) => {
    const expected = mean(returns) * factor * 100
    const distribution = excessKurtosis > 1 ? 'student-t' : 'lognormal'
    const message = `${name}\nExpected annual arithmetic return: ${expected.toFixed(2)}%\nAnnualized volatility: ${(volatility * 100).toFixed(2)}%\nDistribution: ${distribution}\n\n${warningText}\n\nContinue to projection?`
    if (!window.confirm(message)) return
    sessionStorage.setItem('projection-stock-import', JSON.stringify({ name, expectedReturnPct: expected, volatilityPct: volatility * 100, distribution, historicalReturns: returns, annualizationFactor: factor }))
    window.location.href = '/?importStock=1'
  }
  const makePortfolio = () => { if (Math.abs(weightsTotal - 100) > .01) return; setPortfolioReady(true) }
  const portfolio = useMemo(() => {
    if (!portfolioReady || loaded.length < 2 || Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) > .01) return null
    const returns = portfolioPeriodReturns(loaded, weights.map(value => value / 100), rebalance)
    const dates = loaded[0].points.map(point => point.date)
    if (returns.length + 1 !== dates.length || returns.length < 60) return null
    let price = 10000
    const points: PricePoint[] = [{ date: dates[0], close: price }]
    returns.forEach((value, index) => { price *= 1 + value; if (Number.isFinite(price) && price > 0) points.push({ date: dates[index + 1], close: price }) })
    if (points.length < 60) return null
    const asset = analyzePrices({ id: 'portfolio', name: 'Portfolio', points }, effectiveRiskFreePct)
    return { asset, returns, points }
  }, [portfolioReady, loaded, weights, rebalance, riskFreePct])

  const comparisonRows = [
    { label: 'CAGR', getter: (a: AnalyzedAsset) => a.stats.cagr, format: (v: number) => currency(v), high: true },
    { label: 'Annualized volatility', getter: (a: AnalyzedAsset) => a.stats.volatility, format: (v: number) => currency(v), high: false },
    { label: 'Best period', getter: (a: AnalyzedAsset) => a.stats.bestPeriod, format: (v: number) => currency(v), high: true },
    { label: 'Worst period', getter: (a: AnalyzedAsset) => a.stats.worstPeriod, format: (v: number) => currency(v), high: true },
    { label: 'Positive periods', getter: (a: AnalyzedAsset) => a.stats.positivePeriods, format: (v: number) => `${v.toFixed(1)}%`, high: true },
    { label: 'Maximum drawdown', getter: (a: AnalyzedAsset) => a.stats.maxDrawdown, format: (v: number) => currency(v), high: true },
    { label: 'Sharpe', getter: (a: AnalyzedAsset) => a.stats.sharpe ?? NaN, format: ratio, high: true },
    { label: 'Sortino', getter: (a: AnalyzedAsset) => a.stats.sortino ?? NaN, format: ratio, high: true },
    { label: 'Calmar', getter: (a: AnalyzedAsset) => a.stats.calmar ?? NaN, format: ratio, high: true },
  ]

  return <main className="app-shell stock-app"><aside className="sidebar"><a className="brand" href="/"><div className="brand-mark"><Activity size={19}/></div><span>Pathwise</span></a><div className="nav-label">WORKSPACE</div><a className="nav-item" href="/"><BarChart3 size={17}/> Projection lab</a><a className="nav-item active" href="/stocks"><Activity size={17}/> Stock analysis</a><a className="nav-item" href="/diagnostics"><CircleHelp size={17}/> Diagnostics</a><div className="sidebar-note"><div className="note-icon"><Scale size={15}/></div><strong>History, not a forecast</strong><p>Historical analysis is descriptive. It cannot predict future outcomes.</p></div><div className="sidebar-bottom"><span className="status-dot"/>Analysis ready</div></aside><nav className="mobile-workspace-nav" aria-label="Workspace"><a className="mobile-workspace-link" href="/"><BarChart3 size={18}/><span>Projection lab</span></a><a className="mobile-workspace-link active" href="/stocks" aria-current="page"><Activity size={18}/><span>Stock analysis</span></a></nav><section className="main-area"><header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <strong>Stock analysis</strong></div><a className="help-button" href="/assumptions"><CircleHelp size={17}/><span>How it works</span></a></header><div className="page-content stock-content"><div className="heading-row stock-heading"><div><div className="eyebrow"><span className="eyebrow-dot"/>HISTORICAL MARKET ANALYSIS</div><h1>Understand the <em>history.</em></h1><p className="subtitle">Analyze historical prices and risk. Past results do not predict the future.</p></div></div>
  <section className="stock-card data-entry"><header className="entry-header"><div><h2>Load price history</h2><p>Paste or upload data for up to five stocks or funds.</p></div><button className="sample-button" onClick={downloadSample}><Download size={14}/>Download sample CSV</button></header><div className="adjusted-note"><AlertCircle size={15}/><span>Adjusted prices are preferred because they account for stock splits and dividends.</span></div><div className="entry-controls"><label className="field"><span>Asset name</span><input className="text-input" value={draftName} maxLength={30} onChange={event => setDraftName(event.target.value)} placeholder="e.g. Broad market fund"/></label><label className="field"><span>Date format</span><select className="text-input" value={dateFormat} onChange={event => setDateFormat(event.target.value as DateFormat)}><option>YYYY-MM-DD</option><option>MM/DD/YYYY</option><option>DD/MM/YYYY</option></select></label><label className="upload-button"><FileUp size={15}/>Upload CSV<input type="file" accept=".csv,text/csv" onChange={event => void uploadCsv(event.target.files?.[0])}/></label></div><label className="field csv-field"><span>CSV data <small>Date and Close (or Adj Close) columns; comma or semicolon separated</small></span><textarea aria-label="Paste price CSV" rows={5} value={draftCsv} onChange={event => setDraftCsv(event.target.value)} placeholder={'Date,Close,Adj Close\n2024-01-02,100.00,100.00\n…'}/></label><div className="entry-footer"><span>{assets.length}/5 assets loaded</span><button className="run-button stock-primary" onClick={addCsv} disabled={!draftCsv.trim() || assets.length >= 5}><Plus size={14}/>Add asset</button></div>{error && <div className="stock-error" role="alert"><AlertCircle size={15}/>{error}</div>}{notice && <p className="stock-notice" role="status">{notice}</p>}
  <div className="ticker-area"><div className="ticker-form"><label className="field"><span>Ticker lookup</span><input className="text-input" maxLength={12} value={ticker} onChange={event => setTicker(event.target.value.toUpperCase())} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void fetchTicker() } }} placeholder="AAPL" aria-label="Ticker symbol"/></label><button className="sample-button" onClick={() => void fetchTicker()} disabled={loadingTicker || cooldownSeconds > 0 || assets.length >= 5}>{loadingTicker ? 'Fetching…' : cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : 'Fetch'}</button></div><label className="ticker-option"><input type="checkbox" checked={fullHistory} onChange={event => setFullHistory(event.target.checked)}/>Full history (daily compact is the default; full requests more data)</label><p className="ticker-note">The free Alpha Vantage tier allows about 25 requests per day. Lookups used this session: {lookupCount}. Server cache lasts 24 hours and resets on redeploy.</p>{tickerFeedback && <p className="ticker-feedback" role="status">{tickerFeedback}</p>}</div></section>
  {assets.length > 0 && !loaded.length && <div className="stock-error" role="alert"><AlertCircle size={15}/>These assets do not share at least 60 exact observation dates. Load overlapping histories or remove an asset.</div>}
  {assets.length > 0 && loaded.length > 0 && <><section className="stock-card asset-list"><header><div><h2>Loaded assets</h2><p>Common date range: {dateRange(loaded[0].points)} · {alignment.dates.length.toLocaleString()} aligned observations</p></div><button className="sample-button" onClick={exportCsv}><Download size={14}/>Export comparison CSV</button></header><div className="asset-pills">{loaded.map(asset => <div className="asset-pill" key={asset.id}><span className="asset-dot"/>{asset.name}<small>{asset.frequency} · {asset.points.length.toLocaleString()}</small><button onClick={() => removeAsset(asset.id)} aria-label={`Remove ${asset.name}`}><Trash2 size={13}/></button></div>)}</div>{loaded.map(asset => asset.droppedRows > 0 && <p key={asset.id} className="data-warning">{asset.name}: {asset.droppedRows} rows excluded during cleaning or date alignment.</p>)}{loaded.flatMap(asset => asset.warnings.map((warning, i) => <p className="data-warning" key={`${asset.id}-${i}`}>{asset.name}: {warning}</p>))}</section>
  <div className="stock-tabs" role="tablist" aria-label="Analysis view"><button role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>Overview</button><button role="tab" aria-selected={tab === 'charts'} onClick={() => setTab('charts')}>Charts</button></div>
  {tab === 'overview' ? <><section className="stock-card metric-detail"><header><div><h2>Historical metrics</h2><p>Simple periodic returns · frequency detected as {loaded[0].frequency} ({loaded[0].annualizationFactor} periods/year)</p></div><label className="risk-free-control"><span>Annual risk-free rate</span><input className="text-input" type="number" min="-5" max="30" step="0.1" value={riskFreePct} aria-invalid={!riskFreeValidation.success} onChange={event => { const value = Number(event.target.value); setRiskFreePct(Number.isFinite(value) ? value : 0) }}/><span>%</span>{!riskFreeValidation.success && <small className="field-error" role="alert">Use a finite annual rate from −5% to 30%.</small>}</label></header><div className="metric-grid">{loaded.map(asset => <article className="metric-asset" key={asset.id}><div className="metric-asset-header"><h3>{asset.name}</h3><span>{dateRange(asset.points)}</span></div><div className="stock-metric-grid"><Metric label="CAGR" value={currency(asset.stats.cagr)}/><Metric label="Annualized volatility" value={currency(asset.stats.volatility)}/><Metric label="Best period" value={currency(asset.stats.bestPeriod)}/><Metric label="Worst period" value={currency(asset.stats.worstPeriod)}/><Metric label="Positive periods" value={`${asset.stats.positivePeriods.toFixed(1)}%`}/><Metric label="Maximum drawdown" value={currency(asset.stats.maxDrawdown)} sub={`${asset.stats.drawdownStart} → ${asset.stats.drawdownTrough} → ${asset.stats.drawdownRecovery ?? 'not yet recovered'}`}/><Metric label="Current drawdown" value={currency(asset.stats.currentDrawdown)}/><Metric label="Longest time under water" value={`${Math.round(asset.stats.longestUnderwaterDays).toLocaleString()} days`}/><Metric label="Sharpe ratio" value={ratio(asset.stats.sharpe)}/><Metric label="Sortino ratio" value={ratio(asset.stats.sortino)}/><Metric label="Calmar ratio" value={ratio(asset.stats.calmar)}/><Metric label="Historical VaR 95%" value={currency(asset.stats.var95)} sub="Periodic loss threshold"/><Metric label="Expected shortfall 95%" value={currency(asset.stats.expectedShortfall95)} sub="Average of worst 5% periods"/><Metric label="Skewness" value={ratio(asset.stats.skewness)}/><Metric label="Excess kurtosis" value={ratio(asset.stats.excessKurtosis)} sub={asset.stats.excessKurtosis > 1 ? 'Fat tails: extreme periods may occur more often.' : 'Historical estimate; not a tail-risk guarantee.'}/></div><Summary asset={asset}/><button className="text-action use-projection" onClick={() => sendToProjection(asset.name, asset.returns, asset.annualizationFactor, asset.stats.volatility, asset.stats.excessKurtosis)}>Use in projection <ArrowUpRight size={14}/></button></article>)}</div></section>
   {loaded.length >= 2 && <section className="stock-card comparison-card"><header><div><h2>Asset comparison</h2><p>Best and worst metrics are marked with arrows and labels.</p></div></header><div className="table-scroll"><table className="comparison-table"><thead><tr><th>Metric</th>{loaded.map(asset => <th key={asset.id}>{asset.name}</th>)}</tr></thead><tbody>{comparisonRows.map(row => { const values = loaded.map(row.getter); const finite = values.filter(Number.isFinite); const highValue = finite.length ? Math.max(...finite) : NaN; const lowValue = finite.length ? Math.min(...finite) : NaN; return <tr key={row.label}><th>{row.label}</th>{loaded.map((asset, index) => { const value = values[index]; const best = Number.isFinite(value) && value === (row.high ? highValue : lowValue); const worst = Number.isFinite(value) && value === (row.high ? lowValue : highValue); return <td key={asset.id} className={best ? 'metric-best' : worst ? 'metric-worst' : ''}>{row.format(value)}{best && <span className="metric-rank"><ArrowUpRight size={12}/> best {row.label.toLowerCase()}</span>}{worst && highValue !== lowValue && <span className="metric-rank"><ArrowDownRight size={12}/> lowest {row.label.toLowerCase()}</span>}</td> })}</tr> })}</tbody></table></div></section>}
   {loaded.length >= 2 && <><section className="stock-card comparison-card"><header><div><h2>Benchmark analysis</h2><p>Select an asset as the benchmark. Zero-variance benchmarks show n/a.</p></div><select className="text-input benchmark-select" value={benchmarkId} onChange={event => setBenchmarkId(event.target.value)}><option value="">Choose benchmark</option>{loaded.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></header>{activeBenchmark && <div className="benchmark-results">{loaded.filter(asset => asset.id !== activeBenchmark.id).map(asset => { const result = benchmarkStats(asset.returns, activeBenchmark.returns, effectiveRiskFreePct, asset.annualizationFactor); return <div className="benchmark-row" key={asset.id}><strong>{asset.name} vs {activeBenchmark.name}</strong><span>Beta <b>{ratio(result.beta)}</b></span><span>Annualized alpha <b>{currency(result.alpha)}</b></span><span>Correlation <b>{ratio(result.correlation)}</b></span><span>Tracking error <b>{currency(result.trackingError)}</b></span><span>Information ratio <b>{ratio(result.informationRatio)}</b></span></div> })}</div>}</section><section className="stock-card correlation-card"><header><div><h2>Correlation matrix</h2><p>Correlation of aligned simple periodic returns.</p></div></header><div className="table-scroll"><table className="correlation-table"><thead><tr><th></th>{loaded.map(asset => <th key={asset.id}>{asset.name}</th>)}</tr></thead><tbody>{loaded.map(asset => <tr key={asset.id}><th>{asset.name}</th>{loaded.map(other => { const value = correlation(asset.returns, other.returns); return <td key={other.id} style={{ background: value === null ? 'transparent' : `rgba(${value >= 0 ? '55, 131, 106' : '188, 86, 81'}, ${Math.abs(value) * .28})` }}>{ratio(value)}</td> })}</tr>)}</tbody></table></div></section><PortfolioBuilder assets={loaded} weights={weights} setWeights={setWeights} total={weightsTotal} rebalance={rebalance} setRebalance={setRebalance} makePortfolio={makePortfolio} portfolio={portfolio} riskFreePct={riskFreePct} sendToProjection={sendToProjection}/></>}
   {loaded.length < 2 && <PortfolioBuilder assets={[]} weights={[]} setWeights={() => {}} total={0} rebalance={rebalance} setRebalance={setRebalance} makePortfolio={() => {}} portfolio={null} riskFreePct={riskFreePct} sendToProjection={sendToProjection} hidden/>}
  </> : <><div className="chart-toolbar"><label><input type="checkbox" checked={logScale} onChange={event => setLogScale(event.target.checked)}/> Log-scale growth chart</label><span>Charts use the aligned history where applicable.</span></div><StockCharts assets={loaded} logScale={logScale}/></>}</>}
  <footer className="page-footer"><span>Educational tool. Projections and analyses are hypothetical and not financial advice.</span><a href="/assumptions">Assumptions &amp; methodology</a></footer></div></section></main>
}

function PortfolioBuilder({ assets, weights, setWeights, total, rebalance, setRebalance, makePortfolio, portfolio, riskFreePct, sendToProjection, hidden = false }: { assets: AnalyzedAsset[]; weights: number[]; setWeights: (action: (current: number[]) => number[]) => void; total: number; rebalance: Rebalance; setRebalance: (value: Rebalance) => void; makePortfolio: () => void; portfolio: { asset: AnalyzedAsset; returns: number[]; points: PricePoint[] } | null; riskFreePct: number; sendToProjection: (name: string, returns: number[], factor: number, volatility: number, excessKurtosis: number) => void; hidden?: boolean }) {
  if (hidden || assets.length < 2) return null
  const equal = () => setWeights(() => assets.map(() => 100 / assets.length))
  const normalize = () => { if (total > 0) setWeights(current => current.map(value => value / total * 100)) }
  return <section className="stock-card portfolio-card"><header><div><h2>Portfolio builder</h2><p>Weighted sum of aligned asset returns, with optional periodic rebalancing.</p></div></header><div className="portfolio-actions"><button className="sample-button" onClick={equal}>Equal weight</button><button className="sample-button" onClick={normalize}>Normalize</button><span className={Math.abs(total - 100) < .01 ? 'weight-total valid' : 'weight-total'}>Total: {Number.isFinite(total) ? total.toFixed(1) : 'n/a'}%</span><label className="field rebalance-control"><span>Rebalance</span><select className="text-input" value={rebalance} onChange={event => setRebalance(event.target.value as Rebalance)}><option value="monthly">Monthly</option><option value="annually">Annually</option><option value="none">None</option></select></label></div><div className="weight-grid">{assets.map((asset, index) => <label className="field" key={asset.id}><span>{asset.name} weight</span><span className="input-shell"><input type="number" min="0" max="100" step="0.1" value={weights[index] ?? 0} onChange={event => setWeights(current => current.map((value, i) => i === index ? Math.min(100, Math.max(0, Number(event.target.value) || 0)) : value))}/><span className="input-affix">%</span></span></label>)}</div><button className="run-button stock-primary" onClick={makePortfolio} disabled={Math.abs(total - 100) > .01}>Calculate portfolio</button>{Math.abs(total - 100) > .01 && <p className="data-warning">Portfolio weights must total 100% before calculation.</p>}{portfolio && <><div className="stock-metric-grid portfolio-metrics"><Metric label="CAGR" value={currency(portfolio.asset.stats.cagr)}/><Metric label="Annualized volatility" value={currency(portfolio.asset.stats.volatility)}/><Metric label="Sharpe" value={ratio(portfolio.asset.stats.sharpe)}/><Metric label="Maximum drawdown" value={currency(portfolio.asset.stats.maxDrawdown)}/></div><div className="portfolio-growth"><h3>Portfolio growth of $10,000</h3><StockCharts assets={[portfolio.asset]} logScale={false}/></div><button className="text-action use-projection" onClick={() => sendToProjection('Portfolio', portfolio.returns, portfolio.asset.annualizationFactor, portfolio.asset.stats.volatility, portfolio.asset.stats.excessKurtosis)}>Use portfolio in projection <ArrowUpRight size={14}/></button></>}</section>
}
