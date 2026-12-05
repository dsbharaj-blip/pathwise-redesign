import Papa from 'papaparse'
import { z } from 'zod'

export const riskFreeRateSchema = z.number().finite().min(-5).max(30)
export const pricePointSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value), close: z.number().finite().positive() })
export const stockAssetSchema = z.object({ id: z.string().min(1), name: z.string().min(1).max(30), points: z.array(pricePointSchema).min(60) })
export const priceLookupResponseSchema = z.object({ symbol: z.string().min(1).max(12), points: z.array(pricePointSchema).min(60), adjusted: z.boolean().optional() })
export const priceLookupAvailabilitySchema = z.object({ available: z.boolean() })
export type PricePoint = z.infer<typeof pricePointSchema>
export type StockAsset = z.infer<typeof stockAssetSchema>
export type Frequency = 'daily' | 'weekly' | 'monthly'
export type StockStats = {
  cagr: number; volatility: number; bestPeriod: number; worstPeriod: number; positivePeriods: number
  maxDrawdown: number; drawdownStart: string; drawdownTrough: string; drawdownRecovery: string | null
  currentDrawdown: number; longestUnderwaterDays: number; sharpe: number | null; sortino: number | null; calmar: number | null
  var95: number; expectedShortfall95: number; skewness: number; excessKurtosis: number; rollingReturns: { date: string; value: number }[]
  rollingVolatility: { date: string; value: number }[]; monthlyReturns: { year: number; month: number; value: number }[]
}
export type AnalyzedAsset = StockAsset & { frequency: Frequency; annualizationFactor: number; droppedRows: number; warnings: string[]; gapDates: string[]; returns: number[]; stats: StockStats }

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0 }
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const stdev = (values: number[]) => { if (values.length < 2) return 0; const avg = mean(values); return Math.sqrt(values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1)) }
const percentile = (values: number[], p: number) => { const sorted = [...values].sort((a, b) => a - b); if (!sorted.length) return 0; const position = (sorted.length - 1) * p; const low = Math.floor(position), high = Math.ceil(position); return sorted[low] + (sorted[high] - sorted[low]) * (position - low) }
const fmtDate = (date: Date) => date.toISOString().slice(0, 10)

function parseDate(value: unknown, format: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY') {
  const text = String(value ?? '').trim()
  let year: number, month: number, day: number
  if (format === 'YYYY-MM-DD') {
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
    if (!match) return null
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3])
  } else {
    const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text)
    if (!match) return null
    month = Number(format === 'MM/DD/YYYY' ? match[1] : match[2]); day = Number(format === 'MM/DD/YYYY' ? match[2] : match[1]); year = Number(match[3])
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? fmtDate(date) : null
}

export function parsePriceCsv(text: string, format: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY' = 'YYYY-MM-DD', name = 'Uploaded asset', id = crypto.randomUUID()) {
  const normalizedText = text.trim().replace(/(?<=\\d),(?=\\d{3}(?:\\.\\d+)?(?:,|$))/g, '')
  const parsed = Papa.parse<Record<string, unknown>>(normalizedText, { header: true, skipEmptyLines: true, delimiter: '', transformHeader: header => header.trim().toLowerCase() })
  if (parsed.errors.length) throw new Error(`Could not read this CSV cleanly (${parsed.errors[0].message}). Check the delimiter, headers and row values.`)
  const headers = Object.keys(parsed.data[0] ?? {})
  const dateHeader = headers.find(header => header === 'date' || header === 'timestamp')
  const closeHeader = headers.find(header => header === 'adj close' || header === 'adjusted close' || header === 'adj_close') ?? headers.find(header => header === 'close')
  if (!dateHeader || !closeHeader) throw new Error('CSV needs Date and Close columns. Adjusted Close is preferred when available.')
  const droppedRows = parsed.data.length
  const byDate = new Map<string, PricePoint>()
  for (const row of parsed.data) {
    const date = parseDate(row[dateHeader], format)
    const rawPrice = String(row[closeHeader] ?? '').replace(/[$,\s]/g, '')
    const close = Number(rawPrice)
    if (!date || !Number.isFinite(close) || close <= 0) continue
    byDate.set(date, { date, close })
  }
  const points = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
  if (points.length < 60) {
    const invalidRows = droppedRows - points.length
    const detail = invalidRows > 0 ? ` ${invalidRows} row${invalidRows === 1 ? ' was' : 's were'} discarded for invalid dates or prices.` : ''
    throw new Error(`At least 60 valid price observations are required; found ${points.length}.${detail}`)
  }
  const asset = stockAssetSchema.safeParse({ id, name: name.trim().slice(0, 30) || 'Uploaded asset', points })
  if (!asset.success) throw new Error('The price data did not pass validation.')
  return { id, name: asset.data.name, points, droppedRows: droppedRows - points.length }
}

