'use client'

import React, { useMemo, useState } from 'react'
import { Box, Table as TableIcon } from 'lucide-react'
import { formatCurrency } from './interactive-fan-chart'

interface InteractiveHistogramProps {
  finalValues: Float64Array | Float32Array | number[]
  target?: number
  currency?: string
  height?: number
  binsCount?: number
  onOpen3D?: () => void
}

export function InteractiveHistogram({
  finalValues,
  target,
  currency = 'USD',
  height = 240,
  binsCount = 32,
  onOpen3D,
}: InteractiveHistogramProps) {
  const [hoveredBin, setHoveredBin] = useState<number | null>(null)
  const [pinnedBin, setPinnedBin] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)

  const stats = useMemo(() => {
    if (!finalValues || finalValues.length === 0) {
      return { bins: [], min: 0, max: 0, median: 0, mean: 0, maxCount: 1, targetChance: 0, total: 0 }
    }

    const total = finalValues.length
    let sum = 0
    let comp = 0
    let min = Infinity
    let max = -Infinity
    let aboveTarget = 0

    for (let i = 0; i < total; i++) {
      const v = finalValues[i]
      const t = sum + v
      if (Math.abs(sum) >= Math.abs(v)) comp += sum - t + v
      else comp += v - t + sum
      sum = t
      if (v < min) min = v
      if (v > max) max = v
      if (target !== undefined && v >= target) aboveTarget++
    }

    const mean = (sum + comp) / total

    const sampleSize = Math.min(2000, total)
    const step = Math.max(1, Math.floor(total / sampleSize))
    const sample = new Float64Array(sampleSize)
    for (let i = 0; i < sampleSize; i++) {
      sample[i] = finalValues[i * step]
    }
    sample.sort()
    const p1 = sample[Math.floor(sampleSize * 0.01)] ?? min
    const p99 = sample[Math.floor(sampleSize * 0.99)] ?? max
    const p50 = sample[Math.floor(sampleSize * 0.5)] ?? mean

    const displayMin = Math.max(0, p1)
    const displayMax = Math.max(p99, (target ?? 0) * 1.05, 1000)
    const binWidth = (displayMax - displayMin) / binsCount

    const counts = new Uint32Array(binsCount)
    for (let i = 0; i < total; i++) {
      const v = finalValues[i]
      if (v >= displayMin && v <= displayMax) {
        const binIdx = Math.min(binsCount - 1, Math.floor((v - displayMin) / binWidth))
        counts[binIdx]++
      }
    }

    const maxCount = Math.max(...counts, 1)

    const bins = Array.from({ length: binsCount }, (_, idx) => {
      const lower = displayMin + idx * binWidth
      const upper = lower + binWidth
      const count = counts[idx]
      const pct = (count / total) * 100
      const isAboveTarget = target !== undefined && (lower >= target || (upper > target && lower <= target))
      return {
        idx,
        lower,
        upper,
        mid: lower + binWidth / 2,
        count,
        pct,
        isAboveTarget,
      }
    })

    const targetChance = target !== undefined ? (aboveTarget / total) * 100 : 0

    return {
      bins,
      min: displayMin,
      max: displayMax,
      median: p50,
      mean,
      maxCount,
      targetChance,
      total,
    }
  }, [finalValues, target, binsCount])

  const width = 860
  const pad = { top: 20, right: 24, bottom: 38, left: 60 }
  const chartW = width - pad.left - pad.right
  const chartH = height - pad.top - pad.bottom

  const xCoord = (val: number) => {
    const range = stats.max - stats.min || 1
    return pad.left + ((val - stats.min) / range) * chartW
  }

  const yCoord = (count: number) => pad.top + (1 - count / (stats.maxCount * 1.1)) * chartH

  const activeIdx = hoveredBin ?? pinnedBin
  const activeBinData = activeIdx !== null ? stats.bins[activeIdx] : null

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!stats.bins.length) return
    const cur = pinnedBin ?? hoveredBin ?? Math.floor(stats.bins.length / 2)
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setPinnedBin(Math.min(stats.bins.length - 1, cur + 1))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setPinnedBin(Math.max(0, cur - 1))
    } else if (e.key === 'Escape') {
      setPinnedBin(null)
    }
  }

  return (
    <div className="relative w-full select-none space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>Hover or use Arrow keys to step bins · Click bar to pin</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTable(v => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 border border-white/[0.08] text-slate-300 hover:text-white"
          >
            <TableIcon className="w-3 h-3" />
            <span>{showTable ? 'Hide Buckets' : 'Bucket Table'}</span>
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
          viewBox={`0 0 ${width} ${height}`}
          className="w-full overflow-visible focus:outline-none"
          tabIndex={0}
          role="img"
          aria-label="Final value outcome histogram. Use Left and Right arrow keys to inspect buckets."
          onKeyDown={handleKeyDown}
        >
          {[0, 0.5, 1].map((frac, i) => {
            const count = Math.round(stats.maxCount * frac)
            const y = yCoord(count)
            return (
              <g key={i}>
                <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="rgba(255,255,255,0.05)" />
                <text x={pad.left - 10} y={y + 4} textAnchor="end" className="fill-slate-400 font-mono text-[10px] tabular-nums">
                  {count.toLocaleString()}
                </text>
              </g>
            )
          })}

          {stats.bins.map(bin => {
            const x = xCoord(bin.lower)
            const nextX = xCoord(bin.upper)
            const barW = Math.max(1, nextX - x - 1)
            const y = yCoord(bin.count)
            const barH = height - pad.bottom - y
            const isActive = activeIdx === bin.idx
            const isTargetHighlight = bin.isAboveTarget

            return (
              <rect
                key={bin.idx}
                x={x}
                y={y}
                width={barW}
                height={Math.max(0, barH)}
                rx={2}
                fill={isActive ? '#38bdf8' : isTargetHighlight ? '#10b981' : '#0ea5e9'}
                fillOpacity={isActive ? 0.95 : isTargetHighlight ? 0.65 : 0.45}
                className="transition-all duration-150 cursor-pointer"
                onPointerEnter={() => setHoveredBin(bin.idx)}
                onPointerLeave={() => setHoveredBin(null)}
                onClick={() => setPinnedBin(cur => (cur === bin.idx ? null : bin.idx))}
              />
            )
          })}

          {stats.median >= stats.min && stats.median <= stats.max && (
            <g>
              <line
                x1={xCoord(stats.median)}
                y1={pad.top}
                x2={xCoord(stats.median)}
                y2={height - pad.bottom}
                stroke="#0ea5e9"
                strokeWidth="2"
                strokeDasharray="4 2"
              />
              <text x={xCoord(stats.median)} y={pad.top - 6} textAnchor="middle" className="fill-sky-400 font-mono text-[10px] font-bold">
                P50
              </text>
            </g>
          )}

          {target !== undefined && target >= stats.min && target <= stats.max && (
            <g>
              <line
                x1={xCoord(target)}
                y1={pad.top}
                x2={xCoord(target)}
                y2={height - pad.bottom}
                stroke="#10b981"
                strokeWidth="2"
              />
              <text x={xCoord(target)} y={pad.top - 6} textAnchor="middle" className="fill-emerald-400 font-mono text-[10px] font-bold">
                Target
              </text>
            </g>
          )}

          {[0, 0.25, 0.5, 0.75, 1].map((f, i) => {
            const val = stats.min + f * (stats.max - stats.min)
            const x = xCoord(val)
            return (
              <g key={i}>
                <line x1={x} y1={height - pad.bottom} x2={x} y2={height - pad.bottom + 5} stroke="rgba(255,255,255,0.2)" />
                <text x={x} y={height - pad.bottom + 18} textAnchor="middle" className="fill-slate-400 font-mono text-[10px] tabular-nums">
                  {formatCurrency(val, currency, true)}
                </text>
              </g>
            )
          })}
        </svg>

        <div className="sr-only" aria-live="polite">
          {activeBinData
            ? `Bucket ${formatCurrency(activeBinData.lower, currency)} to ${formatCurrency(activeBinData.upper, currency)}: ${activeBinData.count} paths (${activeBinData.pct.toFixed(2)}%)`
            : ''}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 px-2 py-1.5 bg-slate-900/80 rounded-lg text-xs font-mono border border-white/[0.05]">
          {activeBinData ? (
            <div className="flex items-center gap-4 text-sky-200">
              <span>
                Range:{' '}
                <strong className="text-white">
                  {formatCurrency(activeBinData.lower, currency, true)} – {formatCurrency(activeBinData.upper, currency, true)}
                </strong>
              </span>
              <span>
                Paths:{' '}
                <strong className="text-white">
                  {activeBinData.count.toLocaleString()} ({activeBinData.pct.toFixed(2)}%)
                </strong>
              </span>
            </div>
          ) : (
            <span className="text-slate-400 font-sans text-[11px]">
              Hover any bucket to inspect outcome density across {stats.total.toLocaleString()} simulation paths.
            </span>
          )}

          <div className="flex items-center gap-3 text-[11px] text-slate-300">
            {target !== undefined && target > 0 && (
              <span className="text-emerald-400 font-semibold font-sans">{stats.targetChance.toFixed(1)}% of paths meet target</span>
            )}
            <span className="text-slate-400">
              Median: <strong className="text-sky-300 font-mono">{formatCurrency(stats.median, currency, true)}</strong>
            </span>
          </div>
        </div>
      </div>

      {showTable && (
        <div className="max-h-56 overflow-auto rounded-lg border border-white/[0.08] bg-slate-950/70">
          <table className="w-full text-xs font-mono border-collapse">
            <thead className="sticky top-0 bg-slate-900 text-slate-300 border-b border-white/[0.08]">
              <tr>
                <th className="py-2 px-3 text-left">Range</th>
                <th className="py-2 px-3 text-right">Paths</th>
                <th className="py-2 px-3 text-right">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {stats.bins.map(b => (
                <tr key={b.idx} className="hover:bg-slate-900/50">
                  <td className="py-1.5 px-3">
                    {formatCurrency(b.lower, currency)} – {formatCurrency(b.upper, currency)}
                  </td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{b.count.toLocaleString()}</td>
                  <td className="py-1.5 px-3 text-right tabular-nums">{b.pct.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
