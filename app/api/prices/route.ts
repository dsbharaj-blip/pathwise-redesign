import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parsePriceCsv } from '../../../lib/stock-analysis'

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CACHE_ENTRIES = 250
const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024 // 5 MB safety cap
const UPSTREAM_TIMEOUT_MS = 10_000
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX_REQUESTS = 30

const vendorSeriesSchema = z.record(z.string(), z.record(z.string(), z.unknown()))
const vendorSchema = z.object({
  'Time Series (Daily)': vendorSeriesSchema.optional(),
  Note: z.string().optional(),
  Information: z.string().optional(),
  'Error Message': z.string().optional(),
}).passthrough()

const cache = new Map<string, { expiresAt: number; body: LookupBody }>()
const inFlight = new Map<string, Promise<LookupResult>>()
const ipHits = new Map<string, number[]>()
type LookupBody = { symbol: string; points: { date: string; close: number }[]; adjusted: boolean } | { error: string }
type LookupResult = { status: number; body: LookupBody }

export function __clearPriceLookupCache() {
  cache.clear()
  inFlight.clear()
  ipHits.clear()
}

function isRateLimited(ip: string, now = Date.now()): boolean {
  const recent = (ipHits.get(ip) ?? []).filter(t => now - t < RATE_LIMIT_WINDOW_MS)
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    ipHits.set(ip, recent)
    return true
  }
  recent.push(now)
  ipHits.set(ip, recent)
  if (ipHits.size > 1000) {
    for (const [k, v] of ipHits.entries()) {
      if (v.every(t => now - t >= RATE_LIMIT_WINDOW_MS)) ipHits.delete(k)
    }
  }
  return false
}

function setBoundedCache(key: string, entry: { expiresAt: number; body: LookupBody }) {
  const now = Date.now()
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of cache.entries()) {
      if (v.expiresAt <= now) cache.delete(k)
    }
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
  cache.set(key, entry)
}

function providerError(text: string, kind: 'information' | 'note' | 'error') {
  const message = text.toLowerCase()
  if (/premium|subscription|entitlement|plan|not available under/.test(message)) return 'This data requires a premium plan'
  if (kind === 'error') return 'Invalid ticker'
  return 'Daily request limit reached; try again after it resets or upload a CSV'
}

function json(result: LookupResult, cached = false) {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' }
  if (cached) headers['X-Price-Cache'] = 'HIT'
  return NextResponse.json(result.body, {
    status: result.status,
    headers,
  })
}

async function requestPrices(symbol: string, outputsize: 'compact' | 'full', key: string, premium: boolean): Promise<LookupResult> {
  const fn = premium ? 'TIME_SERIES_DAILY_ADJUSTED' : 'TIME_SERIES_DAILY'
  const cacheKey = `${symbol}:${fn}:${outputsize}`
  const now = Date.now()
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > now) return { status: 200, body: cached.body }
  if (cached) cache.delete(cacheKey)

  const active = inFlight.get(cacheKey)
  if (active) return active

  const lookup = (async (): Promise<LookupResult> => {
    try {
      const vendorUrl = new URL('https://www.alphavantage.co/query')
      vendorUrl.searchParams.set('function', fn)
      vendorUrl.searchParams.set('symbol', symbol)
      vendorUrl.searchParams.set('outputsize', outputsize)
      vendorUrl.searchParams.set('apikey', key)
      const response = await fetch(vendorUrl, {
        cache: 'no-store',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      })
      if (response.status === 429) return { status: 429, body: { error: 'Daily request limit reached; try again after it resets or upload a CSV' } }
      if (!response.ok) return { status: 502, body: { error: 'Upstream service unavailable' } }

      const contentLength = Number(response.headers.get('content-length') ?? '0')
      if (contentLength > MAX_UPSTREAM_BYTES) {
        return { status: 502, body: { error: 'Upstream response exceeded size limit' } }
      }

      const rawText = await response.text()
      if (rawText.length > MAX_UPSTREAM_BYTES) {
        return { status: 502, body: { error: 'Upstream response exceeded size limit' } }
      }

      const parsed = vendorSchema.safeParse(JSON.parse(rawText))
      if (!parsed.success) return { status: 502, body: { error: 'Upstream service unavailable' } }
      const payload = parsed.data
      if (payload.Information) {
        const error = providerError(payload.Information, 'information')
        return { status: error === 'This data requires a premium plan' ? 403 : 429, body: { error } }
      }
      if (payload.Note) {
        const error = providerError(payload.Note, 'note')
        return { status: error === 'This data requires a premium plan' ? 403 : 429, body: { error } }
      }
      if (payload['Error Message']) {
        const error = providerError(payload['Error Message'], 'error')
        return { status: error === 'This data requires a premium plan' ? 403 : 404, body: { error } }
      }

      const series = payload['Time Series (Daily)']
      if (!series || !Object.keys(series).length) return { status: 404, body: { error: 'Invalid ticker' } }
      const rows = Object.entries(series).map(([date, values]) => {
        const close = values['5. adjusted close'] ?? values['4. close']
        return { date, close: typeof close === 'string' ? close : '' }
      })
      const csv = ['Date,Close', ...rows.map(row => `${row.date},${row.close}`)].join('\n')
      let parsedCsv: ReturnType<typeof parsePriceCsv>
      try {
        parsedCsv = parsePriceCsv(csv, 'YYYY-MM-DD', symbol, `ticker-${symbol}`)
      } catch {
        return { status: 422, body: { error: 'Not enough valid price history; choose full history or upload a CSV' } }
      }
      const adjusted = rows.length > 0 && rows.every(row => typeof series[row.date]?.['5. adjusted close'] === 'string')
      const result: LookupResult = {
        status: 200,
        body: { symbol, points: parsedCsv.points, adjusted },
      }
      setBoundedCache(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, body: result.body })
      return result
    } catch {
      return { status: 502, body: { error: 'Upstream service unavailable' } }
    }
  })()

  inFlight.set(cacheKey, lookup)
  try {
    return await lookup
  } finally {
    if (inFlight.get(cacheKey) === lookup) inFlight.delete(cacheKey)
  }
}

export async function GET(request: Request) {
  const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: 'Too many ticker lookup requests; please wait a minute and retry.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const key = process.env.ALPHAVANTAGE_API_KEY
  const url = new URL(request.url)
  const symbol = url.searchParams.get('symbol')?.trim().toUpperCase()
  if (!symbol) return NextResponse.json({ available: Boolean(key) }, { headers: { 'Cache-Control': 'no-store' } })
  if (!/^[A-Z0-9.^_-]{1,12}$/.test(symbol)) {
    return NextResponse.json({ error: 'Invalid ticker' }, { status: 400, headers: { 'Cache-Control': 'no-store' } })
  }
  if (!key) {
    return NextResponse.json(
      { error: 'Ticker lookup is unavailable; upload a CSV instead' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const outputsize = url.searchParams.get('outputsize') === 'full' ? 'full' : 'compact'
  const premium = process.env.ALPHAVANTAGE_PREMIUM === 'true'
  const fn = premium ? 'TIME_SERIES_DAILY_ADJUSTED' : 'TIME_SERIES_DAILY'
  const cacheKey = `${symbol}:${fn}:${outputsize}`
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return json({ status: 200, body: cached.body }, true)
  return json(await requestPrices(symbol, outputsize, key, premium))
}
