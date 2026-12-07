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
          let probTargetReached: number | null = null
          if (settings.targetToday && settings.targetToday > 0 && finals.length > 0) {
            let hits = 0
            for (let i = 0; i < finals.length; i++) {
              if (finals[i] >= settings.targetToday) hits++
            }
            probTargetReached = Math.min(1, Math.max(0, hits / finals.length))
          }

          return {
            name: sc.name.slice(0, 40) || 'Scenario',
            startingBalance: Math.max(0, sc.startingBalance),
            annualContribution: Math.max(0, sc.annualContribution),
            accumulationYears: Math.min(70, Math.max(0, Math.round(sc.accumulationYears))),
            withdrawalYears: Math.min(70, Math.max(0, Math.round(sc.withdrawalYears))),
            annualWithdrawalToday: Math.max(0, sc.annualWithdrawalToday),
            expectedReturnPct: sc.expectedReturnPct,
            volatilityPct: sc.volatilityPct,
            annualFeePct: sc.annualFeePct,
            distribution: sc.distribution,
            terminalP10: bands.p10[lastYr] ?? 0,
            terminalP50: bands.p50[lastYr] ?? 0,
            terminalP90: bands.p90[lastYr] ?? 0,
            terminalMean: bands.mean[lastYr] ?? 0,
            probDepletion: Math.min(1, Math.max(0, res.probDepletion)),
            probBelowRealInvested: Math.min(1, Math.max(0, res.probBelowRealInvested)),
            probTargetReached,
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 5)

      if (scenarioDigests.length === 0) {
        setError('Run a simulation first to analyze scenario statistics.')
        setLoading(false)
        return
      }

      const trimmedQ = (customQuestion ?? question).trim().slice(0, 500)
      const payload = {
        currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
        inflationAdjusted: adjusted,
        simulations: Math.min(100_000, Math.max(1, results.simulations)),
        inflationMeanPct: settings.inflationMeanPct,
        inflationVolPct: settings.inflationVolPct,
        targetToday: settings.targetToday ?? null,
        question: trimmedQ || undefined,
        scenarios: scenarioDigests,
      }

      const response = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(typeof data?.error === 'string' ? data.error : `Analysis unavailable (HTTP ${response.status}).`)
        return
      }

      setAnalysis(typeof data?.analysis === 'string' ? data.analysis : 'No commentary generated.')
      setModelName(typeof data?.model === 'string' ? data.model : null)
    } catch {
      setError('Network error while contacting quantitative analysis service.')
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
              <div className="text-xs text-slate-200 leading-relaxed whitespace-pre-line font-sans">
                {analysis}
              </div>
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
