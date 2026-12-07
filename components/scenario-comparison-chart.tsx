'use client'

import React, { useMemo, useState, useRef } from 'react'
import { Box, Table as TableIcon } from 'lucide-react'
import type { RunResult, Scenario } from '@/lib/projection'
import { formatCurrency } from './interactive-fan-chart'

const SCENARIO_COLORS = [
  { stroke: '#0ea5e9', fill: 'rgba(14, 165, 233, 0.12)', name: 'Blue' },
  { stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.12)', name: 'Emerald' },
  { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.12)', name: 'Amber' },
  { stroke: '#a855f7', fill: 'rgba(168, 85, 247, 0.12)', name: 'Purple' },
  { stroke: '#f43f5e', fill: 'rgba(244, 63, 94, 0.12)', name: 'Rose' },
]

interface ScenarioComparisonChartProps {
  runResult: RunResult
  scenarios: Scenario[]
  adjusted: boolean
  currency?: string
  height?: number
  onOpen3D?: () => void
}

export function ScenarioComparisonChart({
  runResult,
  scenarios,
  adjusted,
  currency = 'USD',
  height = 360,
  onOpen3D,
}: ScenarioComparisonChartProps) {
  const [hoverYear, setHoverYear] = useState<number | null>(null)
  const [pinnedYear, setPinnedYear] = useState<number | null>(null)
  const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({})
  const [showTable, setShowTable] = useState(false)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const width = 860
  const pad = { top: 24, right: 32, bottom: 44, left: 74 }
  const chartW = width - pad.left - pad.right
  const chartH = height - pad.top - pad.bottom

  const maxHorizon = useMemo(() => Math.max(...runResult.scenarios.map(s => s.horizon), 1), [runResult.scenarios])
  const currentYear = new Date().getFullYear()

  const maxValue = useMemo(() => {
    let globalMax = 1
    for (const s of runResult.scenarios) {
      if (hiddenIds[s.scenarioId]) continue
      const bands = adjusted ? s.real : s.nominal
      const p90 = Math.max(...bands.p90, 1)
      if (p90 > globalMax) globalMax = p90
    }
    return globalMax * 1.12
  }, [runResult.scenarios, adjusted, hiddenIds])

  const xCoord = (year: number) => pad.left + (year / maxHorizon) * chartW
  const yCoord = (val: number) => pad.top + (1 - Math.max(0, val) / maxValue) * chartH

  const medianLine = (values: number[]) =>
    values.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xCoord(i)} ${yCoord(v)}`).join(' ')

  const bandArea = (p90: number[], p10: number[]) => {
    const topPoints = p90.map((v, i) => `${xCoord(i)},${yCoord(v)}`)
    const bottomPoints = p10.map((_, i) => {
      const revIdx = p10.length - 1 - i
      return `${xCoord(revIdx)},${yCoord(p10[revIdx])}`
    })
    return `M ${topPoints.join(' L ')} L ${bottomPoints.join(' L ')} Z`
  }

  const clientToYear = (clientX: number) => {
    if (!svgRef.current) return 0
    const rect = svgRef.current.getBoundingClientRect()
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * width
    const yearFraction = (svgX - pad.left) / chartW
    return Math.max(0, Math.min(maxHorizon, Math.round(yearFraction * maxHorizon)))
  }

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const cur = pinnedYear ?? hoverYear ?? maxHorizon
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setPinnedYear(Math.min(maxHorizon, cur + 1))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setPinnedYear(Math.max(0, cur - 1))
    } else if (e.key === 'Escape') {
      setPinnedYear(null)
    }
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(fraction => {
    const val = maxValue * fraction
    return { value: val, y: yCoord(val) }
  })

  const xTicks = useMemo(() => {
    const step = Math.max(1, Math.round(maxHorizon / 5))
    const ticks: number[] = []
    for (let yr = 0; yr <= maxHorizon; yr += step) ticks.push(yr)
    if (ticks[ticks.length - 1] !== maxHorizon) ticks.push(maxHorizon)
    return ticks
  }, [maxHorizon])

  const cursorYr = hoverYear ?? pinnedYear
  const activeYr = cursorYr ?? maxHorizon

  const toggleScenario = (id: string) => {
    setHiddenIds(cur => ({ ...cur, [id]: !cur[id] }))
  }

  return (
    <div className="relative w-full select-none space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>Click scenario cards below to toggle visibility · Click chart to pin year</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTable(v => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 border border-white/[0.08] text-slate-300 hover:text-white"
          >
            <TableIcon className="w-3 h-3" />
            <span>{showTable ? 'Hide Table' : 'Data Table'}</span>
          </button>
          {onOpen3D && (
            <button
              type="button"
              onClick={onOpen3D}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-950/70 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-900/70 font-semibold"
            >
              <Box className="w-3.5 h-3.5 text-indigo-300" />
              <span>Open in 3D</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative rounded-xl overflow-hidden bg-slate-950/40 border border-white/[0.06] p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full overflow-visible cursor-crosshair focus:outline-none"
          tabIndex={0}
          role="img"
          aria-label="Multi-scenario comparison fan chart. Use Left and Right arrow keys to scrub years."
          onPointerMove={e => setHoverYear(clientToYear(e.clientX))}
          onPointerLeave={() => setHoverYear(null)}
          onClick={e => {
            const yr = clientToYear(e.clientX)
            setPinnedYear(cur => (cur === yr ? null : yr))
          }}
          onKeyDown={handleKeyDown}
        >
          {yTicks.map((tick, i) => (
            <g key={i}>
              <line x1={pad.left} y1={tick.y} x2={width - pad.right} y2={tick.y} stroke="rgba(255,255,255,0.05)" />
              <text x={pad.left - 12} y={tick.y + 4} textAnchor="end" className="fill-slate-400 font-mono text-[11px] tabular-nums">
                {formatCurrency(tick.value, currency, true)}
              </text>
            </g>
          ))}

          {runResult.scenarios.map((res, idx) => {
            if (hiddenIds[res.scenarioId]) return null
            const bands = adjusted ? res.real : res.nominal
            const col = SCENARIO_COLORS[idx % SCENARIO_COLORS.length]
            return (
              <path
                key={`band-${res.scenarioId}`}
                d={bandArea(bands.p90, bands.p10)}
                fill={col.fill}
                stroke={col.stroke}
                strokeWidth="0.5"
                strokeOpacity="0.3"
              />
            )
          })}

          {runResult.scenarios.map((res, idx) => {
            if (hiddenIds[res.scenarioId]) return null
            const bands = adjusted ? res.real : res.nominal
            const col = SCENARIO_COLORS[idx % SCENARIO_COLORS.length]
            return (
              <path
                key={`line-${res.scenarioId}`}
                d={medianLine(bands.p50)}
                fill="none"
                stroke={col.stroke}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )
          })}

          {xTicks.map((yr, i) => {
            const x = xCoord(yr)
            return (
              <g key={i}>
                <line x1={x} y1={height - pad.bottom} x2={x} y2={height - pad.bottom + 5} stroke="rgba(255,255,255,0.2)" />
                <text x={x} y={height - pad.bottom + 18} textAnchor="middle" className="fill-slate-400 font-mono text-[11px]">
                  Yr {yr}
                </text>
                <text x={x} y={height - pad.bottom + 32} textAnchor="middle" className="fill-slate-500 font-mono text-[9px]">
                  {currentYear + yr}
                </text>
              </g>
            )
          })}

          {cursorYr !== null && (
            <g>
              <line
                x1={xCoord(cursorYr)}
                y1={pad.top}
                x2={xCoord(cursorYr)}
                y2={height - pad.bottom}
                stroke="rgba(255,255,255,0.4)"
                strokeDasharray="3 3"
              />
              {runResult.scenarios.map((res, idx) => {
                if (hiddenIds[res.scenarioId] || cursorYr > res.horizon) return null
                const bands = adjusted ? res.real : res.nominal
                const col = SCENARIO_COLORS[idx % SCENARIO_COLORS.length]
                const val = bands.p50[cursorYr] ?? 0
                return (
                  <circle
                    key={`node-${res.scenarioId}`}
                    cx={xCoord(cursorYr)}
                    cy={yCoord(val)}
                    r="4.5"
                    fill={col.stroke}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                )
              })}
            </g>
          )}
        </svg>

        {/* Interactive Legend Cards */}
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {runResult.scenarios.map((res, idx) => {
            const scenario = scenarios.find(s => s.id === res.scenarioId)
            const name = scenario?.name || `Scenario ${idx + 1}`
            const bands = adjusted ? res.real : res.nominal
            const col = SCENARIO_COLORS[idx % SCENARIO_COLORS.length]
            const yr = Math.min(activeYr, res.horizon)
            const val = bands.p50[yr] ?? 0
            const p10 = bands.p10[yr] ?? 0
            const p90 = bands.p90[yr] ?? 0
            const isHidden = !!hiddenIds[res.scenarioId]

            return (
              <button
                type="button"
                key={res.scenarioId}
                onClick={() => toggleScenario(res.scenarioId)}
                aria-pressed={!isHidden}
                className={`text-left bg-slate-900/90 border border-white/[0.08] p-3 rounded-lg text-xs font-mono transition-opacity ${
                  isHidden ? 'opacity-40' : 'opacity-100 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: col.stroke }} />
                  <span className="font-sans font-bold text-white truncate">{name}</span>
                </div>
                <div className="flex flex-col gap-0.5 mt-1">
                  <div className="flex justify-between text-slate-400">
                    <span>Median (Yr {yr}):</span>
                    <strong className="text-white tabular-nums">{formatCurrency(val, currency)}</strong>
                  </div>
                  <div className="flex justify-between text-slate-400 text-[10px]">
                    <span>10th–90th:</span>
                    <span className="tabular-nums">
                      {formatCurrency(p10, currency, true)} – {formatCurrency(p90, currency, true)}
                    </span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {showTable && (
        <div className="max-h-60 overflow-auto rounded-lg border border-white/[0.08] bg-slate-950/70">
          <table className="w-full text-xs font-mono border-collapse">
            <thead className="sticky top-0 bg-slate-900 text-slate-300 border-b border-white/[0.08]">
              <tr>
                <th className="py-2 px-3 text-left">Year</th>
                {runResult.scenarios.map((res, idx) => (
                  <th key={res.scenarioId} className="py-2 px-3 text-right">
                    {scenarios.find(s => s.id === res.scenarioId)?.name ?? `S${idx + 1}`} (P50)
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {Array.from({ length: maxHorizon + 1 }, (_, yr) => (
                <tr key={yr} className="hover:bg-slate-900/50">
                  <td className="py-1.5 px-3">Yr {yr}</td>
                  {runResult.scenarios.map(res => {
                    const b = adjusted ? res.real : res.nominal
                    return (
                      <td key={res.scenarioId} className="py-1.5 px-3 text-right tabular-nums">
                        {yr <= res.horizon ? formatCurrency(b.p50[yr] ?? 0, currency) : '—'}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
