import { NextResponse } from 'next/server'
import { GoogleGenAI, ThinkingLevel } from '@google/genai'
import { z } from 'zod'
import { parseSafeJson } from '../../../../lib/security'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_BODY_BYTES = 64 * 1024 // 64 KB cap
const ATTEMPT_TIMEOUT_MS = 25_000 // 25s per Gemini attempt (well under proxy 120s timeout)
const RETRY_ELAPSED_BUDGET_MS = 12_000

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

type GenerateContentFn = (params: {
  model: string
  contents: string
  config: {
    thinkingConfig: { thinkingLevel: ThinkingLevel }
    systemInstruction: string
  }
}) => Promise<{
  text?: string
  candidates?: Array<{
    finishReason?: string
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>
    }
  }>
  promptFeedback?: {
    blockReason?: string
    blockReasonMessage?: string
  }
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    totalTokenCount?: number
  }
}>

function extractCommentaryText(response: Awaited<ReturnType<GenerateContentFn>>): {
  text: string
  source: 'response.text' | 'candidates.parts' | 'empty'
} {
  const direct = typeof response.text === 'string' ? response.text.trim() : ''
  if (direct.length > 0) {
    return { text: direct, source: 'response.text' }
  }

  const parts = response.candidates?.[0]?.content?.parts
  if (Array.isArray(parts) && parts.length > 0) {
    const joined = parts
      .filter(part => !part.thought && typeof part.text === 'string' && part.text.trim().length > 0)
      .map(part => part.text!.trim())
      .join('\n\n')
      .trim()
    if (joined.length > 0) {
      return { text: joined, source: 'candidates.parts' }
    }
  }

  return { text: '', source: 'empty' }
}

function getUpstreamErrorDetails(err: unknown): {
  status: number
  code?: string
  message: string
  retryable: boolean
} {
  const anyErr = err as { status?: number; code?: string | number; message?: string } | null
  const rawMessage = anyErr?.message || (err instanceof Error ? err.message : String(err))
  const numericStatus = typeof anyErr?.status === 'number' ? anyErr.status : undefined
  const lower = rawMessage.toLowerCase()

  if (numericStatus === 400 && /api_key_invalid|api key/.test(lower)) {
    return {
      status: 400,
      code: 'API_KEY_INVALID',
      message: 'Configured GEMINI_API_KEY was rejected by Gemini API. Check Settings > Secrets.',
      retryable: false,
    }
  }
  if (numericStatus === 403 || /permission_denied/.test(lower)) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: 'Gemini API permission denied. Check GEMINI_API_KEY in Settings > Secrets.',
      retryable: false,
    }
  }
  if (numericStatus === 404 || /not_found/.test(lower)) {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: 'Configured Gemini model was not found or is unsupported.',
      retryable: false,
    }
  }
  if (numericStatus === 429 || /resource_exhausted|rate limit|quota/.test(lower)) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: 'Gemini API rate limit or quota exceeded. Please try again shortly.',
      retryable: true,
    }
  }
  if (
    numericStatus === 408 ||
    numericStatus === 504 ||
    (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) ||
    /timeout|timed out|aborted|etimedout/.test(lower)
  ) {
    return {
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
      message: 'Gemini analysis request timed out. Please try again.',
      retryable: true,
    }
  }
  if (
    (numericStatus !== undefined && numericStatus >= 500) ||
    /econnreset|enotfound|fetch failed|unavailable/.test(lower)
  ) {
    return {
      status: 502,
      code: 'UPSTREAM_TRANSIENT',
      message: 'Temporary error communicating with Gemini API. Please retry.',
      retryable: true,
    }
  }

  return {
    status: 502,
    code: typeof anyErr?.code === 'string' ? anyErr.code : 'UPSTREAM_ERROR',
    message: 'Unable to complete AI analysis at this time.',
    retryable: false,
  }
}

function logInfo(event: string, meta: Record<string, unknown>) {
  console.info(`${event} ${JSON.stringify(meta)}`)
}

function logWarn(event: string, meta: Record<string, unknown>) {
  console.warn(`${event} ${JSON.stringify(meta)}`)
}

function logError(event: string, meta: Record<string, unknown>) {
  console.error(`${event} ${JSON.stringify(meta)}`)
}

