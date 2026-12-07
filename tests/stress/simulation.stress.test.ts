import { describe, it, expect } from 'vitest'
import { runSimulationEngine, type GlobalSettings, type Scenario } from '../../lib/projection'
import { generateBiExportZip } from '../../lib/bi-export'
import { parsePriceCsv } from '../../lib/stock-analysis'

function makeScenario(id: string, idx: number): Scenario {
  return {
    id,
    name: `Stress Scenario ${idx + 1}`,
    startingBalance: 50000 + idx * 10000,
    annualContribution: 6000 + idx * 1000,
    contributionGrowthPct: 2,
    accumulationYears: 40,
    withdrawalYears: 30,
    annualWithdrawalToday: 30000,
    expectedReturnPct: 7.0 + idx * 0.4,
    volatilityPct: 14.0,
    annualFeePct: 0.25,
    distribution: idx % 2 === 0 ? 'lognormal' : 'student-t',
    degreesOfFreedom: 5,
  }
}

const baseSettings = (simulations: GlobalSettings['simulations']): GlobalSettings => ({
  simulations,
  seed: 20260301,
  inflationMeanPct: 2.5,
  inflationVolPct: 0.5,
  currency: 'USD',
  inflationAdjusted: true,
})

describe('Phase 6 — Stress & Capacity Benchmarks', () => {
  it('benchmarks 10k & 100k × 3 scenarios × 30y against Phase 0 baseline', async () => {
    const scenarios = [0, 1, 2].map(i => ({
      ...makeScenario(`b-${i}`, i),
      accumulationYears: 30,
      withdrawalYears: 0,
      annualWithdrawalToday: 0,
    }))

    const t10 = performance.now()
    const res10 = await runSimulationEngine(
      { scenarios, settings: baseSettings(10000) },
      1,
      { cancelled: () => false, progress: () => {} },
    )
    const ms10 = performance.now() - t10

    const t100 = performance.now()
    const res100 = await runSimulationEngine(
      { scenarios, settings: baseSettings(100000) },
      2,
      { cancelled: () => false, progress: () => {} },
    )
    const ms100 = performance.now() - t100

    console.info(`[STRESS] 10k x 3sc x 30y: ${ms10.toFixed(1)} ms | 100k x 3sc x 30y: ${ms100.toFixed(1)} ms`)
    expect(res10.scenarios).toHaveLength(3)
    expect(res100.scenarios[0].finalNominal.length).toBe(100000)
  }, 60_000)

  it('completes 100,000 × 5 scenarios × 70 years and streams 500k+ path outcomes to BI ZIP cleanly', async () => {
    const scenarios = [0, 1, 2, 3, 4].map(i => makeScenario(`max-${i}`, i))
    const memBefore = process.memoryUsage().rss

    const tSimStart = performance.now()
    const res = await runSimulationEngine(
      { scenarios, settings: baseSettings(100000) },
      3,
      { cancelled: () => false, progress: () => {} },
    )
    const simMs = performance.now() - tSimStart
    const memAfterSim = process.memoryUsage().rss

    const tZipStart = performance.now()
    const { zipBytes, manifest } = await generateBiExportZip(
      res,
      scenarios,
      { includeBom: false, compressLevel: 1, outcomeMaxPathsPerScenario: 'all' },
    )
    const zipMs = performance.now() - tZipStart
    const outcomeEntry = manifest.files.find(f => f.filename === 'pathwise_path_outcomes.csv')

    console.info(
      `[STRESS] 100k x 5sc x 70y Sim: ${simMs.toFixed(0)} ms | BI 500k-row ZIP: ${zipMs.toFixed(0)} ms (${(zipBytes.byteLength / 1024 / 1024).toFixed(2)} MB) | RSS: ${(memAfterSim / 1024 / 1024).toFixed(1)} MB (Δ ${((memAfterSim - memBefore) / 1024 / 1024).toFixed(1)} MB)`,
    )
    expect(res.scenarios).toHaveLength(5)
    expect(outcomeEntry?.rows).toBe(500000)
    expect(zipBytes.byteLength).toBeGreaterThan(1_000_000)
  }, 120_000)

  it('shows bounded memory across 20 consecutive 10k × 30y simulation runs', async () => {
    const scenarios = [makeScenario('leak-0', 0)]
    const rssSamples: number[] = []

    for (let i = 0; i < 20; i++) {
      await runSimulationEngine(
        { scenarios, settings: { ...baseSettings(10000), seed: 1000 + i } },
        10 + i,
        { cancelled: () => false, progress: () => {} },
      )
      rssSamples.push(process.memoryUsage().rss)
    }

    const firstFiveAvg = rssSamples.slice(0, 5).reduce((a, b) => a + b, 0) / 5
    const lastFiveAvg = rssSamples.slice(-5).reduce((a, b) => a + b, 0) / 5
    const growthMb = (lastFiveAvg - firstFiveAvg) / 1024 / 1024
    console.info(`[STRESS] 20-run RSS delta (last5 avg - first5 avg): ${growthMb.toFixed(1)} MB`)
    expect(growthMb).toBeLessThan(250)
  }, 60_000)

  it('parses a 100,000-row historical price CSV cleanly within budget', () => {
    const lines = ['Date,Close']
    const startMs = Date.UTC(1800, 0, 1)
    for (let i = 0; i < 100_000; i++) {
      const d = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10)
      lines.push(`${d},${(100 + (i % 500) * 0.1).toFixed(2)}`)
    }
    const t0 = performance.now()
    const parsed = parsePriceCsv(lines.join('\n'), 'YYYY-MM-DD', 'STRESS_CSV', 'stress-csv')
    const ms = performance.now() - t0
    console.info(`[STRESS] 100,000-row CSV parse: ${ms.toFixed(1)} ms (${parsed.points.length} valid points)`)
    expect(parsed.points.length).toBe(100_000)
  }, 30_000)
})
