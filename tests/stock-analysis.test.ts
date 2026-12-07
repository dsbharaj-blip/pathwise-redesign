import { describe, expect, it } from 'vitest'
import { analyzePrices, benchmarkStats, correlation, parsePriceCsv, portfolioPeriodReturns, type AnalyzedAsset } from '../lib/stock-analysis'

function prices(name: string, values: number[], start = '2021-01-01'): AnalyzedAsset {
  const startDate = new Date(`${start}T00:00:00Z`)
  const points = values.map((close, index) => ({ date: new Date(startDate.getTime() + index * 86400000).toISOString().slice(0, 10), close }))
  return analyzePrices({ id: name, name, points })
}

describe('historical stock metrics', () => {
  it('calculates a roughly 41.42% CAGR for a doubling over two years', () => {
    const asset = analyzePrices({ id: 'double', name: 'Double', points: [{ date: '2021-01-01', close: 100 }, { date: '2023-01-01', close: 200 }] })
    expect(asset.stats.cagr).toBeCloseTo(.4142, 2)
  })

  it('calculates a 25% max drawdown for 100, 120, 90, 110', () => {
    const asset = prices('drawdown', [100, 120, 90, 110])
    expect(asset.stats.maxDrawdown).toBeCloseTo(-.25, 10)
    expect(asset.stats.drawdownTrough).toBe('2021-01-03')
    expect(asset.stats.drawdownRecovery).toBeNull()
  })

  it('returns correlation and benchmark beta of one for identical returns', () => {
    const a = prices('A', [100, 110, 99, 118.8, 130.68])
    const b = prices('B', [250, 275, 247.5, 297, 326.7])
    expect(correlation(a.returns, b.returns)).toBeCloseTo(1, 10)
    expect(benchmarkStats(a.returns, b.returns, 0, a.annualizationFactor).beta).toBeCloseTo(1, 10)
  })

  it('shows zero volatility and an unavailable Sharpe ratio for a constant series', () => {
    const asset = prices('flat', [40, 40, 40, 40, 40])
    expect(asset.stats.volatility).toBe(0)
    expect(asset.stats.sharpe).toBeNull()
  })

  it('computes the hand-calculated 50/50 no-rebalance portfolio returns', () => {
    const a = prices('A', [100, 110, 121])
    const b = prices('B', [100, 90, 81])
    const result = portfolioPeriodReturns([a, b], [.5, .5], 'none')
    expect(result[0]).toBeCloseTo(0, 12)
    expect(result[1]).toBeCloseTo(.01, 12)
  })

  it('accepts semicolon CSV with adjusted close and rejects malformed data clearly', () => {
    const rows = ['Date;Close;Adj Close', ...Array.from({ length: 60 }, (_, index) => `${new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10)};${100 + index};${101 + index}`)]
    const parsed = parsePriceCsv(rows.join('\n'), 'YYYY-MM-DD', 'Fund', 'fund')
    expect(parsed.points).toHaveLength(60)
    expect(parsed.points[0].close).toBe(101)
    expect(() => parsePriceCsv('name,value\nA,1')).toThrow(/Date and Close/)
  })
})