function classifyFrequency(points: PricePoint[]) {
  const gaps = points.slice(1).map((point, index) => (Date.parse(point.date) - Date.parse(points[index].date)) / 86400000)
  const typicalGap = median(gaps)
  if (typicalGap <= 2.5) return { frequency: 'daily' as const, annualizationFactor: 252 }
  if (typicalGap <= 10) return { frequency: 'weekly' as const, annualizationFactor: 52 }
  return { frequency: 'monthly' as const, annualizationFactor: 12 }
}

export function analyzePrices(asset: StockAsset, riskFreeAnnualPct = 2): AnalyzedAsset {
  const points = [...asset.points].sort((a, b) => a.date.localeCompare(b.date))
  if (points.length < 2 || points.some(point => !pricePointSchema.safeParse(point).success)) throw new Error('At least two valid positive closing prices with real dates are required.')
  if (points.some((point, index) => index > 0 && point.date === points[index - 1].date)) throw new Error('Price data contains duplicate dates.')
  const { frequency, annualizationFactor } = classifyFrequency(points)
  const returns = points.slice(1).map((point, index) => point.close / points[index].close - 1)
  if (returns.some(value => !Number.isFinite(value) || value <= -1 || value > 100)) throw new Error('Price data contains an invalid or extreme one-period return. Check for unadjusted prices or malformed values.')
  const periodDays = points.slice(1).map((point, index) => (Date.parse(point.date) - Date.parse(points[index].date)) / 86400000)
  const gapDates = periodDays.flatMap((days, index) => days > 10 ? [points[index + 1].date] : [])
  const elapsedYears = (Date.parse(points.at(-1)!.date) - Date.parse(points[0].date)) / 86400000 / 365.2425
  const annualLogGrowth = elapsedYears > 0 ? (Math.log(points.at(-1)!.close) - Math.log(points[0].close)) / elapsedYears : 0
  if (!Number.isFinite(annualLogGrowth) || annualLogGrowth > Math.log(Number.MAX_VALUE)) throw new Error('The price range produces an unrepresentable annualized return.')
  const cagr = Math.expm1(annualLogGrowth)
  const validRiskFree = riskFreeRateSchema.safeParse(riskFreeAnnualPct)
  const safeRiskFreePct = validRiskFree.success ? validRiskFree.data : 2
  const periodicRiskFree = (1 + safeRiskFreePct / 100) ** (1 / annualizationFactor) - 1
  const returnMean = mean(returns)
  const periodicVol = stdev(returns)
  const volatility = periodicVol * Math.sqrt(annualizationFactor)
  const excess = returns.map(value => value - periodicRiskFree)
  const sharpe = periodicVol > 0 ? mean(excess) / periodicVol * Math.sqrt(annualizationFactor) : null
  const downside = Math.sqrt(mean(returns.map(value => Math.min(0, value - periodicRiskFree) ** 2)))
  const sortino = downside > 0 ? mean(excess) / downside * Math.sqrt(annualizationFactor) : null
  let peak = points[0].close, peakIndex = 0, maxDrawdown = 0, maxStart = 0, maxTrough = 0
  let underwaterStart: number | null = null, longestUnderwaterDays = 0
  for (let index = 0; index < points.length; index++) {
    const price = points[index].close
    if (price >= peak) {
      if (underwaterStart !== null) longestUnderwaterDays = Math.max(longestUnderwaterDays, Date.parse(points[index].date) - Date.parse(points[underwaterStart].date))
      underwaterStart = null; peak = price; peakIndex = index
    } else {
      if (underwaterStart === null) underwaterStart = peakIndex
      const drawdown = price / peak - 1
      if (drawdown < maxDrawdown) { maxDrawdown = drawdown; maxStart = peakIndex; maxTrough = index }
    }
  }
  if (underwaterStart !== null) longestUnderwaterDays = Math.max(longestUnderwaterDays, Date.parse(points.at(-1)!.date) - Date.parse(points[underwaterStart].date))
  let recoveryIndex = maxTrough + 1
  while (recoveryIndex < points.length && points[recoveryIndex].close < points[maxStart].close) recoveryIndex++
  const currentDrawdown = points.at(-1)!.close / peak - 1
  const sortedReturns = [...returns].sort((a, b) => a - b)
  const tailLength = Math.max(1, Math.ceil(sortedReturns.length * .05))
  const tail = sortedReturns.slice(0, tailLength)
  const skewness = periodicVol > 0 ? mean(returns.map(value => ((value - returnMean) / periodicVol) ** 3)) : 0
  const excessKurtosis = periodicVol > 0 ? mean(returns.map(value => ((value - returnMean) / periodicVol) ** 4)) - 3 : 0
  const rollingReturns: { date: string; value: number }[] = []
  const rollingVolatility: { date: string; value: number }[] = []
  for (let end = annualizationFactor; end < returns.length; end++) {
    const slice = returns.slice(end - annualizationFactor, end)
    rollingReturns.push({ date: points[end + 1].date, value: slice.reduce((product, value) => product * (1 + value), 1) - 1 })
    rollingVolatility.push({ date: points[end + 1].date, value: stdev(slice) * Math.sqrt(annualizationFactor) })
  }
  const monthMap = new Map<string, number>()
  for (let index = 1; index < points.length; index++) {
    const month = points[index].date.slice(0, 7)
    const periodReturn = points[index].close / points[index - 1].close - 1
    monthMap.set(month, (monthMap.get(month) ?? 1) * (1 + periodReturn))
  }
  const monthlyReturns = [...monthMap].map(([month, product]) => ({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)), value: product - 1 }))
  const warnings = [
    ...(frequency === 'daily' && points.length < 252 ? ['Fewer than 252 daily observations; estimates may be unstable.'] : []),
    ...(frequency === 'monthly' && points.length < 36 ? ['Fewer than 36 monthly observations; estimates may be unstable.'] : []),
    ...(gapDates.length ? [`${gapDates.length} gap(s) exceed 10 days.`] : []),
    ...(excessKurtosis > 1 ? ['Returns show fat tails; extreme outcomes may be more common than a normal distribution suggests.'] : []),
  ]
  return { ...asset, points, frequency, annualizationFactor, droppedRows: 0, warnings, gapDates, returns, stats: { cagr, volatility, bestPeriod: returns.reduce((best, value) => Math.max(best, value), -Infinity), worstPeriod: returns.reduce((worst, value) => Math.min(worst, value), Infinity), positivePeriods: returns.filter(value => value > 0).length / returns.length * 100, maxDrawdown, drawdownStart: points[maxStart].date, drawdownTrough: points[maxTrough].date, drawdownRecovery: recoveryIndex < points.length ? points[recoveryIndex].date : null, currentDrawdown, longestUnderwaterDays: longestUnderwaterDays / 86400000, sharpe, sortino, calmar: maxDrawdown < 0 ? cagr / Math.abs(maxDrawdown) : null, var95: percentile(returns, .05), expectedShortfall95: mean(tail), skewness, excessKurtosis, rollingReturns, rollingVolatility, monthlyReturns } }
}

