'use client'

import React, { useState } from 'react'
import { AlertCircle, ChevronDown, ChevronUp, Loader2, Send, Sparkles } from 'lucide-react'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'

interface AiAnalystPanelProps {
  scenarios: Scenario[]
  settings: GlobalSettings
  results: RunResult | null
  adjusted: boolean
  currency: string
}

function finiteOr(value: number | undefined | null, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function renderInlineBold(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>
  })
}

function CommentaryContent({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  return (
    <div className="space-y-2 text-xs text-slate-200 leading-relaxed font-sans">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim()
        if (!trimmed) return null
        if (/^#{1,4}\s+/.test(trimmed)) {
          const heading = trimmed.replace(/^#{1,4}\s+/, '')
          return (
            <h4 key={idx} className="text-xs font-semibold text-sky-300 pt-1">
              {renderInlineBold(heading)}
            </h4>
          )
        }
        if (/^[-*•]\s+/.test(trimmed)) {
          const item = trimmed.replace(/^[-*•]\s+/, '')
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-indigo-400 mt-0.5">•</span>
              <span>{renderInlineBold(item)}</span>
            </div>
          )
        }
        return <p key={idx}>{renderInlineBold(trimmed)}</p>
      })}
    </div>
  )
}

export function AiAnalystPanel({
  scenarios,
  settings,
  results,
  adjusted,
  currency,
}: AiAnalystPanelProps) {
  const [expanded, setExpanded] = useState(false)
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [analysis, setAnalysis] = useState<string | null>(null)
  const [modelName, setModelName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleAnalyze = async (customQuestion?: string) => {
    if (!results || loading) return
    setExpanded(true)
    setLoading(true)
    setError(null)

    try {
      const scenarioDigests = scenarios
        .map(sc => {
          const res = results.scenarios.find(r => r.scenarioId === sc.id)
          if (!res) return null
          const bands = adjusted ? res.real : res.nominal
          const lastYr = bands.p50.length - 1
          const finals = adjusted ? res.finalReal : res.finalNominal
          const targetToday = finiteOr(settings.targetToday, 0)
          let probTargetReached: number | null = null
          if (targetToday > 0 && finals.length > 0) {
            let hits = 0
            for (let i = 0; i < finals.length; i++) {
              if (finals[i] >= targetToday) hits++
            }
            probTargetReached = Math.min(1, Math.max(0, finiteOr(hits / finals.length, 0)))
          }

          return {
            name: sc.name.trim().slice(0, 40) || 'Scenario',
            startingBalance: Math.max(0, finiteOr(sc.startingBalance, 0)),
            annualContribution: Math.max(0, finiteOr(sc.annualContribution, 0)),
            accumulationYears: Math.min(70, Math.max(0, Math.round(finiteOr(sc.accumulationYears, 0)))),
            withdrawalYears: Math.min(70, Math.max(0, Math.round(finiteOr(sc.withdrawalYears, 0)))),
            annualWithdrawalToday: Math.max(0, finiteOr(sc.annualWithdrawalToday, 0)),
            expectedReturnPct: finiteOr(sc.expectedReturnPct, 0),
            volatilityPct: finiteOr(sc.volatilityPct, 0),
            annualFeePct: finiteOr(sc.annualFeePct, 0),
            distribution: sc.distribution || 'lognormal',
            terminalP10: lastYr >= 0 ? finiteOr(bands.p10[lastYr], 0) : 0,
            terminalP50: lastYr >= 0 ? finiteOr(bands.p50[lastYr], 0) : 0,
            terminalP90: lastYr >= 0 ? finiteOr(bands.p90[lastYr], 0) : 0,
            terminalMean: lastYr >= 0 ? finiteOr(bands.mean[lastYr], 0) : 0,
            probDepletion: Math.min(1, Math.max(0, finiteOr(res.probDepletion, 0))),
            probBelowRealInvested: Math.min(1, Math.max(0, finiteOr(res.probBelowRealInvested, 0))),
            probTargetReached,
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 5)

      if (scenarioDigests.length === 0) {
        setError('Run a simulation first to analyze scenario statistics.')
        return
      }

      const trimmedQ = (customQuestion ?? question).trim().slice(0, 500)
      const payload = {
        currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
        inflationAdjusted: Boolean(adjusted),
        simulations: Math.min(100_000, Math.max(1, Math.round(finiteOr(results.simulations, 10_000)))),
        inflationMeanPct: finiteOr(settings.inflationMeanPct, 2.5),
        inflationVolPct: finiteOr(settings.inflationVolPct, 0),
        targetToday:
          typeof settings.targetToday === 'number' && Number.isFinite(settings.targetToday)
            ? settings.targetToday
            : null,
        question: trimmedQ || undefined,
        scenarios: scenarioDigests,
      }

      const controller = new AbortController()
      const timeoutId = window.setTimeout(() => controller.abort(), 45_000)

      let response: Response
      try {
        response = await fetch('/api/ai/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        })
      } finally {
        window.clearTimeout(timeoutId)
      }

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(typeof data?.error === 'string' && data.error.trim() ? data.error : `Analysis unavailable (HTTP ${response.status}).`)
        return
      }

      const commentary = typeof data?.analysis === 'string' ? data.analysis.trim() : ''
      if (!commentary) {
        setError('No commentary was returned by the quantitative analysis service.')
        return
      }

      setAnalysis(commentary)
      setModelName(typeof data?.model === 'string' ? data.model : null)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('AI commentary request timed out after 45 seconds. Please try again.')
      } else {
        setError('Network error while contacting quantitative analysis service.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="pathwise-card border-indigo-500/25">
      <div className="pathwise-card-header flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-indigo-950 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">Quantitative AI Portfolio Commentary</h3>
            <p className="text-[11px] text-slate-400">
              Grounded diagnostic across dispersion, sequence-of-returns risk, fee drag, and scenario tradeoffs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleAnalyze()}
            disabled={!results || loading}
            className="btn-secondary text-xs h-8 px-3 border-indigo-500/40 bg-indigo-950/40 text-indigo-200 hover:bg-indigo-900/50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-indigo-400" />}
            <span>{loading ? 'Analyzing…' : analysis ? 'Refresh AI Analysis' : 'Analyze with AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse AI analyst panel' : 'Expand AI analyst panel'}
            className="p-1.5 rounded-lg bg-slate-900 border border-white/[0.08] text-slate-400 hover:text-white"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="pathwise-card-body space-y-3">
          <form
            onSubmit={e => {
              e.preventDefault()
              void handleAnalyze()
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={question}
              maxLength={500}
              onChange={e => setQuestion(e.target.value)}
              placeholder="Optional question (e.g., How vulnerable is retirement spending to higher volatility?)"
              className="input-control text-xs flex-1"
              aria-label="Ask quantitative question about simulation results"
            />
            <button
              type="submit"
              disabled={!results || loading}
              className="btn-primary text-xs h-9 px-3 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Ask</span>
            </button>
          </form>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-amber-950/35 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {analysis && !error && (
            <div className="p-4 rounded-xl bg-slate-900/75 border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono text-indigo-300 uppercase tracking-wider">
                <span>AI Quantitative Summary ({adjusted ? 'Real Terms' : 'Nominal Terms'})</span>
                {modelName && <span>Model: {modelName}</span>}
              </div>
              <CommentaryContent text={analysis} />
              <p className="text-[10px] text-slate-500 pt-2 border-t border-white/[0.06]">
                Generated strictly from aggregate simulation statistics. Outputs are hypothetical mathematical commentary and do not constitute investment, tax, or financial advice.
              </p>
            </div>
          )}

          {!analysis && !error && !loading && (
            <p className="text-xs text-slate-400">
              Click <strong>Analyze with AI</strong> or submit a question above to review scenario tail risks and sensitivity experiments.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
