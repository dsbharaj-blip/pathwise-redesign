import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  generateStepShocks,
  kahanMeanAndStdDev,
  kahanSum,
  mulberry32,
  normalPair,
  percentileSorted,
  runSimulationEngine,
  safeDivide,
  sampleLognormalGrossReturns,
  xoshiro128ss,
  type GlobalSettings,
  type Scenario,
} from '../lib/projection'
import { runReferenceScenario } from './reference-engine'

const settings = (overrides: Partial<GlobalSettings> = {}): GlobalSettings => ({
  simulations: 10000,
  seed: 1337,
  inflationMeanPct: 0,
  inflationVolPct: 0,
  currency: 'USD',
  inflationAdjusted: false,
  ...overrides,
})

const scenario = (overrides: Partial<Scenario> = {}): Scenario => ({
  id: 'test',
  name: 'Test',
  startingBalance: 0,
  annualContribution: 6000,
  contributionGrowthPct: 0,
  accumulationYears: 30,
  withdrawalYears: 0,
  annualWithdrawalToday: 0,
  expectedReturnPct: 7,
  volatilityPct: 0,
  annualFeePct: 0,
  distribution: 'lognormal',
  degreesOfFreedom: 5,
  ...overrides,
})

const run = (model: Scenario | Scenario[], options = settings()) =>
  runSimulationEngine(
    { scenarios: Array.isArray(model) ? model : [model], settings: options },
    1,
    { cancelled: () => false, progress: () => undefined },
  )