export function alignAssets(assets: AnalyzedAsset[]) {
  if (assets.length < 2) return { assets, dates: assets[0]?.points.map(point => point.date) ?? [], droppedRows: Object.fromEntries(assets.map(asset => [asset.id, 0])) }
  const lower = Math.max(...assets.map(asset => Date.parse(asset.points[0].date)))
  const upper = Math.min(...assets.map(asset => Date.parse(asset.points.at(-1)!.date)))
  const commonDates = new Set(assets[0].points.filter(point => Date.parse(point.date) >= lower && Date.parse(point.date) <= upper).map(point => point.date))
  for (const asset of assets.slice(1)) {
    const dates = new Set(asset.points.filter(point => Date.parse(point.date) >= lower && Date.parse(point.date) <= upper).map(point => point.date))
    for (const date of commonDates) if (!dates.has(date)) commonDates.delete(date)
  }
  const dates = [...commonDates].sort()
  if (dates.length < 60) throw new Error('At least 60 common observations are required after date alignment.')
  const aligned = assets.map(asset => {
    const before = asset.points.length
    const points = asset.points.filter(point => commonDates.has(point.date))
    const analyzed = analyzePrices({ ...asset, points })
    return { ...analyzed, droppedRows: asset.droppedRows + before - points.length }
  })
  return { assets: aligned, dates, droppedRows: Object.fromEntries(aligned.map(asset => [asset.id, asset.droppedRows])) }
}