export async function POST(req: Request) {
  const requestId = crypto.randomUUID().slice(0, 8)
  const startedAt = Date.now()
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'

  logInfo('[ai/analyze] Request received', {
    requestId,
    clientIp,
    contentType: req.headers.get('content-type') ?? null,
    contentLength: req.headers.get('content-length') ?? null,
  })

  if (isRateLimited(clientIp)) {
    logWarn('[ai/analyze] Rate limit exceeded', { requestId, clientIp })
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please wait before requesting another AI analysis.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const contentLength = Number(req.headers.get('content-length') ?? '0')
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    logWarn('[ai/analyze] Content-Length exceeds cap', { requestId, contentLength, MAX_BODY_BYTES })
    return NextResponse.json(
      { error: 'Payload exceeds 64 KB limit.' },
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  let rawText = ''
  let rawBody: unknown
  try {
    rawText = await req.text()
    const byteLength = Buffer.byteLength(rawText, 'utf8')
    logInfo('[ai/analyze] Raw body read', {
      requestId,
      byteLength,
      charLength: rawText.length,
    })
    if (byteLength > MAX_BODY_BYTES) {
      logWarn('[ai/analyze] UTF-8 payload byteLength exceeds cap', { requestId, byteLength, MAX_BODY_BYTES })
      return NextResponse.json(
        { error: 'Payload exceeds 64 KB limit.' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    rawBody = parseSafeJson(rawText, MAX_BODY_BYTES)
  } catch (err) {
    logError('[ai/analyze] JSON parse/sanitization failure', {
      requestId,
      error: err instanceof Error ? err.message : String(err),
      preview: rawText.slice(0, 200),
    })
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const parsed = analyzeRequestSchema.safeParse(rawBody)
  if (!parsed.success) {
    logWarn('[ai/analyze] Schema validation failed', {
      requestId,
      issues: parsed.error.issues.map(issue => ({
        path: issue.path.join('.'),
        code: issue.code,
        message: issue.message,
      })),
    })
    return NextResponse.json(
      { error: 'Invalid simulation summary payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const data = parsed.data
  logInfo('[ai/analyze] Payload validated', {
    requestId,
    currency: data.currency,
    inflationAdjusted: data.inflationAdjusted,
    simulations: data.simulations,
    scenarioCount: data.scenarios.length,
    scenarioNames: data.scenarios.map(s => s.name),
    hasQuestion: Boolean(data.question),
  })

  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    logError('[ai/analyze] Missing GEMINI_API_KEY in server environment', { requestId })
    return NextResponse.json(
      { error: 'AI Portfolio Analyst requires GEMINI_API_KEY configured on the server.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: ATTEMPT_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  })

  const serializedPayload = JSON.stringify(data)
  const prompt = [
    `Analyze these Monte Carlo portfolio simulation outputs (Educational quantitative review, NOT financial advice):`,
    serializedPayload,
    data.question
      ? `User Focus Question: ${data.question}`
      : `Provide a concise quantitative diagnostic comparing scenarios, tail risk (P10 vs P90 dispersion), inflation/fee sensitivity, depletion drivers, and actionable sensitivity experiments to test next in the simulator.`,
  ].join('\n\n')

  const modelName = 'gemini-4-hydrogen'
  logInfo('[ai/analyze] Calling Gemini API', {
    requestId,
    model: modelName,
    timeoutMs: ATTEMPT_TIMEOUT_MS,
    promptChars: prompt.length,
    serializedPayloadBytes: Buffer.byteLength(serializedPayload, 'utf8'),
  })

  const maxAttempts = 2
  let lastError: unknown = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? req.signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([req.signal, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)])
          : AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)
        : req.signal

    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          abortSignal: attemptSignal,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are Pathwise Quantitative Analyst, an objective mathematical assistant explaining Monte Carlo portfolio projections, tail risk, dispersion, and fee/inflation mechanics. Keep explanations clear, concise (under 240 words), strictly grounded in the provided JSON numbers, and explicitly remind the user that outputs are hypothetical simulations and not financial advice.',
        },
      })

      const candidate = response.candidates?.[0]
      const extracted = extractCommentaryText(response as Awaited<ReturnType<GenerateContentFn>>)

      logInfo('[ai/analyze] Gemini response received', {
        requestId,
        attempt,
        durationMs: Date.now() - startedAt,
        candidateCount: response.candidates?.length ?? 0,
        finishReason: candidate?.finishReason ?? null,
        blockReason: response.promptFeedback?.blockReason ?? null,
        usageMetadata: response.usageMetadata ?? null,
        textSource: extracted.source,
        textLength: extracted.text.length,
      })

      if (!extracted.text) {
        logError('[ai/analyze] Gemini returned empty commentary text', {
          requestId,
          finishReason: candidate?.finishReason ?? null,
          promptFeedback: response.promptFeedback ?? null,
          partTypes: candidate?.content?.parts?.map(p => ({
            hasText: typeof p.text === 'string',
            textLen: typeof p.text === 'string' ? p.text.length : 0,
            thought: Boolean(p.thought),
          })) ?? [],
        })
        return NextResponse.json(
          {
            error: response.promptFeedback?.blockReason
              ? `AI commentary was blocked by safety filters (${response.promptFeedback.blockReason}).`
              : 'Gemini returned an empty commentary response. Please retry.',
          },
          { status: 502, headers: { 'Cache-Control': 'no-store' } },
        )
      }

      return NextResponse.json(
        {
          analysis: extracted.text,
          model: modelName,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    } catch (err) {
      lastError = err
      const elapsedMs = Date.now() - startedAt
      const details = getUpstreamErrorDetails(err)
      logError('[ai/analyze] Gemini API error', {
        requestId,
        attempt,
        maxAttempts,
        elapsedMs,
        status: details.status,
        code: details.code,
        retryable: details.retryable,
        message: err instanceof Error ? err.message : String(err),
      })

      if (req.signal?.aborted) {
        return NextResponse.json(
          { error: 'AI commentary request was cancelled.' },
          { status: 499, headers: { 'Cache-Control': 'no-store' } },
        )
      }

      if (details.retryable && attempt < maxAttempts && elapsedMs < RETRY_ELAPSED_BUDGET_MS) {
        await new Promise(resolve => setTimeout(resolve, 400 * attempt))
        continue
      }

      return NextResponse.json(
        { error: details.message },
        { status: details.status, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  }

  const fallbackDetails = getUpstreamErrorDetails(lastError)
  return NextResponse.json(
    { error: fallbackDetails.message },
    { status: fallbackDetails.status, headers: { 'Cache-Control': 'no-store' } },
  )
}