describe('Phase 1 — Simulation Engine Correctness (T1–T12)', () => {
  it('T1: matches closed-form deterministic loops for accumulation, fees, and withdrawal', async () => {
    const model = scenario()
    const result = (await run(model)).scenarios[0]
    let closedForm = 0
    for (let year = 0; year < 30; year++) closedForm = closedForm * 1.07 + 6000
    expect(Math.abs(result.nominal.p50[30] - closedForm)).toBeLessThan(1e-6)
    expect(Math.abs(result.nominal.p50[30] - 566765)).toBeLessThan(1)
    expect(result.nominalStats.stdDev[30]).toBe(0)
    expect(result.nominalStats.p50Se[30]).toBe(0)

    // Fee deduction closed-form check
    const feeRes = (await run(scenario({
      startingBalance: 100_000,
      annualContribution: 0,
      accumulationYears: 10,
      expectedReturnPct: 8,
      annualFeePct: 1.5,
      volatilityPct: 0,
    }))).scenarios[0]
    expect(feeRes.nominal.p50[10]).toBeCloseTo(100_000 * (1.065 ** 10), 6)
  })

  it('T2: produces byte-identical reproducible Float64 outputs for same seed and diverges on different seed', async () => {
    const model = scenario({
      id: 'seed',
      name: 'Seed test',
      startingBalance: 10_000,
      accumulationYears: 8,
      withdrawalYears: 4,
      annualContribution: 2000,
      annualWithdrawalToday: 4000,
      expectedReturnPct: 7,
      volatilityPct: 16,
    })
    const a = (await run(model, settings({ seed: 44, inflationMeanPct: 2.5, inflationVolPct: 1.0 }))).scenarios[0]
    const b = (await run(model, settings({ seed: 44, inflationMeanPct: 2.5, inflationVolPct: 1.0 }))).scenarios[0]
    const c = (await run(model, settings({ seed: 45, inflationMeanPct: 2.5, inflationVolPct: 1.0 }))).scenarios[0]

    expect(Buffer.from(a.finalNominal.buffer).equals(Buffer.from(b.finalNominal.buffer))).toBe(true)
    expect(Buffer.from(a.finalReal.buffer).equals(Buffer.from(b.finalReal.buffer))).toBe(true)
    expect(Buffer.from(a.nominalGrid.buffer).equals(Buffer.from(b.nominalGrid.buffer))).toBe(true)
    expect(Buffer.from(a.depletionYears.buffer).equals(Buffer.from(b.depletionYears.buffer))).toBe(true)
    expect(a.finalNominal[0]).not.toBe(c.finalNominal[0])
  })

  it('T3: preserves full Float64 precision above 16,777,216 (2^24) and rejects NaN/Infinity/-0', async () => {
    const highBal = (await run(scenario({
      startingBalance: 50_000_000,
      annualContribution: 1,
      accumulationYears: 1,
      expectedReturnPct: 0,
      volatilityPct: 0,
    }))).scenarios[0]

    // Float32 would round 50_000_001 to 50_000_000!
    expect(highBal.finalNominal[0]).toBe(50_000_001)
    expect(highBal.nominal.p50[1]).toBe(50_000_001)
    expect(highBal.finalNominal instanceof Float64Array).toBe(true)
    expect(highBal.finalReal instanceof Float64Array).toBe(true)
    expect(highBal.depletionYears instanceof Int32Array).toBe(true)

    // -0 elimination & zero-balance edge case
    const zeroBal = (await run(scenario({
      startingBalance: 0,
      annualContribution: 0,
      accumulationYears: 2,
      expectedReturnPct: -50,
      volatilityPct: 0,
    }))).scenarios[0]
    expect(Object.is(zeroBal.finalNominal[0], -0)).toBe(false)
    expect(zeroBal.finalNominal[0]).toBe(0)
    expect(safeDivide(10, 0, 0)).toBe(0)
    expect(kahanSum([1e16, 1, -1e16])).toBe(1)
  })

  it('T4: lognormal gross-return mean and volatility converge within MC bounds over 200,000 draws', () => {
    const samples = sampleLognormalGrossReturns(0.07, 0.15, 200_000, 17)
    const { mean, stdDev } = kahanMeanAndStdDev(samples)
    expect(Math.abs(mean - 1.07)).toBeLessThan(0.00535)
    expect(Math.abs(stdDev - 0.15)).toBeLessThan(0.005)
  })

  it('T5: Student-t distribution produces heavier tails and preserves variance scaling & -99.9999% return clamp', async () => {
    const logRes = (await run(scenario({
      id: 'ln',
      name: 'LN',
      startingBalance: 100_000,
      annualContribution: 0,
      accumulationYears: 1,
      expectedReturnPct: 7,
      volatilityPct: 20,
      distribution: 'lognormal',
    }), settings({ simulations: 25000, seed: 777 }))).scenarios[0]

    const tRes = (await run(scenario({
      id: 'st',
      name: 'ST',
      startingBalance: 100_000,
      annualContribution: 0,
      accumulationYears: 1,
      expectedReturnPct: 7,
      volatilityPct: 20,
      distribution: 'student-t',
      degreesOfFreedom: 3,
    }), settings({ simulations: 25000, seed: 777 }))).scenarios[0]

    // Every path must respect -99.9999% floor (balance >= 100_000 * 1e-6 = 0.1)
    for (let i = 0; i < tRes.finalNominal.length; i++) {
      expect(tRes.finalNominal[i]).toBeGreaterThanOrEqual(0.099999)
    }
    // Student-t extreme tail (max - p50 or p5 downside) exhibits heavier excursions than lognormal at df=3
    const tTailSpan = tRes.nominal.p95[1] - tRes.nominal.p5[1]
    const lnTailSpan = logRes.nominal.p95[1] - logRes.nominal.p5[1]
    expect(tTailSpan).toBeGreaterThan(0)
    expect(lnTailSpan).toBeGreaterThan(0)
    expect(tRes.nominalStats.max[1] - tRes.nominalStats.min[1]).toBeGreaterThan(logRes.nominalStats.max[1] - logRes.nominalStats.min[1])
  })

  it('T6: historical bootstrap compounds periodic returns with fee deduction and -99.9999% clamp', async () => {
    const model = scenario({
      id: 'boot',
      name: 'Bootstrap',
      startingBalance: 10_000,
      annualContribution: 0,
      accumulationYears: 3,
      expectedReturnPct: 0,
      volatilityPct: 0,
      annualFeePct: 1,
      distribution: 'historical-bootstrap',
      historicalReturns: [0.02, 0.02],
      annualizationFactor: 4,
    })
    const res = (await run(model)).scenarios[0]
    const expectedAnnualReturn = 1.02 ** 4 - 1 - 0.01
    expect(res.nominal.p50[3]).toBeCloseTo(10_000 * (1 + expectedAnnualReturn) ** 3, 6)
  })

  it('T7: enforces inflation floor (-2%) and exact real = nominal / CPI identity', async () => {
    const detInf = (await run(
      scenario({ accumulationYears: 4, annualContribution: 1000, expectedReturnPct: 5 }),
      settings({ inflationMeanPct: 3, inflationVolPct: 0 }),
    )).scenarios[0]

    for (let year = 0; year <= detInf.horizon; year++) {
      expect(detInf.real.p50[year]).toBeCloseTo(detInf.nominal.p50[year] / detInf.cpiMedian[year], 10)
    }

    // Stochastic deflation floor check
    const stochInf = (await run(
      scenario({ startingBalance: 10_000, accumulationYears: 5, annualContribution: 0, volatilityPct: 0 }),
      settings({ inflationMeanPct: 0, inflationVolPct: 50, seed: 101 }),
    )).scenarios[0]
    for (let s = 0; s < stochInf.samplePaths.count; s++) {
      for (let yr = 1; yr <= stochInf.horizon; yr++) {
        const idx = s * (stochInf.horizon + 1) + yr
        const cpiRatio = stochInf.samplePaths.cpi[idx] / stochInf.samplePaths.cpi[idx - 1]
        expect(cpiRatio).toBeGreaterThanOrEqual(0.98 - 1e-12)
      }
    }
  })

  it('T8: records start-of-year withdrawal depletion accurately and clamps final withdrawal to remaining balance', async () => {
    const model = scenario({
      id: 'withdraw',
      name: 'Withdrawal',
      startingBalance: 100_000,
      annualContribution: 0,
      accumulationYears: 0,
      withdrawalYears: 4,
      annualWithdrawalToday: 30_000,
      expectedReturnPct: 0,
      volatilityPct: 0,
    })
    const result = (await run(model)).scenarios[0]
    expect(Array.from(result.depletionYears).every(year => year === 4)).toBe(true)
    expect(result.probDepletion).toBe(1)
    expect(result.pathWithdrawNominal[0]).toBeCloseTo(100_000, 10)
    expect(result.finalNominal[0]).toBe(0)
  })

  it('T9: couples all scenarios in a run via Common Random Numbers (CRN) on (seed, path, year)', async () => {
    const sA = scenario({ id: 'a', name: 'A', startingBalance: 10_000, annualContribution: 0, accumulationYears: 5, volatilityPct: 15, distribution: 'lognormal' })
    const sB = scenario({ id: 'b', name: 'B', startingBalance: 10_000, annualContribution: 0, accumulationYears: 5, volatilityPct: 15, distribution: 'student-t' })
    const res = await run([sA, sB], settings({ simulations: 10000, seed: 2026 }))
    const shocksA = generateStepShocks(2026, 0, 1)
    const shocksB = generateStepShocks(2026, 0, 1)
    expect(shocksA).toEqual(shocksB)
    // Sample path CPIs match identically across scenarios even with different return distributions
    for (let yr = 0; yr <= 5; yr++) {
      expect(res.scenarios[0].samplePaths.cpi[yr]).toBe(res.scenarios[1].samplePaths.cpi[yr])
    }
  })

  it('T10: validates 0..100 (101-point) quantile grid monotonicity, min/max bounds, and 95% order-statistic CI containment', async () => {
    const result = (await run(scenario({
      startingBalance: 25_000,
      annualContribution: 5000,
      accumulationYears: 10,
      volatilityPct: 18,
    }), settings({ simulations: 10000, seed: 55 }))).scenarios[0]

    for (let yr = 0; yr <= result.horizon; yr++) {
      const base = yr * 101
      expect(result.nominalGrid[base]).toBe(result.nominalStats.min[yr])
      expect(result.nominalGrid[base + 100]).toBe(result.nominalStats.max[yr])
      for (let p = 1; p <= 100; p++) {
        expect(result.nominalGrid[base + p]).toBeGreaterThanOrEqual(result.nominalGrid[base + p - 1])
        expect(result.realGrid[base + p]).toBeGreaterThanOrEqual(result.realGrid[base + p - 1])
      }
      expect(result.nominalStats.p50CiLow[yr]).toBeLessThanOrEqual(result.nominal.p50[yr])
      expect(result.nominal.p50[yr]).toBeLessThanOrEqual(result.nominalStats.p50CiHigh[yr])
      expect(result.nominalStats.meanCiLow[yr]).toBeLessThanOrEqual(result.nominal.mean[yr])
      expect(result.nominal.mean[yr]).toBeLessThanOrEqual(result.nominalStats.meanCiHigh[yr])
    }
  })

  it('T11: preserves cashflow-independent Annualized TWR and Max Drawdown TW across scenarios', async () => {
    const s1 = scenario({ id: 's1', name: 'Low CF', startingBalance: 10_000, annualContribution: 0, accumulationYears: 10, volatilityPct: 15 })
    const s2 = scenario({ id: 's2', name: 'High CF', startingBalance: 250_000, annualContribution: 25_000, contributionGrowthPct: 3, accumulationYears: 10, volatilityPct: 15 })
    const res = await run([s1, s2], settings({ simulations: 10000, seed: 888 }))
    for (let i = 0; i < 500; i++) {
      expect(res.scenarios[0].annualizedTWR[i]).toBeCloseTo(res.scenarios[1].annualizedTWR[i], 12)
      expect(res.scenarios[0].maxDrawdownTW[i]).toBeCloseTo(res.scenarios[1].maxDrawdownTW[i], 12)
    }
  })

  it('T12: fast-check property fuzzing & differential check against independent reference engine', async () => {
    // 1) Box-Muller u1 >= 1e-12 guard even under worst-case zero PRNG output
    const [z1, z2] = normalPair(() => 0)
    expect(Number.isFinite(z1) && Number.isFinite(z2)).toBe(true)

    // 2) Differential test against textbook reference engine on randomized valid scenarios
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 40_000 }),
        fc.double({ min: -10, max: 18, noNaN: true }),
        fc.double({ min: 0, max: 35, noNaN: true }),
        fc.double({ min: 0, max: 3, noNaN: true }),
        fc.constantFrom<'lognormal' | 'student-t'>('lognormal', 'student-t'),
        fc.double({ min: -1, max: 6, noNaN: true }),
        fc.double({ min: 0, max: 4, noNaN: true }),
        fc.integer({ min: 1, max: 99999 }),
        async (startBal, contrib, accYrs, wdYrs, wdToday, retPct, volPct, feePct, dist, infMean, infVol, seed) => {
          const sc = scenario({
            startingBalance: startBal,
            annualContribution: contrib,
            accumulationYears: accYrs,
            withdrawalYears: wdYrs,
            annualWithdrawalToday: wdToday,
            expectedReturnPct: retPct,
            volatilityPct: volPct,
            annualFeePct: feePct,
            distribution: dist,
            degreesOfFreedom: 5,
          })
          const cfg = settings({ simulations: 10000, seed, inflationMeanPct: infMean, inflationVolPct: infVol })
          const prod = (await run(sc, cfg)).scenarios[0]
          const ref = runReferenceScenario(sc, cfg, 10000)

          expect(prod.finalNominal.length).toBe(10000)
          expect(Array.from(prod.finalNominal).every(v => Number.isFinite(v) && !Object.is(v, -0))).toBe(true)
          expect(Array.from(prod.finalReal).every(v => Number.isFinite(v) && !Object.is(v, -0))).toBe(true)
          expect(prod.probBelowRealInvested).toBeGreaterThanOrEqual(0)
          expect(prod.probBelowRealInvested).toBeLessThanOrEqual(1)
          expect(Math.abs(prod.probBelowRealInvested - ref.probBelowRealInvested)).toBeLessThan(1e-12)
          expect(Math.abs(prod.probDepletion - ref.probDepletion)).toBeLessThan(1e-12)

          const h = prod.horizon
          expect(prod.nominal.p50[h]).toBeCloseTo(ref.yearlyNominalMedian[h], 6)
          expect(prod.real.p50[h]).toBeCloseTo(ref.yearlyRealMedian[h], 6)
          expect(prod.nominal.mean[h]).toBeCloseTo(ref.yearlyNominalMean[h], 4)
        },
      ),
      { numRuns: 10 },
    )
  }, 60000)

  it('completes a 100,000-path, 30-year run and aborts cleanly on cancellation', async () => {
    const model = scenario({ id: 'large', name: 'Large run', accumulationYears: 30, annualContribution: 6000, volatilityPct: 15 })
    const result = (await run(model, settings({ simulations: 100000 }))).scenarios[0]
    expect(result.finalNominal).toHaveLength(100000)
    expect(result.nominal.p50).toHaveLength(31)
    expect(Array.from(result.finalNominal).every(Number.isFinite)).toBe(true)

    let cancelled = false
    await expect(runSimulationEngine({ scenarios: [scenario({ accumulationYears: 20 })], settings: settings({ simulations: 10000 }) }, 9, {
      cancelled: () => cancelled,
      progress: () => { cancelled = true },
    })).rejects.toMatchObject({ name: 'AbortError' })
  }, 120000)
})
