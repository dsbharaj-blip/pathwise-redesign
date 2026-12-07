'use client'

import React, { useMemo, useState, useRef } from 'react'
import { Box, RotateCcw, Table as TableIcon } from 'lucide-react'
import type { ScenarioResult } from '@/lib/projection'

interface InteractiveFanChartProps {
  result: ScenarioResult
  adjusted: boolean
  target?: number
  currency?: string
  height?: number
  hoveredYearExternal?: number | null
  onYearHover?: (year: number | null) => void
  onOpen3D?: (initialMode?: 'surface' | 'ribbons' | 'forest') => void
}

export function formatCurrency(value: number, currency = 'USD', compact = false): string {
  if (!Number.isFinite(value)) return 'N/A'
  const abs = Math.abs(value)
  if (compact && abs >= 1_000_000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 1,
      notation: 'compact',
    }).format(value)
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(value)
}

export function InteractiveFanChart({
  result,
  adjusted,
  target,
  currency = 'USD',
  height = 360,
  hoveredYearExternal,
  onYearHover,
  onOpen3D,
}: InteractiveFanChartProps) {
  const bands = adjusted ? result.real : result.nominal
  const horizon = Math.max(1, result.horizon || 1)
  const [hoverYear, setHoverYear] = useState<number | null>(null)
  const [pinnedYear, setPinnedYear] = useState<number | null>(null)
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [brushStart, setBrushStart] = useState<number | null>(null)
  const [brushCurrent, setBrushCurrent] = useState<number | null>(null)
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 })
  const [showTable, setShowTable] = useState(false)
  const [visibleSeries, setVisibleSeries] = useState({
    p50: true,
    mean: true,
    iqr: true,
    wide: true,
    target: true,
  })
  const svgRef = useRef<SVGSVGElement | null>(null)

  const width = 860
  const padding = { top: 24, right: 32, bottom: 44, left: 74 }
  const chartWidth = width - padding.left - padding.right
  const chartHeight = height - padding.top - padding.bottom

  const currentYear = new Date().getFullYear()
  const [minYr, maxYr] = zoomRange ?? [0, horizon]
  const spanYr = Math.max(1, maxYr - minYr)

  const maxValue = useMemo(() => {
    let peak = 1
    for (let yr = minYr; yr <= maxYr; yr++) {
      const v = bands.p90[yr] ?? 0
      if (v > peak) peak = v
    }
    const targetVal = target ?? 0
    return Math.max(peak, targetVal) * 1.12
  }, [bands.p90, target, minYr, maxYr])

  const xCoord = (year: number) => padding.left + ((year - minYr) / spanYr) * chartWidth
  const yCoord = (val: number) => padding.top + (1 - Math.max(0, val) / maxValue) * chartHeight

  const sliceYears = useMemo(() => {
    const arr: number[] = []
    for (let yr = minYr; yr <= maxYr; yr++) arr.push(yr)
    return arr
  }, [minYr, maxYr])

  const areaP10P90 = useMemo(() => {
    const topPoints = sliceYears.map(yr => `${xCoord(yr)},${yCoord(bands.p90[yr] ?? 0)}`)
    const bottomPoints = [...sliceYears].reverse().map(yr => `${xCoord(yr)},${yCoord(bands.p10[yr] ?? 0)}`)
    return `M ${topPoints.join(' L ')} L ${bottomPoints.join(' L ')} Z`
  }, [sliceYears, bands, maxValue, minYr, spanYr])

  const areaP25P75 = useMemo(() => {
    const topPoints = sliceYears.map(yr => `${xCoord(yr)},${yCoord(bands.p75[yr] ?? 0)}`)
    const bottomPoints = [...sliceYears].reverse().map(yr => `${xCoord(yr)},${yCoord(bands.p25[yr] ?? 0)}`)
    return `M ${topPoints.join(' L ')} L ${bottomPoints.join(' L ')} Z`
  }, [sliceYears, bands, maxValue, minYr, spanYr])

  const linePath = (values: number[]) =>
    sliceYears.map((yr, idx) => `${idx === 0 ? 'M' : 'L'} ${xCoord(yr)} ${yCoord(values[yr] ?? 0)}`).join(' ')

  const clientToYear = (clientX: number) => {
    if (!svgRef.current) return minYr
    const rect = svgRef.current.getBoundingClientRect()
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * width
    const frac = (svgX - padding.left) / chartWidth
    return Math.max(minYr, Math.min(maxYr, Math.round(minYr + frac * spanYr)))
  }

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const yr = clientToYear(e.clientX)
    setBrushStart(yr)
    setBrushCurrent(yr)
  }

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const yr = clientToYear(e.clientX)
    setHoverYear(yr)
    onYearHover?.(yr)
    if (brushStart !== null) {
      setBrushCurrent(yr)
    }

    if (
      e.pointerType === 'mouse' &&
      svgRef.current &&
      typeof window !== 'undefined' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const rect = svgRef.current.getBoundingClientRect()
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5
      setTilt({ rx: -ny * 2.4, ry: nx * 2.4 })
    }
  }

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (brushStart !== null && brushCurrent !== null) {
      const lo = Math.min(brushStart, brushCurrent)
      const hi = Math.max(brushStart, brushCurrent)
      if (hi - lo >= 2) {
        setZoomRange([lo, hi])
      } else {
        // Single click pins or unpins crosshair
        const yr = clientToYear(e.clientX)
        setPinnedYear(cur => (cur === yr ? null : yr))
      }
    }
    setBrushStart(null)
    setBrushCurrent(null)
  }

  const handlePointerLeave = () => {
    setHoverYear(null)
    onYearHover?.(null)
    setBrushStart(null)
    setBrushCurrent(null)
    setTilt({ rx: 0, ry: 0 })
  }

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const current = pinnedYear ?? hoverYear ?? maxYr
    let next: number | null = null
    if (e.key === 'ArrowRight') next = Math.min(maxYr, current + 1)
    else if (e.key === 'ArrowLeft') next = Math.max(minYr, current - 1)
    else if (e.key === 'Home') next = minYr
    else if (e.key === 'End') next = maxYr
    else if (e.key === 'Escape') {
      setPinnedYear(null)
      setZoomRange(null)
      return
    }
    if (next !== null) {
      e.preventDefault()
      setPinnedYear(next)
      onYearHover?.(next)
    }
  }

  const effectiveCursor = hoverYear ?? pinnedYear ?? hoveredYearExternal ?? null
  const activeYear = effectiveCursor !== null ? Math.min(horizon, Math.max(0, effectiveCursor)) : horizon

  const tooltipData = useMemo(() => {
    const yr = activeYear
    const stats = adjusted ? result.realStats : result.nominalStats
    return {
      year: yr,
      calendarYear: currentYear + yr,
      p90: bands.p90[yr] ?? 0,
      p75: bands.p75[yr] ?? 0,
      p50: bands.p50[yr] ?? 0,
      p25: bands.p25[yr] ?? 0,
      p10: bands.p10[yr] ?? 0,
      mean: bands.mean[yr] ?? 0,
      p50Se: stats?.p50Se[yr] ?? 0,
      p50CiLow: stats?.p50CiLow[yr] ?? (bands.p50[yr] ?? 0),
      p50CiHigh: stats?.p50CiHigh[yr] ?? (bands.p50[yr] ?? 0),
      meanSe: stats?.meanSe[yr] ?? 0,
      stdDev: stats?.stdDev[yr] ?? 0,
      cpi: result.cpiMedian[yr] ?? 1,
    }
  }, [activeYear, bands, currentYear, result.cpiMedian, result.nominalStats, result.realStats, adjusted])

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(fraction => {
    const val = maxValue * fraction
    return { value: val, y: yCoord(val) }
  })

  const xTicks = useMemo(() => {
    const step = Math.max(1, Math.round(spanYr / 5))
    const ticks: number[] = []
    for (let yr = minYr; yr <= maxYr; yr += step) ticks.push(yr)
    if (ticks[ticks.length - 1] !== maxYr) ticks.push(maxYr)
    return ticks
  }, [minYr, maxYr, spanYr])

  const toggleSeries = (key: keyof typeof visibleSeries) => {
    setVisibleSeries(cur => ({ ...cur, [key]: !cur[key] }))
  }

  return (
    <div className="relative w-full select-none space-y-2">
      {/* Interactive Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-400">
          Drag to zoom year window · Click to pin crosshair · Arrow keys to scrub
        </span>
        <div className="flex items-center gap-2">
          {zoomRange && (
            <button
              type="button"
              onClick={() => setZoomRange(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-950/60 border border-sky-500/40 text-sky-300 hover:bg-sky-900/60"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Zoom (Yr {minYr}–{maxYr})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowTable(v => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 border border-white/[0.08] text-slate-300 hover:text-white"
          >
            <TableIcon className="w-3 h-3" />
            <span>{showTable ? 'Hide Data Table' : 'Data Table'}</span>
          </button>
          {onOpen3D && (
            <button
              type="button"
              onClick={() => onOpen3D('surface')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-950/70 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-900/70 font-semibold"
            >
              <Box className="w-3.5 h-3.5 text-indigo-300" />
              <span>Open in 3D</span>
            </button>
          )}
        </div>
      </div>

      <div
        className="fan-chart-container relative rounded-xl overflow-hidden bg-slate-950/40 border border-white/[0.06] p-2 transition-transform duration-150"
        style={{ transform: `perspective(1200px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)` }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="fan-chart-svg w-full overflow-visible cursor-crosshair focus:outline-none"
          tabIndex={0}
          role="img"
          aria-label="Monte Carlo projection fan chart. Use left and right arrow keys to inspect years."
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onKeyDown={handleKeyDown}
        >
          <defs>
            <linearGradient id="bandWideGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.04" />
            </linearGradient>
            <linearGradient id="bandMidGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.08" />
            </linearGradient>
            <filter id="glowEffect" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {yTicks.map((tick, i) => (
            <g key={i}>
              <line x1={padding.left} y1={tick.y} x2={width - padding.right} y2={tick.y} className="fan-grid-line" />
              <text
                x={padding.left - 12}
                y={tick.y + 4}
                textAnchor="end"
                className="fan-axis-text text-[11px] fill-slate-400 font-mono tabular-nums"
              >
                {formatCurrency(tick.value, currency, true)}
              </text>
            </g>
          ))}

          {visibleSeries.wide && (
            <>
              <path d={areaP10P90} fill="url(#bandWideGrad)" className="transition-opacity duration-300" />
              <path d={linePath(bands.p90)} fill="none" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.45" />
              <path d={linePath(bands.p10)} fill="none" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.45" />
            </>
          )}
          {visibleSeries.iqr && (
            <path d={areaP25P75} fill="url(#bandMidGrad)" className="transition-opacity duration-300" />
          )}

          {visibleSeries.mean && (
            <path
              d={linePath(bands.mean)}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="1.8"
              strokeDasharray="4 3"
              strokeOpacity="0.85"
            />
          )}

          {visibleSeries.p50 && (
            <path
              d={linePath(bands.p50)}
              fill="none"
              stroke="#0ea5e9"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#glowEffect)"
            />
          )}

          {visibleSeries.target && target !== undefined && target > 0 && (
            <path
              d={linePath(
                Array.from({ length: horizon + 1 }, (_, yr) => (adjusted ? target : target * result.cpiMedian[yr])),
              )}
              fill="none"
              stroke="#f43f5e"
              strokeWidth="1.8"
              strokeDasharray="5 4"
            />
          )}

          {/* Brush selection highlight */}
          {brushStart !== null && brushCurrent !== null && Math.abs(brushCurrent - brushStart) >= 1 && (
            <rect
              x={xCoord(Math.min(brushStart, brushCurrent))}
              y={padding.top}
              width={Math.abs(xCoord(brushCurrent) - xCoord(brushStart))}
              height={chartHeight}
              fill="rgba(56, 189, 248, 0.16)"
              stroke="#38bdf8"
              strokeWidth="1"
              strokeDasharray="3 2"
            />
          )}

          {xTicks.map((yr, i) => {
            const x = xCoord(yr)
            return (
              <g key={i}>
                <line x1={x} y1={height - padding.bottom} x2={x} y2={height - padding.bottom + 5} stroke="rgba(255,255,255,0.2)" />
                <text x={x} y={height - padding.bottom + 18} textAnchor="middle" className="fan-axis-text text-[11px] fill-slate-400 font-mono">
                  {yr === 0 ? 'Today' : `Yr ${yr}`}
                </text>
                <text x={x} y={height - padding.bottom + 32} textAnchor="middle" className="fan-axis-text text-[9px] fill-slate-500 font-mono">
                  {currentYear + yr}
                </text>
              </g>
            )
          })}

          {effectiveCursor !== null && effectiveCursor >= minYr && effectiveCursor <= maxYr && (
            <g>
              <line
                x1={xCoord(effectiveCursor)}
                y1={padding.top}
                x2={xCoord(effectiveCursor)}
                y2={height - padding.bottom}
                className="crosshair-line"
              />
              {visibleSeries.p50 && (
                <circle cx={xCoord(effectiveCursor)} cy={yCoord(bands.p50[effectiveCursor])} r="5" className="crosshair-node" />
              )}
              {visibleSeries.wide && (
                <>
                  <circle cx={xCoord(effectiveCursor)} cy={yCoord(bands.p90[effectiveCursor])} r="3.5" fill="#38bdf8" stroke="#fff" strokeWidth="1.5" />
                  <circle cx={xCoord(effectiveCursor)} cy={yCoord(bands.p10[effectiveCursor])} r="3.5" fill="#38bdf8" stroke="#fff" strokeWidth="1.5" />
                </>
              )}
            </g>
          )}
        </svg>

        {/* Screen-reader live region */}
        <div className="sr-only" aria-live="polite">
          {`Year ${tooltipData.year}: Median ${formatCurrency(tooltipData.p50, currency)}, 10th percentile ${formatCurrency(tooltipData.p10, currency)}, 90th percentile ${formatCurrency(tooltipData.p90, currency)}.`}
        </div>

        {/* Tooltip Inspection Grid */}
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 bg-slate-900/90 backdrop-blur-md border border-white/[0.08] p-3 rounded-lg text-xs font-mono">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-slate-400 font-sans font-semibold">
              {pinnedYear !== null ? 'Pinned Point' : 'Inspection Point'}
            </span>
            <span className="text-white font-bold text-sm">
              {tooltipData.year === 0 ? 'Today (Start)' : `Year ${tooltipData.year} (${tooltipData.calendarYear})`}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-emerald-400 font-sans font-semibold">90th Percentile</span>
            <span className="text-emerald-300 font-bold tabular-nums">{formatCurrency(tooltipData.p90, currency)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-sky-400 font-sans font-semibold">Median (P50)</span>
            <span className="text-sky-300 font-bold text-sm tabular-nums">{formatCurrency(tooltipData.p50, currency)}</span>
            <span className="text-[10px] text-slate-400 tabular-nums">
              95% CI: {formatCurrency(tooltipData.p50CiLow, currency, true)}–{formatCurrency(tooltipData.p50CiHigh, currency, true)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-amber-400 font-sans font-semibold">Mean (Average)</span>
            <span className="text-amber-300 font-bold tabular-nums">{formatCurrency(tooltipData.mean, currency)}</span>
            <span className="text-[10px] text-slate-400 tabular-nums">SE ±{formatCurrency(tooltipData.meanSe, currency, true)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-rose-400 font-sans font-semibold">10th Percentile</span>
            <span className="text-rose-300 font-bold tabular-nums">{formatCurrency(tooltipData.p10, currency)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] uppercase text-slate-400 font-sans font-semibold">Std Dev / Spread</span>
            <span className="text-slate-300 font-bold tabular-nums">{formatCurrency(tooltipData.stdDev, currency, true)}</span>
            <span className="text-[10px] text-slate-400 tabular-nums">
              P90–P10: {formatCurrency(tooltipData.p90 - tooltipData.p10, currency, true)}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Legend with Series Isolation */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-2 py-1 text-[11px] text-slate-400 font-sans">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => toggleSeries('p50')}
            aria-pressed={visibleSeries.p50}
            className={`flex items-center gap-1.5 transition-opacity ${visibleSeries.p50 ? 'opacity-100' : 'opacity-40'}`}
          >
            <span className="w-3.5 h-1 bg-sky-500 rounded-full inline-block" />
            <span className="font-medium text-slate-200">Median (P50)</span>
          </button>
          <button
            type="button"
            onClick={() => toggleSeries('iqr')}
            aria-pressed={visibleSeries.iqr}
            className={`flex items-center gap-1.5 transition-opacity ${visibleSeries.iqr ? 'opacity-100' : 'opacity-40'}`}
          >
            <span className="w-3.5 h-2 bg-sky-500/25 border border-sky-400/40 rounded-sm inline-block" />
            <span>25th–75th (IQR)</span>
          </button>
          <button
            type="button"
            onClick={() => toggleSeries('wide')}
            aria-pressed={visibleSeries.wide}
            className={`flex items-center gap-1.5 transition-opacity ${visibleSeries.wide ? 'opacity-100' : 'opacity-40'}`}
          >
            <span className="w-3.5 h-2 bg-sky-500/10 border border-sky-400/20 rounded-sm inline-block" />
            <span>10th–90th (80%)</span>
          </button>
          <button
            type="button"
            onClick={() => toggleSeries('mean')}
            aria-pressed={visibleSeries.mean}
            className={`flex items-center gap-1.5 transition-opacity ${visibleSeries.mean ? 'opacity-100' : 'opacity-40'}`}
          >
            <span className="w-3.5 h-0.5 border-t border-dashed border-amber-500 inline-block" />
            <span>Mean</span>
          </button>
          {target !== undefined && target > 0 && (
            <button
              type="button"
              onClick={() => toggleSeries('target')}
              aria-pressed={visibleSeries.target}
              className={`flex items-center gap-1.5 transition-opacity ${visibleSeries.target ? 'opacity-100' : 'opacity-40'}`}
            >
              <span className="w-3.5 h-0.5 border-t border-dashed border-rose-500 inline-block" />
              <span>Target ({formatCurrency(target, currency, true)})</span>
            </button>
          )}
        </div>
        <div className="text-[11px] text-slate-400">
          Mode: <span className="font-semibold text-slate-200">{adjusted ? "Today's Purchasing Power (Real)" : 'Nominal Dollars'}</span>
        </div>
      </div>

      {/* Collapsible Accessible Summary Data Table */}
      {showTable && (
        <div className="max-h-64 overflow-auto rounded-lg border border-white/[0.08] bg-slate-950/70">
          <table className="w-full text-xs font-mono border-collapse">
            <thead className="sticky top-0 bg-slate-900 text-slate-300 border-b border-white/[0.08]">
              <tr>
                <th className="py-2 px-3 text-left">Year</th>
                <th className="py-2 px-3 text-right">P10</th>
                <th className="py-2 px-3 text-right">P25</th>
                <th className="py-2 px-3 text-right">Median (P50)</th>
                <th className="py-2 px-3 text-right">P75</th>
                <th className="py-2 px-3 text-right">P90</th>
                <th className="py-2 px-3 text-right">Mean</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {sliceYears.map(yr => (
                <tr key={yr} className="hover:bg-slate-900/50">
                  <td className="py-1.5 px-3">Yr {yr} ({currentYear + yr})</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{formatCurrency(bands.p10[yr] ?? 0, currency)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{formatCurrency(bands.p25[yr] ?? 0, currency)}</td>
                  <td className="py-1.5 px-3 text-right text-sky-300 font-semibold tabular-nums">{formatCurrency(bands.p50[yr] ?? 0, currency)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{formatCurrency(bands.p75[yr] ?? 0, currency)}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{formatCurrency(bands.p90[yr] ?? 0, currency)}</td>
                  <td className="py-1.5 px-3 text-right text-amber-300 tabular-nums">{formatCurrency(bands.mean[yr] ?? 0, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
