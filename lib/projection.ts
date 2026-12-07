import { z } from 'zod'

export const simulationCounts = [10000, 25000, 50000, 100000] as const
export const defaultSimulationCount = 100000
export const MAX_SAMPLE_PATHS = 250
export const MIN_ANNUAL_RETURN = -0.999999
export const MAX_ANNUAL_RETURN = 1e12
export const MAX_BALANCE_BOUND = 1e100
export const Z_95 = 1.959963984540054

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
  historicalReturns: z.array(z.number().finite().min(-0.999999).max(20)).optional(),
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
  historicalReturns: z.array(z.number().finite().min(-0.999999).max(20)).min(2).max(100000),
  annualizationFactor: z.number().finite().min(1).max(366),
})

export const globalSettingsSchema = z.object({
  simulations: z.preprocess(
    value => simulationCounts.includes(Number(value) as typeof simulationCounts[number]) ? Number(value) : defaultSimulationCount,
    z.union([z.literal(10000), z.literal(25000), z.literal(50000), z.literal(100000)]),
  ),
  seed: z.number().int().min(0).max(4294967295).default(20260301),
  inflationMeanPct: z.number().finite().min(-2).max(100).default(2.5),
  inflationVolPct: z.number().finite().min(0).max(100).default(0),
  targetToday: z.number().finite().min(0).max(1_000_000_000).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  inflationAdjusted: z.boolean().default(false),
  projectionStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  samplePathCount: z.number().int().min(1).max(MAX_SAMPLE_PATHS).optional(),
  performanceMode: z.enum(['auto', 'full', 'lite']).optional(),
})

export const runInputSchema = z.object({
  scenarios: z.array(scenarioSchema).min(1).max(5),
  settings: globalSettingsSchema,
}).superRefine(({ scenarios }, ctx) => {
  const names = scenarios.map(scenario => scenario.name.toLowerCase())
  if (new Set(names).size !== names.length) {
    ctx.addIssue({ code: 'custom', path: ['scenarios'], message: 'Scenario names must be unique.' })
  }
})

export type Scenario = z.infer<typeof scenarioSchema>
export type GlobalSettings = z.infer<typeof globalSettingsSchema>

export type PercentileBands = {
  p5: number[]
  p10: number[]
  p25: number[]
  p50: number[]
  p75: number[]
  p90: number[]
  p95: number[]
  mean: number[]
}

export type YearlyBandStats = {
  mean: number[]
  stdDev: number[]
  min: number[]
  max: number[]
  meanSe: number[]
  meanCiLow: number[]
  meanCiHigh: number[]
  p10CiLow: number[]
  p10CiHigh: number[]
  p50Se: number[]
  p50CiLow: number[]
  p50CiHigh: number[]
  p90CiLow: number[]
  p90CiHigh: number[]
}

export type SamplePathData = {
  count: number
  horizon: number
  pathIndices: Int32Array
  nominal: Float64Array
  real: Float64Array
  cpi: Float64Array
  annualReturn: Float64Array
  withdrawalNominal: Float64Array
  contributionNominal: Float64Array
}

export type ScenarioResult = {
  scenarioId: string
  horizon: number
  nominal: PercentileBands
  real: PercentileBands
  nominalGrid: Float64Array
  realGrid: Float64Array
  nominalStats: YearlyBandStats
  realStats: YearlyBandStats
  finalNominal: Float64Array
  finalReal: Float64Array
  depletionYears: Int32Array
  annualizedTWR: Float64Array
  maxDrawdownTW: Float64Array
  pathContribReal: Float64Array
  pathWithdrawNominal: Float64Array
  pathWithdrawReal: Float64Array
  totalContributedNominal: number
  totalContributedReal: number
  cumContribNominalByYear: number[]
  cumContribRealMeanByYear: number[]
  cumWithdrawNominalMeanByYear: number[]
  cumWithdrawRealMeanByYear: number[]
  depletionRiskByYear: number[]
  probBelowRealInvested: number
  probBelowRealInvestedSe: number
  probTargetReached: number | null
  probTargetReachedSe: number | null
  probDepletion: number
  probDepletionSe: number
  cpiMedian: number[]
  samplePaths: SamplePathData
}

