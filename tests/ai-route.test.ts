import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const mockGenerateContent = vi.fn()
const mockCtorArgs: unknown[] = []

vi.mock('@google/genai', async importOriginal => {
  const actual = await importOriginal<typeof import('@google/genai')>()
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
      }
      constructor(opts: unknown) {
        mockCtorArgs.push(opts)
      }
    },
  }
})

import { POST } from '../app/api/ai/analyze/route'

const validPayload = {
  currency: 'USD',
  inflationAdjusted: true,
  simulations: 10000,
  inflationMeanPct: 2.5,
  inflationVolPct: 1.0,
  targetToday: 1000000,
  scenarios: [
    {
      name: 'Base Plan',
      startingBalance: 25000,
      annualContribution: 8000,
      accumulationYears: 25,
      withdrawalYears: 5,
      annualWithdrawalToday: 40000,
      expectedReturnPct: 7.5,
      volatilityPct: 14,
      annualFeePct: 0.25,
      distribution: 'lognormal',
      terminalP10: 210000,
      terminalP50: 680000,
      terminalP90: 1450000,
      terminalMean: 790000,
      probDepletion: 0.04,
      probBelowRealInvested: 0.12,
      probTargetReached: 0.34,
    },
  ],
}

describe('/api/ai/analyze route security, schema & Gemini integration', () => {
  const prevKey = process.env.GEMINI_API_KEY

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY
    mockGenerateContent.mockReset()
    mockCtorArgs.length = 0
  })

  afterEach(() => {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey
    else delete process.env.GEMINI_API_KEY
  })

  it('rejects malformed payloads with HTTP 400', async () => {
    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({ currency: 'INVALID', scenarios: [] }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('rejects payloads larger than 64 KB with HTTP 413', async () => {
    const oversized = JSON.stringify({
      ...validPayload,
      question: 'A'.repeat(70_000),
    })
    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: oversized,
    })
    const res = await POST(req)
    expect(res.status).toBe(413)
  })

  it('returns clean 503 service unavailable when GEMINI_API_KEY is missing (never fabricates analysis)', async () => {
    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.error).toContain('GEMINI_API_KEY')
  })

  it('forwards simulation summary to Gemini and returns parsed commentary', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Median terminal wealth reaches $680,000 in real terms. Hypothetical simulation, not financial advice.',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 20, totalTokenCount: 140 },
    })

    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.model).toBe('gemini-4-hydrogen')
    expect(body.analysis).toContain('Median terminal wealth reaches $680,000')
    expect(mockCtorArgs[0]).toMatchObject({
      apiKey: 'test-gemini-key',
      httpOptions: { timeout: 25_000, headers: { 'User-Agent': 'aistudio-build' } },
    })
    expect(mockGenerateContent).toHaveBeenCalledTimes(1)
    expect(mockGenerateContent.mock.calls[0][0].contents).toContain('"terminalP50":680000')
  })

  it('falls back to non-thought candidate parts when response.text is empty', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    mockGenerateContent.mockResolvedValueOnce({
      text: '',
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { text: 'internal reasoning', thought: true },
              { text: 'P10 to P90 dispersion spans $210k to $1.45M.' },
            ],
          },
        },
      ],
    })

    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.analysis).toBe('P10 to P90 dispersion spans $210k to $1.45M.')
  })

  it('returns HTTP 502 instead of empty commentary when Gemini returns no text', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    mockGenerateContent.mockResolvedValueOnce({
      text: '   ',
      candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }],
      promptFeedback: { blockReason: 'SAFETY' },
    })

    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.6' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.error).toContain('SAFETY')
  })

  it('propagates permission denied errors cleanly with HTTP 403', async () => {
    process.env.GEMINI_API_KEY = 'bad-key'
    mockGenerateContent.mockRejectedValueOnce(Object.assign(new Error('PERMISSION_DENIED: invalid key'), { status: 403 }))

    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toContain('GEMINI_API_KEY')
  })

  it('returns HTTP 504 on upstream timeout instead of hanging indefinitely', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    mockGenerateContent
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))

    const req = new Request('http://localhost:3000/api/ai/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
      body: JSON.stringify(validPayload),
    })
    const res = await POST(req)
    expect(res.status).toBe(504)
    const body = await res.json()
    expect(body.error).toContain('timed out')
  })
})
