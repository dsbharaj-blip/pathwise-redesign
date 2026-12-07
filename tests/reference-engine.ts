import {
  clampReturn,
  generateStepShocks,
  normalPair,
  safeDivide,
  xoshiro128ss,
  type GlobalSettings,
  type Scenario,
} from '../lib/projection'

export type ReferenceScenarioOutput = {
  finalNominal: number[]
  finalReal: number[]
  depletionYears: number[]
  annualizedTWR: number[]
  maxDrawdownTW: number[]
  pathContribReal: number[]
  yearlyNominalMean: number[]
  yearlyRealMean: number[]
  yearlyNominalMedian: number[]
  yearlyRealMedian: number[]
  probBelowRealInvested: number
  probDepletion: number
}

function hashSeed(baseSeed: number, pathOneBased: number, year: number, salt: number): number {
  let h = (baseSeed ^ salt) >>> 0
  h = Math.imul(h ^ (pathOneBased >>> 0), 0x9e3779b1) >>> 0
  h = Math.imul(h ^ (year >>> 0), 0x85ebca6b) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 15
  return h >>> 0
}

/**
 * Deliberately simple, unoptimized, textbook implementation of MATH_SPEC.md
 * using plain JS arrays for differential verification against the production typed-array engine.
 */
export function runReferenceScenario(scenario: Scenario, settings: GlobalSettings, pathsOverride?: number): ReferenceScenarioOutput {
  const n = pathsOverride ?? settings.simulations
  const horizon = scenario.accumulationYears + scenario.withdrawalYears
  const infMean = settings.inflationMeanPct / 100
  const infVol = settings.inflationVolPct / 100
  const netMean = scenario.expectedReturnPct / 100 - scenario.annualFeePct / 100
  const vol = scenario.volatilityPct / 100
  const logVar = vol === 0 ? 0 : Math.log(1 + (vol / (1 + netMean)) ** 2)
  const logMu = Math.log(1 + netMean) - logVar / 2
  const df = scenario.degreesOfFreedom
  const tScale = Math.sqrt(df / (df - 2))
  const factor = Math.max(1, Math.round(scenario.annualizationFactor ?? 252))
  const isDet = vol === 0 && infVol === 0 && scenario.distribution !== 'historical-bootstrap'

  const nomByYear: number[][] = Array.from({ length: horizon + 1 }, () => [])
  const realByYear: number[][] = Array.from({ length: horizon + 1 }, () => [])
  const finalNominal: number[] = []
  const finalReal: number[] = []
  const depletionYears: number[] = []
  const annualizedTWR: number[] = []
  const maxDrawdownTW: number[] = []
  const pathContribReal: number[] = []

  for (let p = 0; p < n; p++) {
    let bal = scenario.startingBalance === 0 ? 0 : scenario.startingBalance
    let cpi = 1
    let contribReal = bal
    let depYear = 0
    let twr = 1
    let peak = 1
    let maxDd = 0

    nomByYear[0].push(bal)
    realByYear[0].push(bal)

    for (let yr = 1; yr <= horizon; yr++) {
      const shocks = isDet ? { zInflation: 0, zReturn: 0 } : generateStepShocks(settings.seed, p, yr)
      const pi = infVol === 0 ? infMean : Math.max(-0.02, infMean + infVol * shocks.zInflation)
      const prevCpi = cpi
      cpi = cpi * (1 + pi)

      if (yr > scenario.accumulationYears) {
        const w = scenario.annualWithdrawalToday * prevCpi
        if (w > 0) {
          if (bal <= w) {
            bal = 0
            if (depYear === 0) depYear = yr
          } else {
            bal -= w
          }
        }
      }

      let ret: number
      if (scenario.distribution === 'historical-bootstrap' && scenario.historicalReturns?.length) {
        const rng = xoshiro128ss(hashSeed(settings.seed, p + 1, yr, 0xc2b2ae35))
        let gross = 1
        for (let k = 0; k < factor; k++) {
          gross *= 1 + scenario.historicalReturns[Math.floor(rng() * scenario.historicalReturns.length)]
        }
        ret = clampReturn(gross - 1 - scenario.annualFeePct / 100)
      } else if (vol === 0) {
        ret = clampReturn(netMean)
      } else if (scenario.distribution === 'student-t') {
        const chiRng = xoshiro128ss(hashSeed(settings.seed, p + 1, yr, 0x27d4eb2f))
        let q = 0
        for (let d = 0; d < df; d++) {
          const [z] = normalPair(chiRng)
          q += z * z
        }
        const t = safeDivide(shocks.zReturn, Math.sqrt(Math.max(1e-12, q / df)), 0)
        ret = clampReturn(netMean + vol * safeDivide(t, tScale, 0))
      } else {
        ret = clampReturn(Math.exp(logMu + Math.sqrt(logVar) * shocks.zReturn) - 1)
      }

      bal = Math.max(0, bal * (1 + ret))
      twr *= 1 + ret
      peak = Math.max(peak, twr)
      maxDd = Math.min(maxDd, twr / peak - 1)

      if (yr <= scenario.accumulationYears) {
        const c = scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** (yr - 1)
        bal += c
        contribReal += c / cpi
      }

      nomByYear[yr].push(bal === 0 ? 0 : bal)
      realByYear[yr].push(bal / cpi === 0 ? 0 : bal / cpi)
    }

    finalNominal.push(nomByYear[horizon][p])
    finalReal.push(realByYear[horizon][p])
    depletionYears.push(depYear)
    annualizedTWR.push(twr > 0 ? twr ** (1 / horizon) - 1 : -1)
    maxDrawdownTW.push(maxDd)
    pathContribReal.push(contribReal)
  }

  const medianOf = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b)
    const pos = (s.length - 1) * 0.5
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)
  }

  const yearlyNominalMean = nomByYear.map(col => col.reduce((a, b) => a + b, 0) / n)
  const yearlyRealMean = realByYear.map(col => col.reduce((a, b) => a + b, 0) / n)
  const yearlyNominalMedian = nomByYear.map(medianOf)
  const yearlyRealMedian = realByYear.map(medianOf)

  const belowRealCount = finalReal.filter((v, i) => v < pathContribReal[i]).length
  const depCount = depletionYears.filter(y => y > 0).length

  return {
    finalNominal,
    finalReal,
    depletionYears,
    annualizedTWR,
    maxDrawdownTW,
    pathContribReal,
    yearlyNominalMean,
    yearlyRealMean,
    yearlyNominalMedian,
    yearlyRealMedian,
    probBelowRealInvested: belowRealCount / n,
    probDepletion: depCount / n,
  }
}
