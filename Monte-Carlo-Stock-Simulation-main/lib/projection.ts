import { z } from 'zod'

export const simulationCounts = [10000, 25000, 50000, 100000] as const
export const distributionSchema = z.enum(['lognormal', 'student-t', 'historical-bootstrap'])
export const scenarioSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(30),
  startingBalance: z.number().finite().min(0).max(1_000_000_000),
  annualContribution: z.number().finite().min(0).max(100_000_000),
  contributionGrowthPct: z.number().finite().min(-100).max(100),
  accumulationYears: z.number().int().min(0).max(60),
  withdrawalYears: z.number().int().min(0).max(60),
  annualWithdrawalToday: z.number().finite().min(0).max(100_000_000),
  expectedReturnPct: z.number().finite().min(-99).max(100),
  volatilityPct: z.number().finite().min(0).max(150),
  annualFeePct: z.number().finite().min(0).max(20),
  distribution: distributionSchema,
  degreesOfFreedom: z.number().int().min(3).max(10).default(5),
  historicalReturns: z.array(z.number().finite().min(-0.99).max(20)).optional(),
  annualizationFactor: z.number().finite().min(1).max(366).optional(),
}).superRefine((scenario, ctx) => {
  if (scenario.accumulationYears + scenario.withdrawalYears < 1 || scenario.accumulationYears + scenario.withdrawalYears > 70) {
    ctx.addIssue({ code: 'custom', path: ['withdrawalYears'], message: 'Accumulation plus withdrawal years must total 1–70 years.' })
  }
  if (scenario.distribution === 'lognormal' && scenario.expectedReturnPct / 100 - scenario.annualFeePct / 100 <= -1) {
    ctx.addIssue({ code: 'custom', path: ['expectedReturnPct'], message: 'Return after fees must be greater than -100% for lognormal returns.' })
  }
  if (scenario.distribution === 'historical-bootstrap' && (!scenario.historicalReturns || scenario.historicalReturns.length < 2)) {
    ctx.addIssue({ code: 'custom', path: ['historicalReturns'], message: 'Load at least two historical periodic returns to use bootstrap.' })
  }
})

export const stockProjectionImportSchema = z.object({
  name: z.string().trim().min(1).max(30),
  expectedReturnPct: z.number().finite().min(-99).max(100),
  volatilityPct: z.number().finite().min(0).max(150),
  distribution: z.enum(['lognormal', 'student-t']),
  historicalReturns: z.array(z.number().finite().min(-0.99).max(20)).min(2).max(100000),
  annualizationFactor: z.number().finite().min(1).max(366),
})

export const globalSettingsSchema = z.object({
  simulations: z.preprocess(value => simulationCounts.includes(Number(value) as typeof simulationCounts[number]) ? Number(value) : defaultSimulationCount, z.union([z.literal(10000), z.literal(25000), z.literal(50000), z.literal(100000)])),
  seed: z.number().int().min(0).max(4294967295).default(20260301),
  inflationMeanPct: z.number().finite().min(-2).max(100).default(2.5),
  inflationVolPct: z.number().finite().min(0).max(100).default(0),
  targetToday: z.number().finite().min(0).max(1_000_000_000).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  inflationAdjusted: z.boolean().default(false),
})

export const runInputSchema = z.object({ scenarios: z.array(scenarioSchema).min(1).max(5), settings: globalSettingsSchema }).superRefine(({ scenarios }, ctx) => {
  const names = scenarios.map(scenario => scenario.name.toLowerCase())
  if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', path: ['scenarios'], message: 'Scenario names must be unique.' })
})

export type Scenario = z.infer<typeof scenarioSchema>
export type GlobalSettings = z.infer<typeof globalSettingsSchema>
export type PercentileBands = { p5: number[]; p10: number[]; p25: number[]; p50: number[]; p75: number[]; p90: number[]; p95: number[]; mean: number[] }
export type ScenarioResult = { scenarioId: string; horizon: number; nominal: PercentileBands; real: PercentileBands; finalNominal: Float32Array; finalReal: Float32Array; depletionYears: Int16Array; totalContributedNominal: number; totalContributedReal: number; cpiMedian: number[] }
export type RunResult = { scenarios: ScenarioResult[]; simulations: GlobalSettings['simulations']; settings: GlobalSettings }
export type EngineProgress = { scenarioIndex: number; completedPaths: number; totalPaths: number }
export type EngineCallbacks = { cancelled: () => boolean; progress: (progress: EngineProgress) => void }