export type RunResult = {
  scenarios: ScenarioResult[]
  simulations: GlobalSettings['simulations']
  settings: GlobalSettings
  runTimestampIso: string
  durationMs: number
}

export type EngineProgress = { scenarioIndex: number; completedPaths: number; totalPaths: number }
export type EngineCallbacks = { cancelled: () => boolean; progress: (progress: EngineProgress) => void }

/** Normalizes negative zero (-0) to positive zero (+0) and rejects non-finite numbers at engine boundaries. */
export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

export function assertFinite(value: number, label = 'numeric value'): number {
  if (!Number.isFinite(value)) {
    throw new Error(`Non-finite ${label} encountered in simulation engine.`)
  }
  return normalizeZero(value)
}

export function safeDivide(numerator: number, denominator: number, fallback = 0): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return normalizeZero(fallback)
  }
  const result = numerator / denominator
  return Number.isFinite(result) ? normalizeZero(result) : normalizeZero(fallback)
}

export function clampReturn(rawReturn: number): number {
  if (!Number.isFinite(rawReturn)) {
    return rawReturn > 0 ? MAX_ANNUAL_RETURN : MIN_ANNUAL_RETURN
  }
  return normalizeZero(Math.max(MIN_ANNUAL_RETURN, Math.min(MAX_ANNUAL_RETURN, rawReturn)))
}

/** Neumaier compensated summation to prevent floating-point accumulation drift across 100k+ paths. */
export function kahanSum(values: ArrayLike<number>, start = 0, length = values.length - start): number {
  let sum = 0
  let comp = 0
  const end = start + length
  for (let i = start; i < end; i++) {
    const y = values[i]
    const t = sum + y
    if (Math.abs(sum) >= Math.abs(y)) {
      comp += (sum - t) + y
    } else {
      comp += (y - t) + sum
    }
    sum = t
  }
  return assertFinite(sum + comp, 'kahanSum')
}

export function kahanMeanAndStdDev(values: ArrayLike<number>, start = 0, length = values.length - start): { mean: number; stdDev: number } {
  if (length <= 0) return { mean: 0, stdDev: 0 }
  const mean = safeDivide(kahanSum(values, start, length), length, 0)
  if (length === 1) return { mean, stdDev: 0 }
  let sqSum = 0
  let sqComp = 0
  const end = start + length
  for (let i = start; i < end; i++) {
    const diff = values[i] - mean
    const sq = diff * diff
    const t = sqSum + sq
    if (Math.abs(sqSum) >= Math.abs(sq)) {
      sqComp += (sqSum - t) + sq
    } else {
      sqComp += (sq - t) + sqSum
    }
    sqSum = t
  }
  const variance = Math.max(0, safeDivide(sqSum + sqComp, length - 1, 0))
  return { mean: assertFinite(mean, 'mean'), stdDev: assertFinite(Math.sqrt(variance), 'stdDev') }
}

export const percentileSorted = (sorted: ArrayLike<number>, p: number): number => {
  if (sorted.length === 0) return 0
  const clampedP = Math.max(0, Math.min(1, p))
  const position = (sorted.length - 1) * clampedP
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  const loVal = Number(sorted[lower])
  const hiVal = Number(sorted[upper])
  return normalizeZero(loVal + (hiVal - loVal) * (position - lower))
}

export function orderStatisticCi95(sorted: ArrayLike<number>, p: number): { ciLow: number; ciHigh: number; se: number } {
  const n = sorted.length
  if (n === 0) return { ciLow: 0, ciHigh: 0, se: 0 }
  if (n === 1) {
    const v = normalizeZero(Number(sorted[0]))
    return { ciLow: v, ciHigh: v, se: 0 }
  }
  const sdRank = Math.sqrt(n * p * (1 - p))
  const lowIdx = Math.max(0, Math.min(n - 1, Math.floor((n - 1) * p - Z_95 * sdRank)))
  const highIdx = Math.max(0, Math.min(n - 1, Math.ceil((n - 1) * p + Z_95 * sdRank)))
  const ciLow = normalizeZero(Number(sorted[lowIdx]))
  const ciHigh = normalizeZero(Number(sorted[highIdx]))
  const se = safeDivide(Math.max(0, ciHigh - ciLow), 2 * Z_95, 0)
  return { ciLow, ciHigh, se }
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

function splitmix32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x9e3779b9) >>> 0
    let t = Math.imul(a ^ (a >>> 16), 0x85ebca6b)
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35)
    return (t ^ (t >>> 16)) >>> 0
  }
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0
}

