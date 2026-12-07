'use client'

import React, { useMemo, useState } from 'react'

export interface VirtualColumn<T> {
  key: string
  header: string
  align?: 'left' | 'right'
  widthClass?: string
  render: (row: T, index: number) => React.ReactNode
}

interface VirtualTableProps<T> {
  rows: readonly T[]
  columns: VirtualColumn<T>[]
  rowHeight?: number
  height?: number
  caption?: string
  emptyLabel?: string
}

/**
 * Windowed virtual scrolling table for large financial datasets (>200 rows) so scrolling stays smooth at 60 fps.
 */
export function VirtualTable<T>({
  rows,
  columns,
  rowHeight = 36,
  height = 360,
  caption,
  emptyLabel = 'No rows available.',
}: VirtualTableProps<T>) {
  const [scrollTop, setScrollTop] = useState(0)
  const overscan = 6

  const totalHeight = rows.length * rowHeight
  const visibleCount = Math.ceil(height / rowHeight)

  const { startIndex, endIndex } = useMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
    const end = Math.min(rows.length, start + visibleCount + overscan * 2)
    return { startIndex: start, endIndex: end }
  }, [scrollTop, rowHeight, visibleCount, rows.length])

  if (rows.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-slate-400 border border-white/[0.06] rounded-lg">
        {emptyLabel}
      </div>
    )
  }

  return (
    <div className="border border-white/[0.08] rounded-xl overflow-hidden bg-slate-950/60">
      {caption && (
        <div className="px-3 py-2 text-[11px] font-mono text-slate-400 border-b border-white/[0.06] flex items-center justify-between">
          <span>{caption}</span>
          <span>{rows.length.toLocaleString()} rows</span>
        </div>
      )}
      <div
        className="overflow-auto relative"
        style={{ maxHeight: height }}
        onScroll={e => setScrollTop(e.currentTarget.scrollTop)}
        role="region"
        aria-label={caption || 'Virtualized data table'}
        tabIndex={0}
      >
        <table className="w-full text-xs font-mono border-collapse table-fixed">
          <thead className="sticky top-0 z-10 bg-slate-900 border-b border-white/[0.08]">
            <tr>
              {columns.map(col => (
                <th
                  key={col.key}
                  className={`py-2 px-3 text-[11px] font-semibold text-slate-300 ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.widthClass ?? ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {startIndex > 0 && (
              <tr style={{ height: startIndex * rowHeight }}>
                <td colSpan={columns.length} />
              </tr>
            )}
            {rows.slice(startIndex, endIndex).map((row, localIdx) => {
              const idx = startIndex + localIdx
              return (
                <tr
                  key={idx}
                  style={{ height: rowHeight }}
                  className="border-b border-white/[0.04] hover:bg-slate-900/50 transition-colors"
                >
                  {columns.map(col => (
                    <td
                      key={col.key}
                      className={`px-3 truncate tabular-nums ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.render(row, idx)}
                    </td>
                  ))}
                </tr>
              )
            })}
            {endIndex < rows.length && (
              <tr style={{ height: Math.max(0, totalHeight - endIndex * rowHeight) }}>
                <td colSpan={columns.length} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