export const percentileSorted = (sorted: ArrayLike<number>, p: number) => {
  if (sorted.length === 0) return 0
  const position = (sorted.length - 1) * p
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return Number(sorted[lower]) + (Number(sorted[upper]) - Number(sorted[lower])) * (position - lower)
}

export function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function normalPair(random: () => number) {
  const u = Math.max(random(), Number.EPSILON)
  const v = random()
  const radius = Math.sqrt(-2 * Math.log(u))
  return [radius * Math.cos(2 * Math.PI * v), radius * Math.sin(2 * Math.PI * v)] as const
}

export function sampleLognormalGrossReturns(arithmeticMean: number, volatility: number, count: number, seed: number) {
  const random = mulberry32(seed)
  const variance = Math.log(1 + (volatility / (1 + arithmeticMean)) ** 2)
  const mu = Math.log(1 + arithmeticMean) - variance / 2
  const samples = new Float64Array(count)
  for (let index = 0; index < count; index++) samples[index] = Math.exp(mu + Math.sqrt(variance) * normalPair(random)[0])
  return samples
}

function createBands(horizon: number): PercentileBands {
  return { p5: new Array(horizon + 1), p10: new Array(horizon + 1), p25: new Array(horizon + 1), p50: new Array(horizon + 1), p75: new Array(horizon + 1), p90: new Array(horizon + 1), p95: new Array(horizon + 1), mean: new Array(horizon + 1) }
}

const BAND_KEYS = ['p5', 'p10', 'p25', 'p50', 'p75', 'p90', 'p95'] as const