/** High-quality 128-bit PRNG (xoshiro128**) seeded deterministically via SplitMix32. */
export function xoshiro128ss(seed: number): () => number {
  const sm = splitmix32(seed)
  let s0 = sm()
  let s1 = sm()
  let s2 = sm()
  let s3 = sm()
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9
    s1 = 0x85ebca6b
    s2 = 0xc2b2ae35
    s3 = 0x27d4eb2f
  }
  return () => {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0
    const t = (s1 << 9) >>> 0
    s2 ^= s0
    s3 ^= s1
    s1 ^= s2
    s0 ^= s3
    s2 ^= t
    s3 = rotl32(s3, 11)
    return result / 4294967296
  }
}

function hashStepSeed(baseSeed: number, pathOneBased: number, year: number, salt: number): number {
  let h = (baseSeed ^ salt) >>> 0
  h = Math.imul(h ^ (pathOneBased >>> 0), 0x9e3779b1) >>> 0
  h = Math.imul(h ^ (year >>> 0), 0x85ebca6b) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 15
  return h >>> 0
}

/** Box-Muller transform with u1 >= 1e-12 guard to guarantee finite normal deviates. */
export function normalPair(random: () => number): readonly [number, number] {
  const u1 = Math.max(1e-12, random())
  const u2 = random()
  const radius = Math.sqrt(-2 * Math.log(u1))
  const angle = 2 * Math.PI * u2
  return [normalizeZero(radius * Math.cos(angle)), normalizeZero(radius * Math.sin(angle))] as const
}

/**
 * Generates Common Random Number shocks for a given (seed, pathIndex, year) independent of scenario index,
 * ensuring identical underlying shocks across all scenarios in a comparison run.
 */
export function generateStepShocks(seed: number, pathIndex: number, year: number): { zInflation: number; zReturn: number } {
  const infRng = xoshiro128ss(hashStepSeed(seed, pathIndex + 1, year, 0x9e3779b1))
  const retRng = xoshiro128ss(hashStepSeed(seed, pathIndex + 1, year, 0x85ebca6b))
  const [zInflation] = normalPair(infRng)
  const [zReturn] = normalPair(retRng)
  return { zInflation, zReturn }
}

export function sampleLognormalGrossReturns(arithmeticMean: number, volatility: number, count: number, seed: number): Float64Array {
  const random = xoshiro128ss(seed)
  const samples = new Float64Array(count)
  if (volatility === 0) {
    samples.fill(assertFinite(1 + clampReturn(arithmeticMean), 'grossReturn'))
    return samples
  }
  const variance = Math.log(1 + safeDivide(volatility, 1 + arithmeticMean, 0) ** 2)
  const sigma = Math.sqrt(variance)
  const mu = Math.log(1 + arithmeticMean) - variance / 2
  for (let index = 0; index < count; index++) {
    const [z] = normalPair(random)
    const ret = clampReturn(Math.exp(mu + sigma * z) - 1)
    samples[index] = assertFinite(1 + ret, 'grossReturn')
  }
  return samples
}

function createBands(horizon: number): PercentileBands {
  return {
    p5: new Array<number>(horizon + 1),
    p10: new Array<number>(horizon + 1),
    p25: new Array<number>(horizon + 1),
    p50: new Array<number>(horizon + 1),
    p75: new Array<number>(horizon + 1),
    p90: new Array<number>(horizon + 1),
    p95: new Array<number>(horizon + 1),
    mean: new Array<number>(horizon + 1),
  }
}

function createYearlyStats(horizon: number): YearlyBandStats {
  const len = horizon + 1
  return {
    mean: new Array<number>(len),
    stdDev: new Array<number>(len),
    min: new Array<number>(len),
    max: new Array<number>(len),
    meanSe: new Array<number>(len),
    meanCiLow: new Array<number>(len),
    meanCiHigh: new Array<number>(len),
    p10CiLow: new Array<number>(len),
    p10CiHigh: new Array<number>(len),
    p50Se: new Array<number>(len),
    p50CiLow: new Array<number>(len),
    p50CiHigh: new Array<number>(len),
    p90CiLow: new Array<number>(len),
    p90CiHigh: new Array<number>(len),
  }
}

