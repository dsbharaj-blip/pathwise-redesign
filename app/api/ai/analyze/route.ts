import { NextResponse } from 'next/server'
import { GoogleGenAI, ThinkingLevel } from '@google/genai'
import { z } from 'zod'
import { parseSafeJson } from '../../../../lib/security'

const MAX_BODY_BYTES = 64 * 1024 // 64 KB cap

const scenarioDigestSchema = z.object({
  name: z.string().trim().min(1).max(40),
  startingBalance: z.number().finite().min(0),
  annualContribution: z.number().finite().min(0),
  accumulationYears: z.number().int().min(0).max(70),
  withdrawalYears: z.number().int().min(0).max(70),
  annualWithdrawalToday: z.number().finite().min(0),
  expectedReturnPct: z.number().finite(),
  volatilityPct: z.number().finite(),
  annualFeePct: z.number().finite(),
  distribution: z.string().max(32),
  terminalP10: z.number().finite(),
  terminalP50: z.number().finite(),
  terminalP90: z.number().finite(),
  terminalMean: z.number().finite(),
  probDepletion: z.number().finite().min(0).max(1),
  probBelowRealInvested: z.number().finite().min(0).max(1),
  probTargetReached: z.number().finite().min(0).max(1).nullable(),
})

const analyzeRequestSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  inflationAdjusted: z.boolean(),
  simulations: z.number().int().min(1).max(100_000),
  inflationMeanPct: z.number().finite(),
  inflationVolPct: z.number().finite(),
  targetToday: z.number().finite().nullable().optional(),
  question: z.string().trim().max(500).optional(),
  scenarios: z.array(scenarioDigestSchema).min(1).max(5),
})

// Simple per-IP sliding window rate limiter (10 requests / 60s)
const ipHits = new Map<string, number[]>()

function isRateLimited(ip: string, now = Date.now()): boolean {
  const windowMs = 60_000
  const maxReqs = 10
  const recent = (ipHits.get(ip) ?? []).filter(t => now - t < windowMs)
  if (recent.length >= maxReqs) {
    ipHits.set(ip, recent)
    return true
  }
  recent.push(now)
  ipHits.set(ip, recent)
  if (ipHits.size > 1000) {
    for (const [k, v] of ipHits.entries()) {
      if (v.every(t => now - t >= windowMs)) ipHits.delete(k)
    }
  }
  return false
}

export async function POST(req: Request) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please wait before requesting another AI analysis.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const contentLength = Number(req.headers.get('content-length') ?? '0')
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: 'Payload exceeds 64 KB limit.' },
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  let rawBody: unknown
  try {
    const text = await req.text()
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: 'Payload exceeds 64 KB limit.' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    rawBody = parseSafeJson(text, MAX_BODY_BYTES)
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const parsed = analyzeRequestSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid simulation summary payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return NextResponse.json(
      { error: 'AI Portfolio Analyst requires GEMINI_API_KEY configured on the server.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const data = parsed.data
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  })

  const prompt = [
    `Analyze these Monte Carlo portfolio simulation outputs (Educational quantitative review, NOT financial advice):`,
    JSON.stringify(data),
    data.question ? `User Focus Question: ${data.question}` : `Provide a concise quantitative diagnostic comparing scenarios, tail risk (P10 vs P90 dispersion), inflation/fee sensitivity, depletion drivers, and actionable sensitivity experiments to test next in the simulator.`,
  ].join('\n\n')

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are Pathwise Quantitative Analyst, an objective mathematical assistant explaining Monte Carlo portfolio projections, tail risk, dispersion, and fee/inflation mechanics. Keep explanations clear, concise (under 280 words), strictly grounded in the provided JSON numbers, and explicitly remind the user that outputs are hypothetical simulations and not financial advice.',
      },
    })

    return NextResponse.json(
      {
        analysis: response.text ?? 'No analysis returned.',
        model: 'gemini-4-hydrogen',
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    console.error('Gemini analyze route error:', err)
    return NextResponse.json(
      { error: 'Unable to complete AI analysis at this time.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