export function correlation(a: number[], b: number[]) {
  const n = Math.min(a.length, b.length)
  if (n < 2) return null
  const avgA = mean(a.slice(0, n)), avgB = mean(b.slice(0, n))
  const cov = a.slice(0, n).reduce((sum, value, index) => sum + (value - avgA) * (b[index] - avgB), 0)
  const varA = a.slice(0, n).reduce((sum, value) => sum + (value - avgA) ** 2, 0)
  const varB = b.slice(0, n).reduce((sum, value) => sum + (value - avgB) ** 2, 0)
  return varA > 0 && varB > 0 ? cov / Math.sqrt(varA * varB) : null
}

export function benchmarkStats(assetReturns: number[], benchmarkReturns: number[], riskFreeAnnualPct: number, annualizationFactor: number) {
  const n = Math.min(assetReturns.length, benchmarkReturns.length)
  if (n < 2) return { beta: null, alpha: null, correlation: null, trackingError: null, informationRatio: null }
  const asset = assetReturns.slice(0, n), benchmark = benchmarkReturns.slice(0, n)
  const avgA = mean(asset), avgB = mean(benchmark)
  const varB = benchmark.reduce((sum, value) => sum + (value - avgB) ** 2, 0) / (n - 1)
  const beta = varB > 0 ? asset.reduce((sum, value, index) => sum + (value - avgA) * (benchmark[index] - avgB), 0) / ((n - 1) * varB) : null
  const periodicRiskFree = (1 + riskFreeAnnualPct / 100) ** (1 / annualizationFactor) - 1
  const alpha = beta === null ? null : (avgA - periodicRiskFree - beta * (avgB - periodicRiskFree)) * annualizationFactor
  const active = asset.map((value, index) => value - benchmark[index])
  const trackingError = stdev(active) * Math.sqrt(annualizationFactor)
  return { beta, alpha, correlation: correlation(asset, benchmark), trackingError, informationRatio: trackingError > 0 ? mean(active) * annualizationFactor / trackingError : null }
}

export function portfolioPeriodReturns(assets: AnalyzedAsset[], weights: number[], rebalance: 'monthly' | 'annually' | 'none') {
  if (!assets.length || weights.length !== assets.length) return []
  const pointMaps = assets.map(asset => new Map(asset.points.map(point => [point.date, point.close])))
  const dates = assets[0].points.map(point => point.date).filter(date => pointMaps.every(map => map.has(date)))
  if (dates.length < 2) return []
  const returns = assets.map((asset, index) => dates.slice(1).map((date, period) => pointMaps[index].get(date)! / pointMaps[index].get(dates[period])! - 1))
  const values = [...weights]
  const result: number[] = []
  for (let period = 0; period < dates.length - 1; period++) {
    const total = values.reduce((sum, value) => sum + value, 0)
    const periodReturn = returns.reduce((sum, assetReturns, index) => sum + (total ? values[index] / total : 0) * assetReturns[period], 0)
    result.push(periodReturn)
    for (let index = 0; index < values.length; index++) values[index] *= 1 + returns[index][period]
    const changedMonth = dates[period].slice(0, 7) !== dates[period + 1].slice(0, 7)
    const changedYear = dates[period].slice(0, 4) !== dates[period + 1].slice(0, 4)
    if ((rebalance === 'monthly' && changedMonth) || (rebalance === 'annually' && changedYear)) for (let index = 0; index < values.length; index++) values[index] = weights[index]
  }
  return result
}
