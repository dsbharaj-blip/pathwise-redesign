import { describe, expect, it } from 'vitest'
import { mulberry32, runSimulationEngine, sampleLognormalGrossReturns, type GlobalSettings, type Scenario } from '../lib/projection'

const settings = (overrides: Partial<GlobalSettings> = {}): GlobalSettings => ({ simulations: 10000, seed: 1337, inflationMeanPct: 0, inflationVolPct: 0, currency: 'USD', inflationAdjusted: false, ...overrides })
const scenario = (overrides: Partial<Scenario> = {}): Scenario => ({ id: 'test', name: 'Test', startingBalance: 0, annualContribution: 6000, contributionGrowthPct: 0, accumulationYears: 30, withdrawalYears: 0, annualWithdrawalToday: 0, expectedReturnPct: 7, volatilityPct: 0, annualFeePct: 0, distribution: 'lognormal', degreesOfFreedom: 5, ...overrides })
const run = (model: Scenario, options = settings()) => runSimulationEngine({ scenarios: [model], settings: options }, 1, { cancelled: () => false, progress: () => undefined })

describe('Monte Carlo projection diagnostics', () => {
  it('matches a closed-form deterministic loop and the 30-year contribution example', async () => {
    const model = scenario()
    const result = (await run(model)).scenarios[0]
    let closedForm = 0
    for (let year = 0; year < 30; year++) closedForm = closedForm * 1.07 + 6000
    expect(Math.abs(result.nominal.p50[30] - closedForm)).toBeLessThan(1e-6)
    expect(Math.abs(result.nominal.p50[30] - 566765)).toBeLessThan(1)
  })

  it('is deterministic for the same seed and changes with a different seed', async () => {
    const model = scenario({ id: 'seed', name: 'Seed test', startingBalance: 1000, accumulationYears: 1, annualContribution: 0, expectedReturnPct: 7, volatilityPct: 15 })
    const first = (await run(model, settings({ seed: 44 }))).scenarios[0].finalNominal
    const repeated = (await run(model, settings({ seed: 44 }))).scenarios[0].finalNominal
    const changed = (await run(model, settings({ seed: 45 }))).scenarios[0].finalNominal
    expect(Array.from(first)).toEqual(Array.from(repeated))
    expect(Array.from(first)).not.toEqual(Array.from(changed))
  })

  it('keeps the 200,000-draw lognormal gross-return mean within 0.5%', () => {
    const samples = sampleLognormalGrossReturns(.07, .15, 200000, 17)
    const meanGross = samples.reduce((sum, value) => sum + value, 0) / samples.length
    expect(Math.abs(meanGross - 1.07)).toBeLessThan(.00535)
  })

  it('keeps every yearly percentile band monotonic', async () => {
    const model = scenario({ accumulationYears: 5, annualContribution: 1000, volatilityPct: 15 })
    const result = (await run(model)).scenarios[0]
    for (let year = 0; year <= result.horizon; year++) {
      const values = [result.nominal.p5[year], result.nominal.p10[year], result.nominal.p25[year], result.nominal.p50[year], result.nominal.p75[year], result.nominal.p90[year], result.nominal.p95[year]]
      expect(values).toEqual([...values].sort((a, b) => a - b))
    }
  })

  it('matches real to nominal divided by deterministic CPI', async () => {
    const result = (await run(scenario({ accumulationYears: 4, annualContribution: 1000, expectedReturnPct: 5 }), settings({ inflationMeanPct: 3 }))).scenarios[0]
    for (let year = 0; year <= result.horizon; year++) expect(result.real.p50[year]).toBeCloseTo(result.nominal.p50[year] / result.cpiMedian[year], 6)
  })

  it('produces only finite values for five randomized valid inputs', async () => {
    const random = mulberry32(205)
    for (let index = 0; index < 5; index++) {
      const years = 1 + Math.floor(random() * 12)
      const result = (await run(scenario({ id: `random-${index}`, name: `Random ${index}`, accumulationYears: years, expectedReturnPct: -5 + random() * 35, volatilityPct: random() * 45, annualContribution: Math.floor(random() * 10000) }), settings({ seed: 100 + index, inflationMeanPct: random() * 8, inflationVolPct: random() * 4 }))).scenarios[0]
      const numeric = [...result.finalNominal, ...result.finalReal, ...Object.values(result.nominal).flat(), ...Object.values(result.real).flat(), ...result.cpiMedian, result.totalContributedNominal, result.totalContributedReal]
      expect(numeric.every(Number.isFinite)).toBe(true)
    }
  })

  it('records depletion in year four for four fixed withdrawals', async () => {
    const model = scenario({ id: 'withdraw', name: 'Withdrawal', startingBalance: 100000, annualContribution: 0, accumulationYears: 0, withdrawalYears: 4, annualWithdrawalToday: 30000, expectedReturnPct: 0, volatilityPct: 0 })
    const result = (await run(model)).scenarios[0]
    expect(Array.from(result.depletionYears).every(year => year === 4)).toBe(true)
  })

  it('completes a 100,000-path, 30-year run', async () => {
    const model = scenario({ id: 'large', name: 'Large run', accumulationYears: 30, annualContribution: 6000, volatilityPct: 15 })
    const result = (await run(model, settings({ simulations: 100000 }))).scenarios[0]
    expect(result.finalNominal).toHaveLength(100000)
    expect(result.nominal.p50).toHaveLength(31)
    expect(Array.from(result.finalNominal).every(Number.isFinite)).toBe(true)
  }, 120000)

  it('aborts cleanly when cancellation is requested mid-run', async () => {
    let cancelled = false
    await expect(runSimulationEngine({ scenarios: [scenario({ accumulationYears: 20 })], settings: settings({ simulations: 10000 }) }, 9, {
      cancelled: () => cancelled,
      progress: () => { cancelled = true },
    })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
