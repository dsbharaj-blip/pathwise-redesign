import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __clearPriceLookupCache, GET } from '../app/api/prices/route'

const originalApiKey = process.env.ALPHAVANTAGE_API_KEY
const originalPremium = process.env.ALPHAVANTAGE_PREMIUM

function dailyPayload(field = '4. close') {
  const series = Object.fromEntries(Array.from({ length: 65 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 0, 1 + index)).toISOString().slice(0, 10)
    return [date, { [field]: String(100 + index) }]
  }))
  return { 'Time Series (Daily)': series }
}

function request(symbol = 'AAPL') {
  return new Request(`http://localhost/api/prices?symbol=${symbol}`)
}

describe('ticker price API route', () => {
  beforeEach(() => {
    process.env.ALPHAVANTAGE_API_KEY = 'test-key'
    delete process.env.ALPHAVANTAGE_PREMIUM
    __clearPriceLookupCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    __clearPriceLookupCache()
    if (originalApiKey === undefined) delete process.env.ALPHAVANTAGE_API_KEY
    else process.env.ALPHAVANTAGE_API_KEY = originalApiKey
    if (originalPremium === undefined) delete process.env.ALPHAVANTAGE_PREMIUM
    else process.env.ALPHAVANTAGE_PREMIUM = originalPremium
  })

  it('returns cleaned daily prices after one upstream request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(dailyPayload()), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(request())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.symbol).toBe('AAPL')
    expect(body.points).toHaveLength(65)
    expect(body.adjusted).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const upstreamUrl = new URL(fetchMock.mock.calls[0][0].toString())
    expect(upstreamUrl.searchParams.get('function')).toBe('TIME_SERIES_DAILY')
    expect(upstreamUrl.searchParams.get('outputsize')).toBe('compact')
  })

  it('uses the adjusted endpoint only when the premium environment flag is true', async () => {
    process.env.ALPHAVANTAGE_PREMIUM = 'true'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(dailyPayload('5. adjusted close')), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(request())
    const body = await response.json()
    const upstreamUrl = new URL(fetchMock.mock.calls[0][0].toString())
    expect(upstreamUrl.searchParams.get('function')).toBe('TIME_SERIES_DAILY_ADJUSTED')
    expect(body.adjusted).toBe(true)
  })

  it('maps Alpha Vantage Information rate-limit bodies to a clear limit response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ Information: 'Please consider the API call frequency per minute.' }), { status: 200 })))
    const response = await GET(request())
    expect(response.status).toBe(429)
    expect((await response.json()).error).toBe('Daily request limit reached; try again after it resets or upload a CSV')
  })

  it('maps premium plan responses distinctly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ Information: 'This endpoint is not available under the current premium plan.' }), { status: 200 })))
    const response = await GET(request())
    expect(response.status).toBe(403)
    expect((await response.json()).error).toBe('This data requires a premium plan')
  })

  it('maps provider invalid ticker errors without exposing upstream text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ 'Error Message': 'Invalid API call. Please retry or visit docs.' }), { status: 200 })))
    const response = await GET(request('NOTREAL'))
    expect(response.status).toBe(404)
    expect((await response.json()).error).toBe('Invalid ticker')
  })

  it('maps network failures to a safe upstream message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('secret and provider details')))
    const response = await GET(request())
    expect(response.status).toBe(502)
    expect((await response.json()).error).toBe('Upstream service unavailable')
  })

  it('shares one upstream request for simultaneous identical lookups', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => {
      await Promise.resolve()
      return new Response(JSON.stringify(dailyPayload()), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const [first, second] = await Promise.all([GET(request()), GET(request())])
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('serves a 24-hour cache hit without another upstream request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(dailyPayload()), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const first = await GET(request())
    const second = await GET(request())
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(second.headers.get('X-Price-Cache')).toBe('HIT')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