export async function runSimulationEngine(input: z.input<typeof runInputSchema>, runId: number, callbacks: EngineCallbacks): Promise<RunResult> {
  const parsed = runInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(parsed.error.issues.map(issue => issue.message).join(' '))
  const { scenarios, settings } = parsed.data
  const results: ScenarioResult[] = []

  for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex++) {
    const scenario = scenarios[scenarioIndex]
    const horizon = scenario.accumulationYears + scenario.withdrawalYears
    const count = settings.simulations
    const matrixLength = count * (horizon + 1)
    const nominal = new Float32Array(matrixLength)
    const real = new Float32Array(matrixLength)
    const cpiMatrix = new Float32Array(matrixLength)
    const scratch = new Float32Array(count)
    let totalContributedReal = 0
    const finalNominal = new Float32Array(count)
    const finalReal = new Float32Array(count)
    const depletionYears = new Int16Array(count)
    const netMean = scenario.expectedReturnPct / 100 - scenario.annualFeePct / 100
    const volatility = scenario.volatilityPct / 100
    const logVariance = Math.log(1 + (volatility / (1 + netMean)) ** 2)
    const logMu = Math.log(1 + netMean) - logVariance / 2
    const completedStep = Math.max(1, Math.floor(count / 50))

    for (let start = 0; start < count; start += 5000) {
      if (callbacks.cancelled()) throw new DOMException('Simulation cancelled', 'AbortError')
      const end = Math.min(start + 5000, count)
      for (let pathIndex = start; pathIndex < end; pathIndex++) {
        let balance = scenario.startingBalance
        let cpi = 1
        let contributedNominal = scenario.startingBalance
        let contributedReal = scenario.startingBalance
        let depletionYear = 0
        const row = pathIndex
        nominal[row] = balance
        real[row] = balance
        cpiMatrix[row] = cpi
        for (let year = 1; year <= horizon; year++) {
          const drawSeed = (settings.seed ^ Math.imul(pathIndex + 1, 0x9e3779b1) ^ Math.imul(year, 0x85ebca6b)) >>> 0
          const random = mulberry32(drawSeed)
          const [zReturn, zInflation] = normalPair(random)
            const inflation = settings.inflationVolPct === 0 ? settings.inflationMeanPct / 100 : Math.max(-0.02, (settings.inflationMeanPct + settings.inflationVolPct * zInflation) / 100)
            cpi = Math.min(1e30, cpi * (1 + inflation))
          if (year > scenario.accumulationYears && balance > 0) {
            const withdrawal = scenario.annualWithdrawalToday * (cpi / (1 + inflation))
            if (balance <= withdrawal) {
              balance = 0
              if (depletionYear === 0) depletionYear = year
            } else balance -= withdrawal
          }
          let annualReturn: number
          if (scenario.distribution === 'historical-bootstrap' && scenario.historicalReturns?.length) {
            const factor = scenario.annualizationFactor ?? 252
            let gross = 1
            for (let period = 0; period < factor; period++) {
              const index = Math.floor(random() * scenario.historicalReturns.length)
              gross = Math.min(1e30, gross * (1 + scenario.historicalReturns[index]))
            }
            annualReturn = Math.min(1e6, gross - 1 - scenario.annualFeePct / 100)
          } else if (scenario.distribution === 'student-t') {
            const df = scenario.degreesOfFreedom
            const chiRandom = mulberry32((drawSeed ^ 0x27d4eb2f) >>> 0)
            let chiSquare = 0
            for (let draw = 0; draw < df; draw++) chiSquare += normalPair(chiRandom)[0] ** 2
            const t = zReturn / Math.sqrt(chiSquare / df)
            annualReturn = Math.min(1e6, Math.max(-0.99, netMean + volatility * t / Math.sqrt(df / (df - 2))))
          } else annualReturn = Math.min(1e6, Math.exp(logMu + Math.sqrt(logVariance) * zReturn) - 1)
          balance = Math.min(1e35, Math.max(0, balance * (1 + annualReturn)))
          if (year <= scenario.accumulationYears) {
            const contribution = scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** (year - 1)
            balance += contribution
            contributedNominal += contribution
            contributedReal += contribution / cpi
          }
          const offset = year * count + row
          nominal[offset] = balance
          real[offset] = balance / cpi
          cpiMatrix[offset] = cpi
        }
        finalNominal[pathIndex] = nominal[horizon * count + row]
        finalReal[pathIndex] = real[horizon * count + row]
        depletionYears[pathIndex] = depletionYear
        totalContributedReal += contributedReal / count
        if (pathIndex % completedStep === 0) callbacks.progress({ scenarioIndex, completedPaths: pathIndex + 1, totalPaths: count })
      }
      callbacks.progress({ scenarioIndex, completedPaths: end, totalPaths: count })
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }

    const nominalBands = createBands(horizon)
    const realBands = createBands(horizon)
    const cpiMedian = new Array<number>(horizon + 1)
    const cpiValues = new Float32Array(count)
    for (let year = 0; year <= horizon; year++) {
      const offset = year * count
      let nominalTotal = 0
      let realTotal = 0
      for (let index = 0; index < count; index++) {
        scratch[index] = nominal[offset + index]
        nominalTotal += nominal[offset + index]
      }
      scratch.sort()
      for (const key of BAND_KEYS) nominalBands[key][year] = percentileSorted(scratch, Number(key.slice(1)) / 100)
      nominalBands.mean[year] = nominalTotal / count
      for (let index = 0; index < count; index++) {
        scratch[index] = real[offset + index]
        realTotal += real[offset + index]
        cpiValues[index] = cpiMatrix[offset + index]
      }
      scratch.sort()
      for (const key of BAND_KEYS) realBands[key][year] = percentileSorted(scratch, Number(key.slice(1)) / 100)
      realBands.mean[year] = realTotal / count
      cpiValues.sort()
      cpiMedian[year] = percentileSorted(cpiValues, 0.5)
    }

    const totalContributedNominal = scenario.startingBalance + Array.from({ length: scenario.accumulationYears }, (_, index) => scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** index).reduce((sum, value) => sum + value, 0)
    if (volatility === 0 && settings.inflationVolPct === 0 && scenario.distribution !== 'historical-bootstrap') {
      let balance = scenario.startingBalance
      let cpi = 1
      const inflation = settings.inflationMeanPct / 100
      for (let year = 0; year <= horizon; year++) {
        if (year > 0) {
          cpi *= 1 + inflation
          if (year > scenario.accumulationYears && balance > 0) balance = Math.max(0, balance - Math.min(balance, scenario.annualWithdrawalToday * cpi / (1 + inflation)))
          balance *= 1 + netMean
          if (year <= scenario.accumulationYears) balance += scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** (year - 1)
        }
        const realBalance = balance / cpi
        for (const key of BAND_KEYS) { nominalBands[key][year] = balance; realBands[key][year] = realBalance }
        nominalBands.mean[year] = balance; realBands.mean[year] = realBalance; cpiMedian[year] = cpi
      }
    }
    results.push({ scenarioId: scenario.id, horizon, nominal: nominalBands, real: realBands, finalNominal, finalReal, depletionYears, totalContributedNominal, totalContributedReal, cpiMedian })
  }

  return { scenarios: results, simulations: settings.simulations, settings }
}

export const countSchema = globalSettingsSchema.shape.simulations
export const defaultSimulationCount = 100000