const BAND_PERCENTILES = [
  ['p5', 0.05],
  ['p10', 0.10],
  ['p25', 0.25],
  ['p50', 0.50],
  ['p75', 0.75],
  ['p90', 0.90],
  ['p95', 0.95],
] as const

export async function runSimulationEngine(
  input: z.input<typeof runInputSchema>,
  _runId: number,
  callbacks: EngineCallbacks,
): Promise<RunResult> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const parsed = runInputSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map(issue => issue.message).join(' '))
  }
  const { scenarios, settings } = parsed.data
  const count = settings.simulations
  const maxHorizon = Math.max(...scenarios.map(s => s.accumulationYears + s.withdrawalYears))
  const maxMatrixLength = count * (maxHorizon + 1)

  // Preallocate reusable Float64 scratch & trajectory matrices across all scenarios to cap peak RAM
  const nominalMatrix = new Float64Array(maxMatrixLength)
  const realMatrix = new Float64Array(maxMatrixLength)
  const cpiMatrix = new Float64Array(maxMatrixLength)
  const scratch = new Float64Array(count)
  const cpiScratch = new Float64Array(count)
  const contribRealScratch = new Float64Array(count)
  const withdrawNomScratch = new Float64Array(count)
  const withdrawRealScratch = new Float64Array(count)

  // Track cumulative yearly cashflow matrices only when needed
  const contribRealYearMatrix = new Float64Array(maxMatrixLength)
  const withdrawNomYearMatrix = new Float64Array(maxMatrixLength)
  const withdrawRealYearMatrix = new Float64Array(maxMatrixLength)

  const inflationMean = settings.inflationMeanPct / 100
  const inflationVol = settings.inflationVolPct / 100
  const sampleCountLimit = Math.min(count, settings.samplePathCount ?? MAX_SAMPLE_PATHS)
  const results: ScenarioResult[] = []

  for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex++) {
    const scenario = scenarios[scenarioIndex]
    const horizon = scenario.accumulationYears + scenario.withdrawalYears
    const netMean = scenario.expectedReturnPct / 100 - scenario.annualFeePct / 100
    const volatility = scenario.volatilityPct / 100
    const logVariance = volatility === 0 ? 0 : Math.log(1 + safeDivide(volatility, 1 + netMean, 0) ** 2)
    const logSigma = Math.sqrt(logVariance)
    const logMu = Math.log(1 + netMean) - logVariance / 2
    const df = scenario.degreesOfFreedom
    const tScale = Math.sqrt(df / (df - 2))
    const bootstrapReturns = scenario.historicalReturns
    const bootstrapFactor = Math.max(1, Math.round(scenario.annualizationFactor ?? 252))

    const finalNominal = new Float64Array(count)
    const finalReal = new Float64Array(count)
    const depletionYears = new Int32Array(count)
    const annualizedTWR = new Float64Array(count)
    const maxDrawdownTW = new Float64Array(count)
    const pathContribReal = new Float64Array(count)
    const pathWithdrawNominal = new Float64Array(count)
    const pathWithdrawReal = new Float64Array(count)

    const sampleStride = count <= sampleCountLimit ? 1 : Math.floor(count / sampleCountLimit)
    const actualSampleCount = Math.min(sampleCountLimit, Math.ceil(count / sampleStride))
    const samplePaths: SamplePathData = {
      count: actualSampleCount,
      horizon,
      pathIndices: new Int32Array(actualSampleCount),
      nominal: new Float64Array(actualSampleCount * (horizon + 1)),
      real: new Float64Array(actualSampleCount * (horizon + 1)),
      cpi: new Float64Array(actualSampleCount * (horizon + 1)),
      annualReturn: new Float64Array(actualSampleCount * (horizon + 1)),
      withdrawalNominal: new Float64Array(actualSampleCount * (horizon + 1)),
      contributionNominal: new Float64Array(actualSampleCount * (horizon + 1)),
    }
    const sampleSlotByPath = new Int32Array(count).fill(-1)
    for (let s = 0; s < actualSampleCount; s++) {
      const pIdx = s * sampleStride
      samplePaths.pathIndices[s] = pIdx
      sampleSlotByPath[pIdx] = s
    }

    const cumContribNominalByYear = new Array<number>(horizon + 1).fill(0)
    cumContribNominalByYear[0] = normalizeZero(scenario.startingBalance)
    for (let year = 1; year <= horizon; year++) {
      const c = year <= scenario.accumulationYears
        ? scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** (year - 1)
        : 0
      cumContribNominalByYear[year] = normalizeZero(cumContribNominalByYear[year - 1] + c)
    }
    const totalContributedNominal = assertFinite(cumContribNominalByYear[horizon], 'totalContributedNominal')

    const completedStep = Math.max(1, Math.floor(count / 50))
    const isDeterministic = volatility === 0 && inflationVol === 0 && scenario.distribution !== 'historical-bootstrap'

    for (let start = 0; start < count; start += 5000) {
      if (callbacks.cancelled()) {
        throw new DOMException('Simulation cancelled', 'AbortError')
      }
      const end = Math.min(start + 5000, count)

      for (let pathIndex = start; pathIndex < end; pathIndex++) {
        let balance = normalizeZero(scenario.startingBalance)
        let cpi = 1
        let cumContribReal = balance
        let cumWithdrawNom = 0
        let cumWithdrawReal = 0
        let depletionYear = 0
        let twIndex = 1
        let twPeak = 1
        let minDrawdown = 0

        const sampleSlot = sampleSlotByPath[pathIndex]
        nominalMatrix[pathIndex] = balance
        realMatrix[pathIndex] = balance
        cpiMatrix[pathIndex] = 1
        contribRealYearMatrix[pathIndex] = cumContribReal
        withdrawNomYearMatrix[pathIndex] = 0
        withdrawRealYearMatrix[pathIndex] = 0

        if (sampleSlot !== -1) {
          const sBase = sampleSlot * (horizon + 1)
          samplePaths.nominal[sBase] = balance
          samplePaths.real[sBase] = balance
          samplePaths.cpi[sBase] = 1
          samplePaths.annualReturn[sBase] = 0
          samplePaths.withdrawalNominal[sBase] = 0
          samplePaths.contributionNominal[sBase] = scenario.startingBalance
        }

        for (let year = 1; year <= horizon; year++) {
          let zInflation = 0
          let zReturn = 0
          if (!isDeterministic) {
            const shocks = generateStepShocks(settings.seed, pathIndex, year)
            zInflation = shocks.zInflation
            zReturn = shocks.zReturn
          }

          // a) Inflation step
          const inflation = inflationVol === 0
            ? inflationMean
            : Math.max(-0.02, inflationMean + inflationVol * zInflation)
          const prevCpi = cpi
          cpi = Math.min(MAX_BALANCE_BOUND, Math.max(1e-12, cpi * (1 + inflation)))

          // b) Withdrawal at start of year (after accumulationYears)
          let actualWithdrawal = 0
          if (year > scenario.accumulationYears) {
            const scheduledW = scenario.annualWithdrawalToday * prevCpi
            if (scheduledW > 0) {
              if (balance <= scheduledW) {
                actualWithdrawal = balance
                balance = 0
                if (depletionYear === 0) depletionYear = year
              } else {
                actualWithdrawal = scheduledW
                balance -= scheduledW
              }
              cumWithdrawNom += actualWithdrawal
              cumWithdrawReal += safeDivide(actualWithdrawal, prevCpi, 0)
            }
          }

          // c) Annual return net of fees (clamped at -99.9999%)
          let annualReturn: number
          if (scenario.distribution === 'historical-bootstrap' && bootstrapReturns?.length) {
            const bootRng = xoshiro128ss(hashStepSeed(settings.seed, pathIndex + 1, year, 0xc2b2ae35))
            let gross = 1
            for (let period = 0; period < bootstrapFactor; period++) {
              const idx = Math.floor(bootRng() * bootstrapReturns.length)
              gross = Math.min(MAX_BALANCE_BOUND, gross * (1 + bootstrapReturns[idx]))
            }
            annualReturn = clampReturn(gross - 1 - scenario.annualFeePct / 100)
          } else if (volatility === 0) {
            annualReturn = clampReturn(netMean)
          } else if (scenario.distribution === 'student-t') {
            const chiRng = xoshiro128ss(hashStepSeed(settings.seed, pathIndex + 1, year, 0x27d4eb2f))
            let chiSquare = 0
            for (let d = 0; d < df; d++) {
              const [zc] = normalPair(chiRng)
              chiSquare += zc * zc
            }
            const tVal = safeDivide(zReturn, Math.sqrt(Math.max(1e-12, chiSquare / df)), 0)
            annualReturn = clampReturn(netMean + volatility * safeDivide(tVal, tScale, 0))
          } else {
            annualReturn = clampReturn(Math.exp(logMu + logSigma * zReturn) - 1)
          }

          // d) Investment compounding & Time-Weighted Return tracking
          balance = Math.min(MAX_BALANCE_BOUND, Math.max(0, balance * (1 + annualReturn)))
          twIndex = Math.min(MAX_BALANCE_BOUND, Math.max(0, twIndex * (1 + annualReturn)))
          if (twIndex > twPeak) twPeak = twIndex
          const twDd = twPeak > 0 ? twIndex / twPeak - 1 : 0
          if (twDd < minDrawdown) minDrawdown = twDd

          // e) Contribution at end of year (during accumulationYears)
          let contribution = 0
          if (year <= scenario.accumulationYears) {
            contribution = scenario.annualContribution * (1 + scenario.contributionGrowthPct / 100) ** (year - 1)
            balance = Math.min(MAX_BALANCE_BOUND, balance + contribution)
            cumContribReal += safeDivide(contribution, cpi, 0)
          }

          // f) Store normalized end-of-year Float64 observations
          const offset = year * count + pathIndex
          const normBal = normalizeZero(balance)
          const realBal = normalizeZero(safeDivide(balance, cpi, 0))
          nominalMatrix[offset] = normBal
          realMatrix[offset] = realBal
          cpiMatrix[offset] = cpi
          contribRealYearMatrix[offset] = normalizeZero(cumContribReal)
          withdrawNomYearMatrix[offset] = normalizeZero(cumWithdrawNom)
          withdrawRealYearMatrix[offset] = normalizeZero(cumWithdrawReal)

          if (sampleSlot !== -1) {
            const sOffset = sampleSlot * (horizon + 1) + year
            samplePaths.nominal[sOffset] = normBal
            samplePaths.real[sOffset] = realBal
            samplePaths.cpi[sOffset] = cpi
            samplePaths.annualReturn[sOffset] = annualReturn
            samplePaths.withdrawalNominal[sOffset] = normalizeZero(actualWithdrawal)
            samplePaths.contributionNominal[sOffset] = normalizeZero(contribution)
          }
        }

        const endOffset = horizon * count + pathIndex
        finalNominal[pathIndex] = assertFinite(nominalMatrix[endOffset], 'finalNominal')
        finalReal[pathIndex] = assertFinite(realMatrix[endOffset], 'finalReal')
        depletionYears[pathIndex] = depletionYear
        annualizedTWR[pathIndex] = assertFinite(
          twIndex > 0 ? Math.pow(twIndex, 1 / horizon) - 1 : -1,
          'annualizedTWR',
        )
        maxDrawdownTW[pathIndex] = assertFinite(minDrawdown, 'maxDrawdownTW')
        pathContribReal[pathIndex] = assertFinite(cumContribReal, 'pathContribReal')
        pathWithdrawNominal[pathIndex] = assertFinite(cumWithdrawNom, 'pathWithdrawNominal')
        pathWithdrawReal[pathIndex] = assertFinite(cumWithdrawReal, 'pathWithdrawReal')

        if (pathIndex % completedStep === 0) {
          callbacks.progress({ scenarioIndex, completedPaths: pathIndex + 1, totalPaths: count })
        }
      }

      callbacks.progress({ scenarioIndex, completedPaths: end, totalPaths: count })
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }

    // Aggregate 101-point percentile grid, summary bands, std devs, min/max, and MC 95% CIs
    const nominalBands = createBands(horizon)
    const realBands = createBands(horizon)
    const nominalStats = createYearlyStats(horizon)
    const realStats = createYearlyStats(horizon)
    const nominalGrid = new Float64Array((horizon + 1) * 101)
    const realGrid = new Float64Array((horizon + 1) * 101)
    const cpiMedian = new Array<number>(horizon + 1)
    const cumContribRealMeanByYear = new Array<number>(horizon + 1)
    const cumWithdrawNominalMeanByYear = new Array<number>(horizon + 1)
    const cumWithdrawRealMeanByYear = new Array<number>(horizon + 1)
    const depletionRiskByYear = new Array<number>(horizon + 1).fill(0)

    for (let year = 0; year <= horizon; year++) {
      const offset = year * count

      // Nominal aggregation
      for (let i = 0; i < count; i++) {
        scratch[i] = nominalMatrix[offset + i]
      }
      const nomMoments = kahanMeanAndStdDev(scratch, 0, count)
      const nomMeanSe = safeDivide(nomMoments.stdDev, Math.sqrt(count), 0)
      scratch.sort()
      nominalStats.mean[year] = nomMoments.mean
      nominalStats.stdDev[year] = nomMoments.stdDev
      nominalStats.min[year] = normalizeZero(scratch[0])
      nominalStats.max[year] = normalizeZero(scratch[count - 1])
      nominalStats.meanSe[year] = nomMeanSe
      nominalStats.meanCiLow[year] = normalizeZero(nomMoments.mean - Z_95 * nomMeanSe)
      nominalStats.meanCiHigh[year] = normalizeZero(nomMoments.mean + Z_95 * nomMeanSe)
      nominalBands.mean[year] = nomMoments.mean
      for (let p = 0; p <= 100; p++) {
        nominalGrid[year * 101 + p] = percentileSorted(scratch, p / 100)
      }
      for (const [key, q] of BAND_PERCENTILES) {
        nominalBands[key][year] = nominalGrid[year * 101 + Math.round(q * 100)]
      }
      const nomP10Ci = orderStatisticCi95(scratch, 0.1)
      const nomP50Ci = orderStatisticCi95(scratch, 0.5)
      const nomP90Ci = orderStatisticCi95(scratch, 0.9)
      nominalStats.p10CiLow[year] = nomP10Ci.ciLow
      nominalStats.p10CiHigh[year] = nomP10Ci.ciHigh
      nominalStats.p50Se[year] = nomP50Ci.se
      nominalStats.p50CiLow[year] = nomP50Ci.ciLow
      nominalStats.p50CiHigh[year] = nomP50Ci.ciHigh
      nominalStats.p90CiLow[year] = nomP90Ci.ciLow
      nominalStats.p90CiHigh[year] = nomP90Ci.ciHigh

      // Real aggregation + CPI + cumulative cashflows
      for (let i = 0; i < count; i++) {
        scratch[i] = realMatrix[offset + i]
        cpiScratch[i] = cpiMatrix[offset + i]
        contribRealScratch[i] = contribRealYearMatrix[offset + i]
        withdrawNomScratch[i] = withdrawNomYearMatrix[offset + i]
        withdrawRealScratch[i] = withdrawRealYearMatrix[offset + i]
      }
      const realMoments = kahanMeanAndStdDev(scratch, 0, count)
      const realMeanSe = safeDivide(realMoments.stdDev, Math.sqrt(count), 0)
      scratch.sort()
      realStats.mean[year] = realMoments.mean
      realStats.stdDev[year] = realMoments.stdDev
      realStats.min[year] = normalizeZero(scratch[0])
      realStats.max[year] = normalizeZero(scratch[count - 1])
      realStats.meanSe[year] = realMeanSe
      realStats.meanCiLow[year] = normalizeZero(realMoments.mean - Z_95 * realMeanSe)
      realStats.meanCiHigh[year] = normalizeZero(realMoments.mean + Z_95 * realMeanSe)
      realBands.mean[year] = realMoments.mean
      for (let p = 0; p <= 100; p++) {
        realGrid[year * 101 + p] = percentileSorted(scratch, p / 100)
      }
      for (const [key, q] of BAND_PERCENTILES) {
        realBands[key][year] = realGrid[year * 101 + Math.round(q * 100)]
      }
      const realP10Ci = orderStatisticCi95(scratch, 0.1)
      const realP50Ci = orderStatisticCi95(scratch, 0.5)
      const realP90Ci = orderStatisticCi95(scratch, 0.9)
      realStats.p10CiLow[year] = realP10Ci.ciLow
      realStats.p10CiHigh[year] = realP10Ci.ciHigh
      realStats.p50Se[year] = realP50Ci.se
      realStats.p50CiLow[year] = realP50Ci.ciLow
      realStats.p50CiHigh[year] = realP50Ci.ciHigh
      realStats.p90CiLow[year] = realP90Ci.ciLow
      realStats.p90CiHigh[year] = realP90Ci.ciHigh

      cpiScratch.sort()
      cpiMedian[year] = percentileSorted(cpiScratch, 0.5)
      cumContribRealMeanByYear[year] = safeDivide(kahanSum(contribRealScratch, 0, count), count, 0)
      cumWithdrawNominalMeanByYear[year] = safeDivide(kahanSum(withdrawNomScratch, 0, count), count, 0)
      cumWithdrawRealMeanByYear[year] = safeDivide(kahanSum(withdrawRealScratch, 0, count), count, 0)

      if (year > 0) {
        let depletedByYear = 0
        for (let i = 0; i < count; i++) {
          if (depletionYears[i] > 0 && depletionYears[i] <= year) depletedByYear++
        }
        depletionRiskByYear[year] = safeDivide(depletedByYear, count, 0)
      }
    }

    const totalContributedReal = assertFinite(cumContribRealMeanByYear[horizon], 'totalContributedReal')

    let belowInvestedCount = 0
    let depletedTotalCount = 0
    let targetReachedCount = 0
    const hasTarget = settings.targetToday !== undefined && settings.targetToday > 0
    const targetVal = settings.targetToday ?? 0

    for (let i = 0; i < count; i++) {
      if (finalReal[i] < pathContribReal[i]) belowInvestedCount++
      if (depletionYears[i] > 0) depletedTotalCount++
      if (hasTarget) {
        const metricVal = settings.inflationAdjusted ? finalReal[i] : finalNominal[i]
        if (metricVal >= targetVal) targetReachedCount++
      }
    }

    const probBelowRealInvested = safeDivide(belowInvestedCount, count, 0)
    const probBelowRealInvestedSe = Math.sqrt(safeDivide(probBelowRealInvested * (1 - probBelowRealInvested), count, 0))
    const probDepletion = safeDivide(depletedTotalCount, count, 0)
    const probDepletionSe = Math.sqrt(safeDivide(probDepletion * (1 - probDepletion), count, 0))
    const probTargetReached = hasTarget ? safeDivide(targetReachedCount, count, 0) : null
    const probTargetReachedSe = probTargetReached !== null
      ? Math.sqrt(safeDivide(probTargetReached * (1 - probTargetReached), count, 0))
      : null

    results.push({
      scenarioId: scenario.id,
      horizon,
      nominal: nominalBands,
      real: realBands,
      nominalGrid,
      realGrid,
      nominalStats,
      realStats,
      finalNominal,
      finalReal,
      depletionYears,
      annualizedTWR,
      maxDrawdownTW,
      pathContribReal,
      pathWithdrawNominal,
      pathWithdrawReal,
      totalContributedNominal,
      totalContributedReal,
      cumContribNominalByYear,
      cumContribRealMeanByYear,
      cumWithdrawNominalMeanByYear,
      cumWithdrawRealMeanByYear,
      depletionRiskByYear,
      probBelowRealInvested,
      probBelowRealInvestedSe,
      probTargetReached,
      probTargetReachedSe,
      probDepletion,
      probDepletionSe,
      cpiMedian,
      samplePaths,
    })
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    scenarios: results,
    simulations: settings.simulations,
    settings,
    runTimestampIso: new Date().toISOString(),
    durationMs: normalizeZero(t1 - t0),
  }
}

export const countSchema = globalSettingsSchema.shape.simulations
