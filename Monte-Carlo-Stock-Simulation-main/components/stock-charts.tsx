'use client'

import { useMemo, useState } from 'react'
import { CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar } from 'recharts'
import type { AnalyzedAsset } from '@/lib/stock-analysis'

const colors = ['#33836a', '#5878b8', '#d28b46', '#a1668b', '#55a6b7']
const pct = (value: number) => `${(value * 100).toFixed(1)}%`
const tipStyle = { borderRadius: 8, border: '1px solid #e4e9e5', fontSize: 11, boxShadow: '0 4px 14px #0001' }

export function StockCharts({ assets, logScale }: { assets: AnalyzedAsset[]; logScale: boolean }) {
  const [histogramId, setHistogramId] = useState(assets[0]?.id ?? '')
  const [heatmapId, setHeatmapId] = useState(assets[0]?.id ?? '')
  const growth = useMemo(() => {
    const base = assets[0]?.points[0].date
    const dates = [...new Set(assets.flatMap(asset => asset.points.filter(point => point.date >= base).map(point => point.date)))].sort()
    const maps = assets.map(asset => new Map(asset.points.map(point => [point.date, point.close])))
    const firstValues = maps.map(map => map.get(base!) ?? [...map.values()][0])
    return dates.map(date => {
      const row: Record<string, string | number | null> = { date }
      assets.forEach((asset, index) => { const price = maps[index].get(date); row[asset.id] = price === undefined ? null : 10000 * price / firstValues[index] })
      return row
    })
  }, [assets])
  const drawdown = useMemo(() => {
    const maps = assets.map(asset => new Map(asset.points.map(point => [point.date, point.close])))
    const dates = assets[0]?.points.map(point => point.date) ?? []
    const peaks = assets.map(asset => asset.points[0]?.close ?? 0)
    return dates.map(date => {
      const row: Record<string, string | number> = { date }
      assets.forEach((asset, index) => { const price = maps[index].get(date); if (price !== undefined) peaks[index] = Math.max(peaks[index], price); row[asset.id] = price === undefined || peaks[index] === 0 ? 0 : (price / peaks[index] - 1) * 100 })
      return row
    })
  }, [assets])
  const rolling = useMemo(() => {
    const byDate = new Map<string, Record<string, string | number | null>>()
    assets.forEach(asset => asset.stats.rollingVolatility.forEach(point => { const row = byDate.get(point.date) ?? { date: point.date }; row[asset.id] = point.value * 100; byDate.set(point.date, row) }))
    return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  }, [assets])
  const rollingReturns = useMemo(() => {
    const byDate = new Map<string, Record<string, string | number | null>>()
    assets.forEach(asset => asset.stats.rollingReturns.forEach(point => { const row = byDate.get(point.date) ?? { date: point.date }; row[asset.id] = point.value; byDate.set(point.date, row) }))
    return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  }, [assets])
  const histogramAsset = assets.find(asset => asset.id === histogramId) ?? assets[0]
  const histogram = useMemo(() => {
    const sample = histogramAsset?.returns ?? []
    const maxMagnitude = Math.max(.02, sample.reduce((max, value) => Math.max(max, Math.abs(value)), 0))
    const bins = 24, width = maxMagnitude * 2 / bins
    const avg = sample.reduce((sum, value) => sum + value, 0) / Math.max(1, sample.length)
    const sd = Math.sqrt(sample.reduce((sum, value) => sum + (value - avg) ** 2, 0) / Math.max(1, sample.length - 1))
    const counts = new Array<number>(bins).fill(0)
    for (const value of sample) counts[Math.min(bins - 1, Math.max(0, Math.floor((value + maxMagnitude) / width)))]++
    return Array.from({ length: bins }, (_, index) => {
      const lower = -maxMagnitude + index * width
      const center = lower + width / 2
      return { center: center * 100, count: counts[index], normal: sd > 0 ? Math.exp(-.5 * ((center - avg) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI)) * width * sample.length : 0 }
    })
  }, [histogramAsset])
  const monthly = useMemo(() => {
    const years = [...new Set(assets.flatMap(asset => asset.stats.monthlyReturns.map(item => item.year)))].sort()
    return years.map(year => ({ year, months: Array.from({ length: 12 }, (_, index) => assets.map(asset => ({ asset: asset.name, value: asset.stats.monthlyReturns.find(item => item.year === year && item.month === index + 1)?.value ?? null }))) }))
  }, [assets])
  if (!assets.length) return null
  return <div className="stock-chart-grid">
    <section className="stock-card stock-chart-card"><header><h3>Growth of $10,000</h3><span>Indexed from each asset&apos;s first price</span></header><ResponsiveContainer width="100%" height={250}><LineChart data={growth} margin={{ left: 8, right: 14, top: 10, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--stock-grid)"/><XAxis dataKey="date" tick={{ fontSize: 9 }} minTickGap={30}/><YAxis scale={logScale ? 'log' : 'auto'} domain={logScale ? ['auto', 'auto'] : [0, 'auto']} tick={{ fontSize: 9 }} tickFormatter={value => `$${Number(value).toLocaleString()}`}/><Tooltip contentStyle={tipStyle} formatter={(value) => [`$${Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}`, 'Value']}/>{assets.map((asset, index) => <Line key={asset.id} dataKey={asset.id} name={asset.name} stroke={colors[index % colors.length]} dot={false} strokeWidth={2} connectNulls/> )}</LineChart></ResponsiveContainer></section>
    <section className="stock-card stock-chart-card"><header><h3>Drawdown</h3><span>Distance from each prior peak</span></header><ResponsiveContainer width="100%" height={250}><LineChart data={drawdown} margin={{ left: 0, right: 14, top: 10, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--stock-grid)"/><XAxis dataKey="date" tick={{ fontSize: 9 }} minTickGap={30}/><YAxis tick={{ fontSize: 9 }} tickFormatter={v => `${v}%`}/><ReferenceLine y={0} stroke="#87918b"/><Tooltip contentStyle={tipStyle} formatter={value => [`${Number(value).toFixed(2)}%`, 'Drawdown']}/>{assets.map((asset, index) => <Line key={asset.id} dataKey={asset.id} name={asset.name} stroke={colors[index % colors.length]} dot={false} strokeWidth={1.7}/> )}</LineChart></ResponsiveContainer></section>
    <section className="stock-card stock-chart-card"><header><h3>Periodic return distribution</h3><select className="text-input chart-select" value={histogramAsset?.id ?? ''} onChange={event => setHistogramId(event.target.value)} aria-label="Histogram asset">{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></header><span className="chart-subtitle">Bars are observed returns; curve is normal comparison</span><ResponsiveContainer width="100%" height={250}><ComposedChart data={histogram} margin={{ left: 0, right: 14, top: 10, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--stock-grid)"/><XAxis dataKey="center" tick={{ fontSize: 9 }} tickFormatter={v => `${Number(v).toFixed(0)}%`}/><YAxis tick={{ fontSize: 9 }}/><Tooltip contentStyle={tipStyle} labelFormatter={v => `${Number(v).toFixed(1)}%`}/><Bar dataKey="count" name={histogramAsset?.name ?? 'Returns'} fill={colors[Math.max(0, assets.findIndex(asset => asset.id === histogramAsset?.id))]} opacity={.75}/><Line dataKey="normal" name="Normal comparison" stroke="#7b8580" strokeDasharray="4 3" dot={false}/></ComposedChart></ResponsiveContainer></section>
    {assets.some(asset => asset.stats.rollingVolatility.length > 0) && <section className="stock-card stock-chart-card"><header><h3>Rolling annualized volatility</h3><span>One-year rolling window</span></header><ResponsiveContainer width="100%" height={250}><LineChart data={rolling} margin={{ left: 0, right: 14, top: 10, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--stock-grid)"/><XAxis dataKey="date" tick={{ fontSize: 9 }} minTickGap={30}/><YAxis tick={{ fontSize: 9 }} tickFormatter={v => `${v}%`}/><Tooltip contentStyle={tipStyle}/>{assets.map((asset, index) => <Line key={asset.id} dataKey={asset.id} name={asset.name} stroke={colors[index % colors.length]} dot={false} strokeWidth={1.7}/> )}</LineChart></ResponsiveContainer></section>}
    {assets.some(asset => asset.stats.rollingReturns.length > 0) && <section className="stock-card stock-chart-card rolling-return-card"><header><h3>Rolling 1-year return</h3><span>Compounded return over the trailing year</span></header><ResponsiveContainer width="100%" height={250}><LineChart data={rollingReturns} margin={{ left: 0, right: 14, top: 10, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--stock-grid)"/><XAxis dataKey="date" tick={{ fontSize: 9 }} minTickGap={30}/><YAxis tick={{ fontSize: 9 }} tickFormatter={v => `${(v * 100).toFixed(0)}%`}/><Tooltip contentStyle={tipStyle} formatter={value => [pct(Number(value)), 'Return']}/><ReferenceLine y={0} stroke="#87918b"/>{assets.map((asset, index) => <Line key={asset.id} dataKey={asset.id} name={`${asset.name} trailing return`} stroke={colors[index % colors.length]} dot={false} strokeWidth={2}/> )}</LineChart></ResponsiveContainer></section>}
    {monthly.some(year => year.year && assets.some(asset => asset.stats.monthlyReturns.some(item => item.year === year.year)) && Date.parse(assets[0].points.at(-1)!.date) - Date.parse(assets[0].points[0].date) >= 2 * 365.2425 * 86400000) && <section className="stock-card heatmap-card"><header><h3>Monthly returns</h3><select className="text-input chart-select" value={assets.find(asset => asset.id === heatmapId)?.id ?? assets[0].id} onChange={event => setHeatmapId(event.target.value)} aria-label="Monthly return asset">{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></header><span className="chart-subtitle">Calendar-month performance</span><div className="heatmap-scroll"><table className="heatmap"><thead><tr><th>Year</th>{Array.from({ length: 12 }, (_, index) => <th key={index}>{new Date(2000, index).toLocaleString('en', { month: 'short' })}</th>)}</tr></thead><tbody>{monthly.map(row => <tr key={row.year}><th>{row.year}</th>{row.months.map((values, index) => { const selectedName = assets.find(asset => asset.id === heatmapId)?.name ?? assets[0].name; const value = values.find(item => item.asset === selectedName)?.value ?? null; const strength = value === null ? 0 : Math.min(.85, Math.abs(value) * 2.5); return <td key={index} title={value === null ? 'No data' : pct(value)} style={{ background: value === null ? 'transparent' : value >= 0 ? `rgba(44, 133, 99, ${strength})` : `rgba(191, 83, 77, ${strength})` }}>{value === null ? '—' : pct(value)}</td> })}</tr>)}</tbody></table></div></section>}
  </div>
}
