import { describe, it, expect, beforeEach, afterEach } from 'vitest'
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

describe('/api/ai/analyze route security & schema', () => {
  const prevKey = process.env.GEMINI_API_KEY

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY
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
})
